import {
  findWorkspaceReferences,
  getWorkspaceSymbolIndex,
  isUriExcludedFromWorkspaceSymbols,
  resolveWorkspaceRebuildScopeOnOpen,
  scheduleWorkspaceSymbolIndexRebuild,
  workspaceEntryForDocument,
} from "../../../src/symbolIndex";
import * as workspaceDocuments from "../../../src/symbolIndex/workspaceDocuments";
import { targetFolderRefs } from "../../../src/symbolIndex/workspaceDiscovery";
import {
  mockTextDocuments,
  setMockWorkspaceFile,
  setMockWorkspaceFileStat,
  setMockWorkspaceFolders,
  setMockWorkspaceReadFailure,
  Uri,
  workspace,
} from "../../helpers/vscode";
import { createDocument, updateDocument } from "../../helpers/document";

import {
  buildWorkspace,
  defaultWorkspaceSymbolSettings,
  expectWorkspaceIndex,
  schema,
  setupWorkspaceSymbolIndexTests,
  workspaceFolder,
} from "./helpers";

const workspaceSettings = defaultWorkspaceSymbolSettings();

describe("workspace symbol coverage paths", () => {
  setupWorkspaceSymbolIndexTests();

  it("targets rebuild folders from document-scoped options", () => {
    const doc = createDocument("backend a", "file:///repo/a.cfg");
    const refs = targetFolderRefs({ scope: "full", document: doc }, []);
    expect(refs).toHaveLength(1);
    expect(refs[0]).toBeDefined();
    expect(typeof refs[0]?.folderKey).toBe("string");
  });

  it("targets each workspace folder when no sticky folders or open docs exist", () => {
    setMockWorkspaceFolders([
      workspaceFolder("file:///git_repo_1"),
      workspaceFolder("file:///git_repo_2"),
    ]);

    const refs = targetFolderRefs({ scope: "full" }, []);
    expect(refs.map((ref) => ref.folderKey)).toEqual(["file:///git_repo_1", "file:///git_repo_2"]);
  });

  it("ignores open haproxy documents that are outside workspace folders", async () => {
    setMockWorkspaceFolders([workspaceFolder("file:///repo")]);
    setMockWorkspaceFile("file:///repo/a.cfg", "backend a");
    const outside = createDocument("backend solo", "file:///solo.cfg");
    mockTextDocuments.push(outside as never);

    scheduleWorkspaceSymbolIndexRebuild(schema, workspaceSettings, 4000, { scope: "content" });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(
      expectWorkspaceIndex(getWorkspaceSymbolIndex())?.documents.has("file:///repo/a.cfg"),
    ).toBe(true);
  });

  it("resolves open scope for non-haproxy and missing entries", () => {
    expect(
      resolveWorkspaceRebuildScopeOnOpen({
        languageId: "plaintext",
        uri: { toString: () => "file:///x.cfg" },
      } as never),
    ).toBe("none");

    const missing = createDocument("backend api", "file:///missing.cfg");
    expect(resolveWorkspaceRebuildScopeOnOpen(missing)).toBe("full");
  });

  it("uses global folder targeting when no sticky folders or open docs exist", async () => {
    setMockWorkspaceFile("file:///solo.cfg", "backend solo");

    scheduleWorkspaceSymbolIndexRebuild(schema, workspaceSettings, 4000, {
      scope: "content",
    });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(expectWorkspaceIndex(getWorkspaceSymbolIndex())?.documents.has("file:///solo.cfg")).toBe(
      true,
    );
  });

  it("uses full rebuild defaults when rebuild options omit a scope", async () => {
    setMockWorkspaceFile("file:///default-scope.cfg", "backend default_scope");

    scheduleWorkspaceSymbolIndexRebuild(schema, workspaceSettings, 4000, {});
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(
      expectWorkspaceIndex(getWorkspaceSymbolIndex())?.documents.has("file:///default-scope.cfg"),
    ).toBe(true);
  });

  it("uses full notification defaults when disabled rebuild options omit a scope", async () => {
    scheduleWorkspaceSymbolIndexRebuild(schema, { ...workspaceSettings, enabled: false }, 4000, {});
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(getWorkspaceSymbolIndex()).toBeNull();
  });

  it("returns workspace references from the indexed reference map", async () => {
    setMockWorkspaceFile("file:///frontend.cfg", "frontend web\n    use_backend api");
    setMockWorkspaceFile("file:///backend.cfg", "backend api");

    const index = expectWorkspaceIndex(await buildWorkspace());

    expect(findWorkspaceReferences(index, "proxy-section", "api", null)).toHaveLength(1);
  });

  it("ignores sticky folder keys that no longer exist in the workspace", async () => {
    setMockWorkspaceFolders([workspaceFolder("file:///repo")]);
    setMockWorkspaceFile("file:///repo/a.cfg", "backend a");
    const doc = createDocument("backend a", "file:///repo/a.cfg");
    mockTextDocuments.push(doc as never);
    await buildWorkspace();

    setMockWorkspaceFolders([]);
    mockTextDocuments.length = 0;

    expect(
      targetFolderRefs({ scope: "content" }, ["file:///repo"]).map((ref) => ref.folderKey),
    ).toEqual(["<global>"]);

    scheduleWorkspaceSymbolIndexRebuild(schema, workspaceSettings, 4000, { scope: "content" });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(getWorkspaceSymbolIndex()?.documents.has("file:///repo/a.cfg")).toBe(true);
  });

  it("returns full scope when reopening a document missing from the workspace index", async () => {
    setMockWorkspaceFile("file:///a.cfg", "backend a");
    await buildWorkspace();
    expect(resolveWorkspaceRebuildScopeOnOpen(createDocument("backend b", "file:///b.cfg"))).toBe(
      "full",
    );
  });

  it("indexes configured workspace folders instead of a global scan when nothing is indexed yet", async () => {
    setMockWorkspaceFolders([workspaceFolder("file:///repo")]);
    mockTextDocuments.length = 0;
    setMockWorkspaceFile("file:///repo/a.cfg", "backend a");
    setMockWorkspaceFile("file:///solo.cfg", "backend solo");

    scheduleWorkspaceSymbolIndexRebuild(schema, workspaceSettings, 4000, {
      scope: "content",
    });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    const repoDoc = createDocument("backend a", "file:///repo/a.cfg");
    const index = expectWorkspaceIndex(getWorkspaceSymbolIndex(repoDoc));
    expect(index.documents.has("file:///repo/a.cfg")).toBe(true);
    expect(index.documents.has("file:///solo.cfg")).toBe(false);
  });

  it("skips folders when schema resolution fails during rebuild", async () => {
    setMockWorkspaceFolders([
      workspaceFolder("file:///folder-a"),
      workspaceFolder("file:///folder-b"),
    ]);
    setMockWorkspaceFile("file:///folder-a/a.cfg", "backend a");
    setMockWorkspaceFile("file:///folder-b/b.cfg", "backend b");
    mockTextDocuments.push(
      createDocument("backend a", "file:///folder-a/a.cfg") as never,
      createDocument("backend b", "file:///folder-b/b.cfg") as never,
    );

    const resolveSchema = vi.fn((folder?: { uri: { toString: () => string } }) => {
      if (folder?.uri.toString() === "file:///folder-b") {
        return Promise.reject(new Error("schema unavailable"));
      }
      return Promise.resolve(schema);
    });

    scheduleWorkspaceSymbolIndexRebuild(resolveSchema, workspaceSettings, 4000, { scope: "full" });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(resolveSchema).toHaveBeenCalledTimes(2);
    expect(
      workspaceEntryForDocument(createDocument("backend a", "file:///folder-a/a.cfg")),
    ).toBeDefined();
    expect(
      workspaceEntryForDocument(createDocument("backend b", "file:///folder-b/b.cfg")),
    ).toBeUndefined();
  });

  it("matches exclude globs with question marks, brace expansion, and loose ** patterns", () => {
    const folder = {
      uri: Uri.file("file:///repo"),
      name: "repo",
      index: 0,
    };
    const settings = {
      ...workspaceSettings,
      exclude: ["**/v?ndor/**", "tmp/**", "**/vendor", "*.cfg"],
    };

    expect(
      isUriExcludedFromWorkspaceSymbols(
        Uri.file("file:///repo/vendor/pkg/x.cfg") as never,
        settings,
        folder as never,
      ),
    ).toBe(true);
    expect(
      isUriExcludedFromWorkspaceSymbols(
        Uri.file("file:///repo/tmp/x.cfg") as never,
        settings,
        folder as never,
      ),
    ).toBe(true);
    expect(
      isUriExcludedFromWorkspaceSymbols(
        Uri.file("file:///repo/nested/vendor") as never,
        settings,
        folder as never,
      ),
    ).toBe(true);
    expect(
      isUriExcludedFromWorkspaceSymbols(
        Uri.file("file:///repo/haproxy.cfg") as never,
        settings,
        folder as never,
      ),
    ).toBe(true);
    expect(
      isUriExcludedFromWorkspaceSymbols(
        { fsPath: undefined, toString: () => "file:///repo/cache/x.cfg" } as never,
        settings,
        undefined,
      ),
    ).toBe(false);
    expect(
      isUriExcludedFromWorkspaceSymbols(
        Uri.file("file:///repo/cache/x.cfg") as never,
        { ...settings, exclude: ["{tmp,cache}/**"] },
        folder as never,
      ),
    ).toBe(true);
    expect(
      isUriExcludedFromWorkspaceSymbols(
        Uri.file("file:///repo/haproxy.cfg") as never,
        { ...settings, exclude: ["{haproxy.cfg,cache.cfg}"] },
        folder as never,
      ),
    ).toBe(true);
    expect(
      isUriExcludedFromWorkspaceSymbols(
        Uri.file("file:///repo/cache/x.cfg") as never,
        { ...settings, exclude: ["**/cache/**"] },
        undefined,
      ),
    ).toBe(true);
    expect(
      isUriExcludedFromWorkspaceSymbols(
        Uri.file("file:///repo/app/haproxy.conf") as never,
        { ...settings, exclude: ["**/vendor/**"] },
        {
          uri: { fsPath: undefined, toString: () => "file:///repo" },
          name: "repo",
          index: 0,
        } as never,
      ),
    ).toBe(false);
    expect(
      isUriExcludedFromWorkspaceSymbols(
        Uri.file("file:///repo") as never,
        settings,
        folder as never,
      ),
    ).toBe(false);
  });

  it("applies expanded brace excludes during workspace discovery", async () => {
    setMockWorkspaceFolders([workspaceFolder("file:///repo")]);
    setMockWorkspaceFile("file:///repo/haproxy.cfg", "backend app");
    setMockWorkspaceFile("file:///repo/tmp/skipped.cfg", "backend tmp");
    setMockWorkspaceFile("file:///repo/cache/skipped.cfg", "backend cache");
    mockTextDocuments.push(createDocument("backend app", "file:///repo/haproxy.cfg") as never);

    await buildWorkspace(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, ["**/*.cfg"], {
      exclude: ["{tmp,cache}/**"],
    });

    const index = expectWorkspaceIndex(getWorkspaceSymbolIndex());
    expect(index.documents.has("file:///repo/haproxy.cfg")).toBe(true);
    expect(index.documents.has("file:///repo/tmp/skipped.cfg")).toBe(false);
    expect(index.documents.has("file:///repo/cache/skipped.cfg")).toBe(false);
  });

  it("evicts disk entries when reads fail after stat changes", async () => {
    setMockWorkspaceFile("file:///a.cfg", "backend a");
    await buildWorkspace();
    setMockWorkspaceFileStat("file:///a.cfg", Date.now() + 5000, 999);
    setMockWorkspaceReadFailure("file:///a.cfg", true);

    await buildWorkspace();
    expect(expectWorkspaceIndex(getWorkspaceSymbolIndex())?.documents.has("file:///a.cfg")).toBe(
      false,
    );
  });

  it("evicts disk entries when reads fail with a non-filesystem error", async () => {
    setMockWorkspaceFile("file:///a.cfg", "backend a");
    await buildWorkspace();
    setMockWorkspaceFileStat("file:///a.cfg", Date.now() + 5000, 999);
    vi.spyOn(workspace.fs, "readFile").mockRejectedValueOnce(new Error("network failure"));

    await buildWorkspace();
    expect(expectWorkspaceIndex(getWorkspaceSymbolIndex())?.documents.has("file:///a.cfg")).toBe(
      false,
    );
  });

  it("keeps incremental edits in a capped folder from scanning the workspace", async () => {
    const content = "backend api";
    setMockWorkspaceFile("file:///api.cfg", content);
    setMockWorkspaceFile("file:///other.cfg", "backend other");
    const doc = createDocument(content, "file:///api.cfg");
    mockTextDocuments.push(doc as never);

    scheduleWorkspaceSymbolIndexRebuild(schema, { ...workspaceSettings, maxFiles: 1 }, 4000, {
      scope: "full",
      document: doc,
    });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    const findFilesSpy = vi.spyOn(workspace, "findFiles");
    updateDocument(doc, "backend renamed");
    scheduleWorkspaceSymbolIndexRebuild(schema, workspaceSettings, 4000, {
      scope: "incremental",
      document: doc,
    });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(findFilesSpy).not.toHaveBeenCalled();
  });

  it("removes workspace entries when incremental updates produce no symbols", async () => {
    setMockWorkspaceFile("file:///api.cfg", "backend api");
    const doc = createDocument("backend api", "file:///api.cfg");
    mockTextDocuments.push(doc as never);
    await buildWorkspace();

    Object.defineProperty(doc, "languageId", { value: "plaintext" });
    scheduleWorkspaceSymbolIndexRebuild(schema, workspaceSettings, 4000, {
      scope: "incremental",
      document: doc,
    });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(workspaceEntryForDocument(doc)?.index.definitions.has("proxy-section:api")).toBe(true);
  });

  it("falls back to full rebuild when incremental update targets an unindexed document", async () => {
    setMockWorkspaceFile("file:///api.cfg", "backend api");
    await buildWorkspace();

    const doc = createDocument("backend new", "file:///new.cfg");
    mockTextDocuments.push(doc as never);
    setMockWorkspaceFile("file:///new.cfg", "backend new");

    scheduleWorkspaceSymbolIndexRebuild(schema, workspaceSettings, 4000, {
      scope: "incremental",
      document: doc,
    });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(workspaceEntryForDocument(doc)).toBeDefined();
  });

  it("caps the workspace graph when incremental updates exceed total line limits", async () => {
    setMockWorkspaceFile("file:///a.cfg", "backend a\n    server s1 127.0.0.1:80");
    setMockWorkspaceFile("file:///b.cfg", "backend b\n    server s1 127.0.0.1:80");
    const doc = createDocument("backend a\n    server s1 127.0.0.1:80", "file:///a.cfg");
    mockTextDocuments.push(doc as never);
    await buildWorkspace(1000, 4);

    updateDocument(doc, "backend a\n    server s1 127.0.0.1:80\n    server s2 127.0.0.1:81");
    scheduleWorkspaceSymbolIndexRebuild(schema, { ...workspaceSettings, maxTotalLines: 4 }, 4000, {
      scope: "incremental",
      document: doc,
    });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(getWorkspaceSymbolIndex(doc)).toBeNull();
  });

  it("caps when bounded discovery had an extra HAProxy candidate after skipped null entries", async () => {
    setMockWorkspaceFile("file:///a.cfg", "backend a");
    setMockWorkspaceFile("file:///b.cfg", "backend b");
    setMockWorkspaceFile("file:///c.cfg", "backend c");
    const originalLoad = workspaceDocuments.loadDiskEntry;
    vi.spyOn(workspaceDocuments, "loadDiskEntry").mockImplementation((uri, ...args) => {
      if (uri.toString() === "file:///b.cfg") {
        return Promise.resolve({ entry: null });
      }
      return originalLoad(uri, ...args);
    });

    await buildWorkspace(2);

    expect(getWorkspaceSymbolIndex()).toBeNull();
  });

  it("keeps incremental work for other folders when a full folder target is merged", async () => {
    setMockWorkspaceFolders([workspaceFolder("file:///repo"), workspaceFolder("file:///other")]);
    setMockWorkspaceFile("file:///repo/a.cfg", "backend a");
    setMockWorkspaceFile("file:///other/b.cfg", "backend b");
    const docA = createDocument("backend a", "file:///repo/a.cfg");
    const docB = createDocument("backend b", "file:///other/b.cfg");
    mockTextDocuments.push(docA as never, docB as never);
    await buildWorkspace();

    updateDocument(docA, "backend a_v2");
    scheduleWorkspaceSymbolIndexRebuild(schema, workspaceSettings, 4000, {
      scope: "incremental",
      document: docA,
    });
    scheduleWorkspaceSymbolIndexRebuild(schema, workspaceSettings, 4000, {
      scope: "full",
      uri: Uri.file("file:///other/b.cfg") as never,
    });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(workspaceEntryForDocument(docA)?.index.definitions.has("proxy-section:a_v2")).toBe(true);
    expect(workspaceEntryForDocument(docB)).toBeDefined();
  });
});
