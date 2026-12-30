import { createDiskEntry } from "../../../src/symbolIndex/workspaceDocuments";
import {
  findWorkspaceDefinitions,
  getWorkspaceSymbolIndex,
  hasCappedWorkspaceFolders,
  resolveWorkspaceRebuildScopeOnOpen,
  isDocumentWorkspaceIndexCapped,
} from "../../../src/symbolIndex";
import {
  mockTextDocuments,
  setMockWorkspaceFile,
  setMockWorkspaceFileStat,
  Uri,
  workspace,
} from "../../helpers/vscode";
import { scheduleWorkspaceSymbolIndexRebuild } from "../../../src/symbolIndex";
import { computeDiagnostics } from "../../../src/diagnostics";
import { workspaceIndexStatusForUri } from "../../../src/extension/workspaceIndexStatus";
import { createDocument, updateDocument } from "../../helpers/document";

import {
  buildWorkspace,
  defaultWorkspaceSymbolSettings,
  expectWorkspaceIndex,
  schema,
  setupWorkspaceSymbolIndexTests,
} from "./helpers";

describe("workspace symbol byte limits", () => {
  setupWorkspaceSymbolIndexTests();

  it("recovers each rejected buffer independently without another folder search", async () => {
    const doc = createDocument("backend api\n" + "#\n".repeat(4000), "file:///api.cfg");
    const other = createDocument("backend " + "x".repeat(100), "file:///other.cfg");
    mockTextDocuments.push(doc as never, other as never);
    setMockWorkspaceFile("file:///api.cfg", "backend api");
    setMockWorkspaceFile("file:///other.cfg", "backend other");
    const settings = defaultWorkspaceSymbolSettings({ maxLineBytes: 80 });
    await buildWorkspace(Infinity, Infinity, settings.include, settings);
    expect(workspaceIndexStatusForUri(doc.uri).fallbackReason).toMatch(/too-many-lines/);
    expect(resolveWorkspaceRebuildScopeOnOpen(doc)).toBe("incremental");
    const search = vi.spyOn(workspace, "findFiles");
    const edit = async (document: typeof doc, text: string) => {
      updateDocument(document, text);
      scheduleWorkspaceSymbolIndexRebuild(schema, settings, 4000, {
        scope: "incremental",
        document,
      });
      await vi.runAllTimersAsync();
    };
    await edit(doc, doc.getText() + "#");
    await edit(doc, "backend api");
    expect(getWorkspaceSymbolIndex()?.incomplete).toBe(true);
    expect(workspaceIndexStatusForUri(doc.uri).fallbackReason).toMatch(/line-too-long/);
    await edit(other, "backend other");
    expect(getWorkspaceSymbolIndex()?.incomplete).toBe(false);
    expect(getWorkspaceSymbolIndex()?.documents.size).toBe(2);
    await edit(doc, "backend api\n" + "#\n".repeat(4000));
    expect(getWorkspaceSymbolIndex()?.incomplete).toBe(true);
    await edit(doc, "backend api");
    expect(getWorkspaceSymbolIndex()?.incomplete).toBe(false);
    expect(search).not.toHaveBeenCalled();
  });

  it("enforces the folder file budget when skipped documents become eligible together", async () => {
    const settings = defaultWorkspaceSymbolSettings({ maxFiles: 1, maxLineBytes: 40 });
    const docs = ["a", "b"].map((name) => {
      const uri = `file:///${name}.cfg`;
      const doc = createDocument("backend " + name.repeat(50), uri);
      setMockWorkspaceFile(uri, doc.getText());
      mockTextDocuments.push(doc as never);
      return doc;
    });
    await buildWorkspace(1, Infinity, settings.include, settings);
    expect(getWorkspaceSymbolIndex()?.incomplete).toBe(true);
    for (const [i, document] of docs.entries()) {
      updateDocument(document, "backend api" + i);
      scheduleWorkspaceSymbolIndexRebuild(schema, settings, 4000, {
        scope: "incremental",
        document,
      });
    }
    await vi.runAllTimersAsync();
    expect(workspaceIndexStatusForUri(docs[0].uri).fallbackReason).toContain("maxFiles");
    expect(getWorkspaceSymbolIndex()).toBeNull();
  });

  it("does not reuse file-only reference diagnostics after a workspace cap", async () => {
    const text = "frontend web\n    bind :80\n    default_backend api\nbackend other";
    const doc = createDocument(text, "file:///web.cfg");
    const codes = () => computeDiagnostics(doc, schema, { unusedSymbols: true }).map((d) => d.code);
    expect(codes()).toContain("missing-reference");
    setMockWorkspaceFile("file:///web.cfg", text);
    setMockWorkspaceFile("file:///api.cfg", "backend api");
    await buildWorkspace(1);
    expect(workspaceIndexStatusForUri(doc.uri).fallbackReason).toContain("maxFiles");
    expect(codes()).not.toContain("missing-reference");
    expect(codes()).not.toContain("unused-section");
    await buildWorkspace();
    expect(codes()).toContain("unused-section");
    expect(codes()).not.toContain("missing-reference");
  });

  it("indexes a one-line file that exceeds the old default byte ceiling", async () => {
    const maxLines = 4000;
    const path = "file:///huge-one-line.cfg";
    const oversizedLine = "backend api " + "x".repeat(1_500_000);
    setMockWorkspaceFile(path, oversizedLine);
    setMockWorkspaceFileStat(path, Date.now(), oversizedLine.length);

    const readFileSpy = vi.spyOn(workspace.fs, "readFile");
    const result = await createDiskEntry(Uri.file(path) as never, schema, maxLines);

    expect(result).not.toBeNull();
    expect(readFileSpy).toHaveBeenCalled();
  });

  it("caps the workspace by total bytes when many one-line files stay under maxTotalLines", async () => {
    const fileBytes = 500_000;
    const padding = "x".repeat(fileBytes - "backend a".length);
    setMockWorkspaceFile("file:///a.cfg", `backend a${padding}`);
    setMockWorkspaceFile("file:///b.cfg", `backend b${padding}`);
    setMockWorkspaceFile("file:///c.cfg", `backend c${padding}`);

    await buildWorkspace(1000, 100000, ["**/*.cfg"], {
      maxTotalBytes: 1_000_000,
      maxLineBytes: 1_000_000,
    });

    expect(getWorkspaceSymbolIndex()).toBeNull();
    expect(hasCappedWorkspaceFolders()).toBe(true);
  });

  it("marks the folder capped when total bytes are exceeded", async () => {
    const fileBytes = 600_000;
    const padding = "x".repeat(fileBytes - "backend a".length);
    setMockWorkspaceFile("file:///a.cfg", `backend a${padding}`);
    setMockWorkspaceFile("file:///b.cfg", `backend b${padding}`);

    await buildWorkspace(1000, 100000, ["**/*.cfg"], {
      maxTotalBytes: 1_000_000,
      maxLineBytes: 1_000_000,
    });

    const openDoc = createDocument("backend open", "file:///open.cfg");
    mockTextDocuments.push(openDoc as never);

    expect(isDocumentWorkspaceIndexCapped(openDoc)).toBe(true);
  });

  it("still indexes ordinary small split HAProxy configs across files", async () => {
    setMockWorkspaceFile("file:///frontends/web.cfg", "frontend web\n    use_backend api");
    setMockWorkspaceFile("file:///backends/api.cfg", "backend api\n    server s1 127.0.0.1:80");

    const workspaceIndex = expectWorkspaceIndex(await buildWorkspace());

    expect(findWorkspaceDefinitions(workspaceIndex, "proxy-section", "api", null)).toHaveLength(1);
  });

  it("skips files with a line longer than maxLineBytes", async () => {
    const longLine = "backend api " + "x".repeat(10_000);
    setMockWorkspaceFile("file:///long-line.cfg", longLine);

    const result = await createDiskEntry(
      Uri.file("file:///long-line.cfg") as never,
      schema,
      4000,
      undefined,
      {
        maxFileBytes: 2_000_000,
        maxLineBytes: 8192,
      },
    );

    expect(result).toBeNull();
  });

  it("skips a line whose UTF-8 byte length exceeds maxLineBytes", async () => {
    const longUtf8Line = `backend ${"é".repeat(50)}`;
    setMockWorkspaceFile("file:///utf8-long-line.cfg", longUtf8Line);

    const result = await createDiskEntry(
      Uri.file("file:///utf8-long-line.cfg") as never,
      schema,
      4000,
      undefined,
      {
        maxFileBytes: 2_000_000,
        maxLineBytes: 80,
      },
    );

    expect(result).toBeNull();
  });

  it("does not apply maxLineBytes when the limit is disabled", async () => {
    const longLine = "backend api " + "x".repeat(10_000);
    setMockWorkspaceFile("file:///unlimited-line.cfg", longLine);

    const result = await createDiskEntry(
      Uri.file("file:///unlimited-line.cfg") as never,
      schema,
      4000,
      undefined,
      {
        maxFileBytes: 2_000_000,
        maxLineBytes: 0,
      },
    );

    expect(result).not.toBeNull();
  });

  it("indexes files whose lines stay well under maxLineBytes", async () => {
    setMockWorkspaceFile("file:///short-line.cfg", "backend api\n    server s1 127.0.0.1:80");

    const result = await createDiskEntry(
      Uri.file("file:///short-line.cfg") as never,
      schema,
      4000,
      undefined,
      {
        maxFileBytes: 2_000_000,
        maxLineBytes: 8192,
      },
    );

    expect(result).not.toBeNull();
  });
});
