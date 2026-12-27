import * as vscode from "vscode";

import { getSymbolIndex } from "../../../src/document/session";
import { prepareRename, provideRenameEdits } from "../../../src/navigation/rename";
import {
  clearWorkspaceSymbolIndex,
  scheduleWorkspaceSymbolIndexRebuild,
} from "../../../src/symbolIndex";
import {
  mockTextDocuments,
  resetMockVscode,
  setMockConfig,
  setMockWorkspaceFile,
  setMockWorkspaceFolders,
  Uri,
} from "../../helpers/vscode";
import { createDocument, updateDocument } from "../../helpers/document";
import { loadSchema } from "../../helpers/schema";
import { defaultWorkspaceSymbolSettings } from "../workspaceSymbolIndex/helpers";

const schema = loadSchema("3.4");

function resetRenameTestState(): void {
  resetMockVscode();
  mockTextDocuments.length = 0;
  clearWorkspaceSymbolIndex();
}

function pos(line: number, character: number): vscode.Position {
  return { line, character } as vscode.Position;
}

function editRanges(
  edit: vscode.WorkspaceEdit,
): Array<{ line: number; start: number; end: number; text: string }> {
  return (
    (edit as unknown as { edits: Array<{ uri?: unknown; range: vscode.Range; newText: string }> })
      .edits ?? []
  )
    .map(({ range, newText }) => ({
      line: range.start.line,
      start: range.start.character,
      end: range.end.character,
      text: newText,
    }))
    .sort((a, b) => a.line - b.line || a.start - b.start);
}

function editUris(edit: vscode.WorkspaceEdit): string[] {
  return [
    ...new Set(
      (
        (edit as unknown as { edits: Array<{ uri?: { fsPath?: string; toString: () => string } }> })
          .edits ?? []
      ).map((entry) => entry.uri?.toString() ?? String(entry.uri)),
    ),
  ].sort();
}

describe("rename provider", () => {
  it("renames backend definitions and use_backend/default_backend references", () => {
    const doc = createDocument(
      "backend api\nfrontend web\n    use_backend api\n    default_backend api",
    );
    const edit = provideRenameEdits(doc, pos(2, "    use_backend ".length), "api_v2", schema, 4000);
    expect(edit).not.toBeNull();
    expect(editRanges(edit as vscode.WorkspaceEdit)).toEqual([
      { line: 0, start: "backend ".length, end: "backend api".length, text: "api_v2" },
      {
        line: 2,
        start: "    use_backend ".length,
        end: "    use_backend api".length,
        text: "api_v2",
      },
      {
        line: 3,
        start: "    default_backend ".length,
        end: "    default_backend api".length,
        text: "api_v2",
      },
    ]);
  });

  it("renames negated ACL references without replacing the bang", () => {
    const doc = createDocument(
      "frontend web\n    acl is_api path_beg /api\n    http-request deny if !is_api",
    );
    const col = "    http-request deny if !is_api".indexOf("is_api");
    const prepared = prepareRename(doc, pos(2, col), schema, 4000);
    expect(prepared?.range.start.character).toBe(col);

    const edit = provideRenameEdits(doc, pos(2, col), "is_admin", schema, 4000);
    expect(editRanges(edit as vscode.WorkspaceEdit)).toEqual([
      { line: 1, start: "    acl ".length, end: "    acl is_api".length, text: "is_admin" },
      { line: 2, start: col, end: col + "is_api".length, text: "is_admin" },
    ]);
  });

  it("renames a filter-config instance id without advertising class/id", () => {
    const doc = createDocument(
      "listen orders\n    filter-config trace id T1 enabled\n    filter-sequence response trace/T1:before(trace/T1)",
    );
    const col = "    filter-config trace id T1 enabled".indexOf("T1");
    const prepared = prepareRename(doc, pos(1, col), schema, 4000);
    expect(prepared?.placeholder).toBe("T1");
    const edit = provideRenameEdits(doc, pos(1, col), "T9", schema, 4000);
    expect(
      editRanges(edit as vscode.WorkspaceEdit).every(
        (entry) => entry.text === "T9" || entry.text === "trace/T9",
      ),
    ).toBe(true);
    expect(editRanges(edit as vscode.WorkspaceEdit).some((entry) => entry.text === "T9")).toBe(
      true,
    );

    const longerRename = provideRenameEdits(doc, pos(1, col), "T99", schema, 4000);
    expect(
      editRanges(longerRename as vscode.WorkspaceEdit).some((entry) => entry.text === "T99"),
    ).toBe(true);
  });

  it("renames a quoted section name without keeping the original quotes in the replacement", () => {
    const doc = createDocument('backend "api"\nfrontend web\n    use_backend api');
    const edit = provideRenameEdits(doc, pos(0, 'backend "'.length), "api_v2", schema, 4000);
    expect(editRanges(edit as vscode.WorkspaceEdit).some((entry) => entry.text === "api_v2")).toBe(
      true,
    );
  });

  it("renames only the selected filter in split filter-sequence references", () => {
    const doc = createDocument(
      "frontend web\n    filter comp-req\n    filter comp-res\n    filter-sequence request comp-req,comp-res",
    );
    const col = "    filter-sequence request comp-req,comp-res".indexOf("comp-res");
    const edit = provideRenameEdits(doc, pos(3, col), "comp-alt", schema, 4000);
    expect(editRanges(edit as vscode.WorkspaceEdit)).toEqual([
      { line: 2, start: "    filter ".length, end: "    filter comp-res".length, text: "comp-alt" },
      { line: 3, start: col, end: col + "comp-res".length, text: "comp-alt" },
    ]);
  });

  it("rejects invalid names and same-scope collisions", () => {
    const doc = createDocument("frontend web\n    acl one path /one\n    acl two path /two");
    const col = "    acl one".indexOf("one");
    expect(() => provideRenameEdits(doc, pos(1, col), "", schema, 4000)).toThrow("cannot be empty");
    expect(() => provideRenameEdits(doc, pos(1, col), "bad/name", schema, 4000)).toThrow(
      "cannot contain",
    );
    expect(() => provideRenameEdits(doc, pos(1, col), "two", schema, 4000)).toThrow(
      "already exists",
    );
  });

  it("renames environment variable definitions and references with env-name validation", () => {
    const doc = createDocument(
      [
        "global",
        "    setenv FOO bar",
        '    log "${FOO-default}:514" local0',
        "    http-request deny if { env(FOO) -m found }",
      ].join("\n"),
    );
    const edit = provideRenameEdits(doc, pos(2, '    log "${'.length), "FOO_V2", schema, 4000);
    expect(editRanges(edit as vscode.WorkspaceEdit)).toEqual([
      { line: 1, start: "    setenv ".length, end: "    setenv FOO".length, text: "FOO_V2" },
      { line: 2, start: '    log "${'.length, end: '    log "${FOO'.length, text: "FOO_V2" },
      {
        line: 3,
        start: "    http-request deny if { env(".length,
        end: "    http-request deny if { env(FOO".length,
        text: "FOO_V2",
      },
    ]);

    expect(() =>
      provideRenameEdits(doc, pos(1, "    setenv ".length), "bad-name", schema, 4000),
    ).toThrow("environment variable names");
    expect(() => provideRenameEdits(doc, pos(1, "    setenv ".length), "", schema, 4000)).toThrow(
      "environment variable names cannot be empty",
    );
  });

  it("renames runtime variables across set-var and var() with name validation", () => {
    const doc = createDocument(
      [
        "frontend web",
        "    http-request set-var(txn.host) req.hdr(host)",
        "    http-request deny if { var(txn.host) -m found }",
      ].join("\n"),
    );
    const col = "    http-request deny if { var(txn.host) -m found }".indexOf("txn.host");
    const edit = provideRenameEdits(doc, pos(2, col), "txn.hostname", schema, 4000);
    expect(editRanges(edit as vscode.WorkspaceEdit)).toEqual([
      {
        line: 1,
        start: "    http-request set-var(".length,
        end: "    http-request set-var(txn.host".length,
        text: "txn.hostname",
      },
      { line: 2, start: col, end: col + "txn.host".length, text: "txn.hostname" },
    ]);

    expect(() => provideRenameEdits(doc, pos(2, col), "bad-name", schema, 4000)).toThrow(
      "variable names",
    );
    expect(() => provideRenameEdits(doc, pos(2, col), "", schema, 4000)).toThrow(
      "variable names cannot be empty",
    );
  });

  it("returns null when no renameable symbol can be resolved", () => {
    const doc = createDocument("frontend web\n    use_backend api");
    expect(prepareRename(doc, pos(1, 0), schema, 4000)).toBeNull();
    expect(provideRenameEdits(doc, pos(1, 0), "api_v2", schema, 4000)).toBeNull();
    expect(prepareRename(doc, pos(1, "    use_backend ".length), schema, 1)).toBeNull();
  });

  it("refuses rename before the first workspace build completes", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///backends/api.cfg", "backend api");
    setMockWorkspaceFile("file:///frontends/web.cfg", "frontend web\n    use_backend api");
    const frontend = createDocument(
      "frontend web\n    use_backend api",
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(frontend as never);

    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    expect(() =>
      provideRenameEdits(frontend, pos(1, "    use_backend ".length), "api_v2", schema, 4000),
    ).toThrow("Workspace symbols are updating");

    await vi.runAllTimersAsync();
    await Promise.resolve();

    const edit = provideRenameEdits(
      frontend,
      pos(1, "    use_backend ".length),
      "api_v2",
      schema,
      4000,
    );
    expect(editRanges(edit as vscode.WorkspaceEdit)).toHaveLength(2);
    expect(editUris(edit as vscode.WorkspaceEdit)).toEqual([
      "file:///backends/api.cfg",
      "file:///frontends/web.cfg",
    ]);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("returns local edits when the new name matches the current name", () => {
    const doc = createDocument("frontend web\n    use_backend api\nbackend api");
    const edit = provideRenameEdits(doc, pos(1, "    use_backend ".length), "api", schema, 4000);
    expect(edit).not.toBeNull();
  });

  it("renames backend definitions and references across workspace files", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///backends/api.cfg", "backend api\n    server s1 127.0.0.1:80");
    setMockWorkspaceFile("file:///frontends/web.cfg", "frontend web\n    use_backend api");
    const frontend = createDocument(
      "frontend web\n    use_backend api",
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(frontend as never);

    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();

    const edit = provideRenameEdits(
      frontend,
      pos(1, "    use_backend ".length),
      "api_v2",
      schema,
      4000,
    );
    expect(editRanges(edit as vscode.WorkspaceEdit)).toHaveLength(2);
    expect(editUris(edit as vscode.WorkspaceEdit)).toEqual([
      "file:///backends/api.cfg",
      "file:///frontends/web.cfg",
    ]);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("rejects workspace edits after a different buffer reopens at the same URI and version", async () => {
    vi.useFakeTimers();
    try {
      resetRenameTestState();
      const backend = createDocument("backend api", "file:///backends/api.cfg");
      const frontend = createDocument(
        "frontend web\n    use_backend api",
        "file:///frontends/web.cfg",
      );
      for (const document of [backend, frontend]) {
        setMockWorkspaceFile(document.uri.toString(), document.getText());
        mockTextDocuments.push(document as never);
      }
      scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
      await vi.runAllTimersAsync();

      const reopened = createDocument(
        "frontend web\n    # shifted\n    use_backend api",
        frontend.uri.toString(),
      );
      expect(reopened.version).toBe(frontend.version);
      mockTextDocuments[1] = reopened as never;
      expect(() => provideRenameEdits(backend, pos(0, 8), "renamed", schema, 4000)).toThrow(
        "Workspace symbols are updating",
      );
    } finally {
      clearWorkspaceSymbolIndex();
      vi.useRealTimers();
    }
  });

  it("does not return edits at stale offsets in another open buffer", async () => {
    vi.useFakeTimers();
    try {
      resetRenameTestState();
      const backend = createDocument("backend api", "file:///backends/api.cfg");
      const frontend = createDocument(
        "frontend web\n    use_backend api",
        "file:///frontends/web.cfg",
      );
      for (const document of [backend, frontend]) {
        setMockWorkspaceFile(document.uri.toString(), document.getText());
        mockTextDocuments.push(document as never);
      }
      scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
      await vi.runAllTimersAsync();
      updateDocument(frontend, "frontend web\n    # inserted\n    use_backend api");

      expect(() => provideRenameEdits(backend, pos(0, 8), "renamed", schema, 4000)).toThrow(
        "Workspace symbols are updating",
      );
    } finally {
      clearWorkspaceSymbolIndex();
      vi.useRealTimers();
    }
  });

  it("renames an unresolved local reference when its document is workspace-indexed", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    const content = "frontend web\n    use_backend missing";
    setMockWorkspaceFile("file:///frontends/web.cfg", content);
    const frontend = createDocument(content, "file:///frontends/web.cfg");
    mockTextDocuments.push(frontend as never);

    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();

    const edit = provideRenameEdits(
      frontend,
      pos(1, "    use_backend ".length),
      "renamed",
      schema,
      4000,
    );
    expect(editRanges(edit as vscode.WorkspaceEdit)).toEqual([
      {
        line: 1,
        start: "    use_backend ".length,
        end: "    use_backend missing".length,
        text: "renamed",
      },
    ]);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("renames environment variables across workspace files", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///global.cfg", "global\n    setenv FOO bar");
    setMockWorkspaceFile(
      "file:///frontends/web.cfg",
      ["frontend web", '    log "${FOO-default}:514" local0'].join("\n"),
    );
    const frontend = createDocument(
      ["frontend web", '    log "${FOO-default}:514" local0'].join("\n"),
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(frontend as never);

    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();

    const edit = provideRenameEdits(frontend, pos(1, '    log "${'.length), "FOO_V2", schema, 4000);
    expect(editRanges(edit as vscode.WorkspaceEdit)).toHaveLength(2);
    expect(editUris(edit as vscode.WorkspaceEdit)).toEqual([
      "file:///frontends/web.cfg",
      "file:///global.cfg",
    ]);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("rejects workspace-wide environment variable collisions during rename", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///global.cfg", "global\n    setenv FOO bar\n    presetenv BAR baz");
    setMockWorkspaceFile(
      "file:///frontends/web.cfg",
      ["frontend web", '    log "${FOO-default}:514" local0'].join("\n"),
    );
    const frontend = createDocument(
      ["frontend web", '    log "${FOO-default}:514" local0'].join("\n"),
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(frontend as never);

    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(() =>
      provideRenameEdits(frontend, pos(1, '    log "${'.length), "BAR", schema, 4000),
    ).toThrow("already exists");
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("rejects workspace-wide duplicate names during cross-file rename", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///backends/api.cfg", "backend api");
    setMockWorkspaceFile("file:///backends/other.cfg", "backend other");
    setMockWorkspaceFile("file:///frontends/web.cfg", "frontend web\n    use_backend api");
    const frontend = createDocument(
      "frontend web\n    use_backend api",
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(frontend as never);

    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(() =>
      provideRenameEdits(frontend, pos(1, "    use_backend ".length), "other", schema, 4000),
    ).toThrow("already exists");
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("rejects workspace-wide rename when multiple definitions share the old name", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///prod/backend.cfg", "backend api");
    setMockWorkspaceFile("file:///staging/backend.cfg", "backend api");
    setMockWorkspaceFile("file:///prod/frontend.cfg", "frontend web\n    use_backend api");
    const frontend = createDocument(
      "frontend web\n    use_backend api",
      "file:///prod/frontend.cfg",
    );
    mockTextDocuments.push(frontend as never);

    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(() =>
      provideRenameEdits(frontend, pos(1, "    use_backend ".length), "prod_api", schema, 4000),
    ).toThrow(/definitions exist/);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("allows workspace-wide ACL rename when duplicate names are in different scopes", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile(
      "file:///frontends/web.cfg",
      "frontend web\n    acl is_api path_beg /api\n    http-request deny if !is_api",
    );
    setMockWorkspaceFile(
      "file:///frontends/admin.cfg",
      "frontend admin\n    acl is_api path_beg /admin",
    );
    const web = createDocument(
      "frontend web\n    acl is_api path_beg /api\n    http-request deny if !is_api",
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(web as never);

    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();

    const col = "    http-request deny if !is_api".indexOf("is_api");
    const edit = provideRenameEdits(web, pos(2, col), "is_public", schema, 4000);
    expect(edit).not.toBeNull();
    expect(editUris(edit as vscode.WorkspaceEdit)).toEqual(["file:///frontends/web.cfg"]);
    expect(editRanges(edit as vscode.WorkspaceEdit)).toHaveLength(2);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("blocks rename when one file profile fails to load", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///backends/api.cfg", "backend api");
    setMockWorkspaceFile("file:///frontends/web.cfg", "frontend web\n    use_backend api");
    const backend = createDocument("backend api", "file:///backends/api.cfg");
    const frontend = createDocument(
      "frontend web\n    use_backend api",
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(backend as never, frontend as never);
    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();
    const resolveSchema = (_folder: unknown, uri?: { toString(): string }) =>
      uri?.toString().includes("web.cfg")
        ? Promise.reject(new Error("schema unavailable"))
        : Promise.resolve(schema);
    scheduleWorkspaceSymbolIndexRebuild(resolveSchema, defaultWorkspaceSymbolSettings(), 4000, {
      scope: "incremental",
      document: backend,
    });
    scheduleWorkspaceSymbolIndexRebuild(resolveSchema, defaultWorkspaceSymbolSettings(), 4000, {
      scope: "incremental",
      document: frontend,
    });
    await vi.runAllTimersAsync();
    await Promise.resolve();
    expect(() =>
      provideRenameEdits(backend, pos(0, "backend ".length), "api_v2", schema, 4000),
    ).toThrow(/skipped eligible files/);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("blocks rename when one file profile fails during the initial folder build", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///backends/api.cfg", "backend api");
    setMockWorkspaceFile("file:///frontends/web.cfg", "frontend web\n    use_backend api");
    const backend = createDocument("backend api", "file:///backends/api.cfg");
    const frontend = createDocument(
      "frontend web\n    use_backend api",
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(backend as never, frontend as never);
    const resolveSchema = (_folder: unknown, uri?: { toString(): string }) =>
      uri?.toString().includes("web.cfg")
        ? Promise.reject(new Error("schema unavailable"))
        : Promise.resolve(schema);
    scheduleWorkspaceSymbolIndexRebuild(resolveSchema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();
    expect(() =>
      provideRenameEdits(backend, pos(0, "backend ".length), "api_v2", schema, 4000),
    ).toThrow(/skipped eligible files/);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("blocks rename when an eligible file was skipped for line limits", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    const longFrontend = `frontend web\n${"    # pad\n".repeat(4000)}    use_backend api\n`;
    setMockWorkspaceFile("file:///backends/api.cfg", "backend api");
    setMockWorkspaceFile("file:///frontends/web.cfg", longFrontend);
    const backend = createDocument("backend api", "file:///backends/api.cfg");
    mockTextDocuments.push(backend as never);
    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();
    expect(() =>
      provideRenameEdits(backend, pos(0, "backend ".length), "api_v2", schema, 4000),
    ).toThrow(/skipped eligible files/);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("falls back to the current file when the folder graph is capped or excluded", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///backends/api.cfg", "backend api");
    setMockWorkspaceFile("file:///frontends/web.cfg", "frontend web\n    use_backend api");
    const frontend = createDocument(
      "frontend web\n    use_backend api",
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(frontend as never);
    scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings({ maxFiles: 1 }),
      4000,
    );
    await vi.runAllTimersAsync();
    await Promise.resolve();
    const capped = provideRenameEdits(
      frontend,
      pos(1, "    use_backend ".length),
      "api_v2",
      schema,
      4000,
    );
    expect(editUris(capped as vscode.WorkspaceEdit)).toEqual(["file:///frontends/web.cfg"]);

    resetRenameTestState();
    setMockConfig("haproxy", "workspaceSymbols.enabled", false);
    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    const local = provideRenameEdits(
      frontend,
      pos(1, "    use_backend ".length),
      "api_v2",
      schema,
      4000,
    );
    expect(local).not.toBeNull();
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("falls back to the current file when the document is excluded from workspace symbols", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///frontends/web.cfg", "frontend web\n    use_backend api");
    const frontend = createDocument(
      "frontend web\n    use_backend api",
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(frontend as never);
    setMockConfig("haproxy", "workspaceSymbols.include", ["**/other.cfg"]);
    scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings({ include: ["**/other.cfg"] }),
      4000,
    );
    await vi.runAllTimersAsync();
    await Promise.resolve();
    const local = provideRenameEdits(
      frontend,
      pos(1, "    use_backend ".length),
      "api_v2",
      schema,
      4000,
    );
    expect(editUris(local as vscode.WorkspaceEdit)).toEqual(["file:///frontends/web.cfg"]);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("refuses rename when indexing is active but the document is missing from the graph", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///frontends/web.cfg", "frontend web\n    use_backend api");
    const frontend = createDocument(
      "frontend web\n    use_backend api",
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(frontend as never);
    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();
    const { getActiveWorkspaceIndexes } = await import("../../../src/symbolIndex/workspaceState");
    getActiveWorkspaceIndexes().clear();
    expect(() =>
      provideRenameEdits(frontend, pos(1, "    use_backend ".length), "api_v2", schema, 4000),
    ).toThrow("Workspace symbols are updating");

    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();
    const extra = createDocument(
      "frontend extra\n    use_backend api",
      "file:///frontends/extra.cfg",
    );
    expect(() =>
      provideRenameEdits(extra, pos(1, "    use_backend ".length), "api_v2", schema, 4000),
    ).toThrow("Workspace symbols are updating");
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("refuses rename when the folder graph failed to build", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///frontends/web.cfg", "frontend web\n    use_backend api");
    const frontend = createDocument(
      "frontend web\n    use_backend api",
      "file:///frontends/web.cfg",
    );
    mockTextDocuments.push(frontend as never);
    scheduleWorkspaceSymbolIndexRebuild(
      () => Promise.reject(new Error("schema unavailable")),
      defaultWorkspaceSymbolSettings(),
      4000,
    );
    await vi.runAllTimersAsync();
    await Promise.resolve();
    expect(() =>
      provideRenameEdits(frontend, pos(1, "    use_backend ".length), "api_v2", schema, 4000),
    ).toThrow(/failed to build|updating/);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("does not rename prod and staging backends that share the same name", async () => {
    vi.useFakeTimers();
    resetRenameTestState();
    setMockWorkspaceFile("file:///prod/frontend.cfg", "frontend web\n    use_backend api");
    setMockWorkspaceFile("file:///prod/backend.cfg", "backend api");
    setMockWorkspaceFile("file:///staging/frontend.cfg", "frontend web\n    use_backend api");
    setMockWorkspaceFile("file:///staging/backend.cfg", "backend api");
    const prodFrontend = createDocument(
      "frontend web\n    use_backend api",
      "file:///prod/frontend.cfg",
    );
    mockTextDocuments.push(prodFrontend as never);

    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();

    expect(() =>
      provideRenameEdits(prodFrontend, pos(1, "    use_backend ".length), "prod_api", schema, 4000),
    ).toThrow(/definitions exist/);

    resetRenameTestState();
    setMockWorkspaceFolders([
      { uri: Uri.parse("file:///prod"), name: "prod" },
      { uri: Uri.parse("file:///staging"), name: "staging" },
    ]);
    setMockWorkspaceFile("file:///prod/frontend.cfg", "frontend web\n    use_backend api");
    setMockWorkspaceFile("file:///prod/backend.cfg", "backend api");
    setMockWorkspaceFile("file:///staging/frontend.cfg", "frontend web\n    use_backend api");
    setMockWorkspaceFile("file:///staging/backend.cfg", "backend api");
    const isolatedProd = createDocument(
      "frontend web\n    use_backend api",
      "file:///prod/frontend.cfg",
    );
    mockTextDocuments.push(isolatedProd as never);
    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();
    const isolated = provideRenameEdits(
      isolatedProd,
      pos(1, "    use_backend ".length),
      "prod_api",
      schema,
      4000,
    );
    expect(
      editUris(isolated as vscode.WorkspaceEdit).every((uri) =>
        uri.replace(/\\/g, "/").includes("/prod/"),
      ),
    ).toBe(true);
    expect(
      editUris(isolated as vscode.WorkspaceEdit).some((uri) =>
        uri.replace(/\\/g, "/").includes("/staging/"),
      ),
    ).toBe(false);
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });

  it("does not offer rename for predefined ACL conditions", () => {
    const document = createDocument("frontend web\n    http-request deny if HTTP");
    const col = "    http-request deny if HTTP".indexOf("HTTP");
    const index = getSymbolIndex(document, schema, 4000);

    expect(index?.references.filter((site) => site.kind === "acl")).toEqual([]);
    expect(prepareRename(document, pos(1, col), schema, 4000)).toBeNull();
  });

  it("renames backend references in nbsrv, track, and stats scope", () => {
    const document = createDocument(
      [
        "backend api",
        "    server s1 127.0.0.1:80",
        "frontend web",
        "    acl slow nbsrv(api) lt 1",
        "    use_backend api",
        "backend other",
        "    server s2 127.0.0.1:81 track api/s1",
        "    stats scope api",
      ].join("\n"),
    );
    const edit = provideRenameEdits(document, pos(0, "backend ".length), "api_v2", schema, 4000);
    const texts =
      (edit as unknown as { edits: Array<{ newText: string }> } | null)?.edits.map(
        (entry) => entry.newText,
      ) ?? [];
    expect(texts.filter((text) => text === "api_v2").length).toBeGreaterThanOrEqual(4);
  });

  it("does not rewrite stats scope when renaming a same-named frontend", () => {
    const document = createDocument(
      [
        "frontend api",
        "    bind :80",
        "backend api",
        "    server s1 127.0.0.1:80",
        "    stats scope api",
      ].join("\n"),
    );
    const edit = provideRenameEdits(document, pos(0, 9), "api_fe", schema, 4000);
    const ranges = editRanges(edit as vscode.WorkspaceEdit);
    expect(ranges.some((entry) => entry.line === 4)).toBe(false);
    expect(ranges.some((entry) => entry.line === 0)).toBe(true);
  });
});
