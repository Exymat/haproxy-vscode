import { provideProxyNameCollisionCodeActions } from "../../../src/diagnostics/proxyNameCollisionCodeAction";
import { PROXY_NAME_COLLISION_CODE } from "../../../src/diagnostics/proxyNameCollisionDiagnostics";
import { makeDiagnostic } from "../../../src/diagnostics/diagnosticUtils";
import {
  findWorkspaceDefinitions,
  getWorkspaceSymbolIndex,
  workspaceUriKey,
} from "../../../src/symbolIndex";
import { createDocument } from "../../helpers/document";
import { mockTextDocuments, setMockWorkspaceFile } from "../../helpers/vscode";
import * as vscode from "vscode";

import {
  buildWorkspace,
  schema,
  setupWorkspaceSymbolIndexTests,
} from "../workspaceSymbolIndex/helpers";

interface RecordedEdit {
  uri: { toString(): string };
  range: vscode.Range;
  newText: string;
}

function collisionDiagnostic(
  document: ReturnType<typeof createDocument>,
  line: number,
  name: string,
): vscode.Diagnostic {
  const text = document.lineAt(line).text;
  const start = text.indexOf(name);
  return makeDiagnostic(
    new vscode.Range(line, start, line, start + name.length),
    `frontend '${name}' has the same name as backend '${name}'`,
    vscode.DiagnosticSeverity.Error,
    PROXY_NAME_COLLISION_CODE,
  );
}

function actionsFor(
  document: ReturnType<typeof createDocument>,
  diagnostics: vscode.Diagnostic[],
  maxSymbolLines = 4000,
) {
  return provideProxyNameCollisionCodeActions(
    document,
    { diagnostics, only: undefined, triggerKind: 1 },
    schema,
    maxSymbolLines,
  );
}

function recordedEdits(action: vscode.CodeAction | undefined): RecordedEdit[] {
  return (action?.edit as unknown as { edits: RecordedEdit[] } | undefined)?.edits ?? [];
}

function applyEdits(content: string, edits: RecordedEdit[]): string {
  const lines = content.split("\n");
  const sorted = [...edits].sort((left, right) => {
    if (left.range.start.line !== right.range.start.line) {
      return right.range.start.line - left.range.start.line;
    }
    return right.range.start.character - left.range.start.character;
  });
  for (const edit of sorted) {
    const line = lines[edit.range.start.line] ?? "";
    lines[edit.range.start.line] =
      line.slice(0, edit.range.start.character) +
      edit.newText +
      line.slice(edit.range.end.character);
  }
  return lines.join("\n");
}

describe("proxy name collision quick fix", () => {
  setupWorkspaceSymbolIndexTests();

  const sharedConfig = [
    "frontend web",
    "    bind :80",
    "    use_backend web",
    "    default_backend web",
    "    stats scope web",
    "    stats scope .",
    "    stats enable",
    "    stats uri web",
    "    acl web path_beg /",
    "    http-request deny if { nbsrv(web) gt 0 }",
    "    http-request deny if { nbsrv( web ) gt 0 }",
    "    http-request deny if { nbsrv(other) gt 0 }",
    "    http-request deny if { fe_conn(web) gt 0 }",
    "    http-request deny if { fe_conn(other) gt 0 }",
    "    http-request deny if { srv_is_up(web) }",
    "    http-request deny if { srv_is_up(web/s1) }",
    "    http-request set-path lower(web)",
    '    log-format "%[nbsrv(web)] %[fe_conn(web)]"',
    "    # use_backend web",
    "    use_backend %[req.hdr(host)]",
    "    stick on src table web",
    "",
    "backend web",
    "    server web 127.0.0.1:80 track web/s1",
    "    server s1 127.0.0.1:81 track other/s1",
    "    stick-table type ip size 1",
  ].join("\n");

  async function openIndexed(content: string, uri = "file:///pair.cfg") {
    const document = createDocument(content, uri);
    setMockWorkspaceFile(uri, content);
    mockTextDocuments.push(document as never);
    await buildWorkspace();
    return document;
  }

  it("renames the pair and every backend or frontend reference", async () => {
    const document = await openIndexed(sharedConfig);
    const actions = actionsFor(document, [collisionDiagnostic(document, 0, "web")]);

    expect(actions).toHaveLength(1);
    expect(actions[0]?.isPreferred).toBe(true);
    expect(actions[0]?.title).toBe(
      "Rename frontend 'web' to 'FE_web' and backend 'web' to 'BE_web'",
    );
    expect(applyEdits(sharedConfig, recordedEdits(actions[0]))).toBe(
      [
        "frontend FE_web",
        "    bind :80",
        "    use_backend BE_web",
        "    default_backend BE_web",
        "    stats scope BE_web",
        "    stats scope .",
        "    stats enable",
        "    stats uri web",
        "    acl web path_beg /",
        "    http-request deny if { nbsrv(BE_web) gt 0 }",
        "    http-request deny if { nbsrv( BE_web ) gt 0 }",
        "    http-request deny if { nbsrv(other) gt 0 }",
        "    http-request deny if { fe_conn(FE_web) gt 0 }",
        "    http-request deny if { fe_conn(other) gt 0 }",
        "    http-request deny if { srv_is_up(web) }",
        "    http-request deny if { srv_is_up(BE_web/s1) }",
        "    http-request set-path lower(web)",
        '    log-format "%[nbsrv(BE_web)] %[fe_conn(FE_web)]"',
        "    # use_backend web",
        "    use_backend %[req.hdr(host)]",
        "    stick on src table BE_web",
        "",
        "backend BE_web",
        "    server web 127.0.0.1:80 track BE_web/s1",
        "    server s1 127.0.0.1:81 track other/s1",
        "    stick-table type ip size 1",
      ].join("\n"),
    );
  });

  it("points table at the frontend when only that section declares a stick-table", async () => {
    const content = [
      "frontend web",
      "    stick-table type ip size 1",
      "    stick on src table web",
      "    http-request set-header X %[src,table_gpc(0,web)]",
      "    http-request set-header X fe_conn(web)",
      "backend web",
      "    server s1 127.0.0.1:80",
    ].join("\n");
    const document = await openIndexed(content);
    const [action] = actionsFor(document, [collisionDiagnostic(document, 0, "web")]);
    const renamed = applyEdits(content, recordedEdits(action));
    expect(renamed).toContain("table FE_web");
    expect(renamed).toContain("table_gpc(0,FE_web)");
    expect(renamed).toContain("set-header X fe_conn(web)");
  });

  it("points table at the backend when both sections declare a stick-table", async () => {
    const content = [
      "frontend web",
      "    stick-table type ip size 1",
      "backend web",
      "    stick-table type ip size 1",
      "    stick on src table web",
    ].join("\n");
    const document = await openIndexed(content);
    const [action] = actionsFor(document, [collisionDiagnostic(document, 0, "web")]);
    expect(applyEdits(content, recordedEdits(action))).toContain("table BE_web");
  });

  it("points table at the backend when neither section declares a stick-table", async () => {
    const content = [
      "frontend web",
      "    stick on src table web",
      "backend web",
      "    server s1 127.0.0.1:80",
    ].join("\n");
    const document = await openIndexed(content);
    const [action] = actionsFor(document, [collisionDiagnostic(document, 0, "web")]);
    expect(applyEdits(content, recordedEdits(action))).toContain("table BE_web");
  });

  it("leaves a peers stick-table name unchanged", async () => {
    const content = [
      "peers web",
      "    peer p1 127.0.0.1:1024",
      "frontend web",
      "    stick on src table web",
      "backend web",
      "    server s1 127.0.0.1:80",
    ].join("\n");
    const document = await openIndexed(content);
    const [action] = actionsFor(document, [collisionDiagnostic(document, 2, "web")]);
    const rewritten = applyEdits(content, recordedEdits(action));
    expect(rewritten).toContain("frontend FE_web");
    expect(rewritten).toContain("backend BE_web");
    expect(rewritten).toContain("table web");
    expect(rewritten).toContain("peers web");
  });

  it("updates references in other indexed files", async () => {
    const frontendText = "frontend web\n    use_backend web\n";
    const backendText = "backend web\n    http-request deny if { nbsrv(web) lt 1 }\n";
    const frontend = createDocument(frontendText, "file:///frontends/web.cfg");
    const backend = createDocument(backendText, "file:///backends/web.cfg");
    setMockWorkspaceFile("file:///frontends/web.cfg", frontendText);
    setMockWorkspaceFile("file:///backends/web.cfg", backendText);
    mockTextDocuments.push(frontend as never, backend as never);
    await buildWorkspace();

    const [action] = actionsFor(frontend, [collisionDiagnostic(frontend, 0, "web")]);
    const edits = recordedEdits(action);
    const frontendEdits = edits.filter(
      (edit) => edit.uri.toString() === "file:///frontends/web.cfg",
    );
    const backendEdits = edits.filter((edit) => edit.uri.toString() === "file:///backends/web.cfg");
    expect(applyEdits(frontendText, frontendEdits)).toBe(
      "frontend FE_web\n    use_backend BE_web\n",
    );
    expect(applyEdits(backendText, backendEdits)).toBe(
      "backend BE_web\n    http-request deny if { nbsrv(BE_web) lt 1 }\n",
    );
  });

  it("ignores diagnostics that are not a renameable collision and deduplicates names", async () => {
    const document = await openIndexed("frontend web\nbackend web");
    const valid = collisionDiagnostic(document, 0, "web");
    const wrongSource = collisionDiagnostic(document, 1, "web");
    wrongSource.source = "other";
    const wrongCode = makeDiagnostic(
      new vscode.Range(0, 9, 0, 12),
      "other",
      vscode.DiagnosticSeverity.Warning,
      "duplicate-section",
    );
    const missingCode = new vscode.Diagnostic(
      new vscode.Range(0, 9, 0, 12),
      "missing",
      vscode.DiagnosticSeverity.Error,
    );
    missingCode.source = "haproxy";
    const multiline = makeDiagnostic(
      new vscode.Range(0, 9, 1, 3),
      "span",
      vscode.DiagnosticSeverity.Error,
      PROXY_NAME_COLLISION_CODE,
    );
    const negativeLine = makeDiagnostic(
      new vscode.Range(-1, 0, -1, 3),
      "negative",
      vscode.DiagnosticSeverity.Error,
      PROXY_NAME_COLLISION_CODE,
    );
    const negativeColumn = makeDiagnostic(
      new vscode.Range(0, -1, 0, 3),
      "negative-column",
      vscode.DiagnosticSeverity.Error,
      PROXY_NAME_COLLISION_CODE,
    );
    const pastEnd = makeDiagnostic(
      new vscode.Range(0, 0, 0, 50),
      "past",
      vscode.DiagnosticSeverity.Error,
      PROXY_NAME_COLLISION_CODE,
    );
    const emptyRange = makeDiagnostic(
      new vscode.Range(0, 9, 0, 9),
      "empty",
      vscode.DiagnosticSeverity.Error,
      PROXY_NAME_COLLISION_CODE,
    );
    const spaced = makeDiagnostic(
      new vscode.Range(0, 8, 0, 12),
      "spaced",
      vscode.DiagnosticSeverity.Error,
      PROXY_NAME_COLLISION_CODE,
    );
    const unsourced = new vscode.Diagnostic(
      new vscode.Range(1, 8, 1, 11),
      "unsourced",
      vscode.DiagnosticSeverity.Error,
    );
    unsourced.code = PROXY_NAME_COLLISION_CODE;

    const actions = actionsFor(document, [
      wrongSource,
      wrongCode,
      missingCode,
      multiline,
      negativeLine,
      negativeColumn,
      pastEnd,
      emptyRange,
      spaced,
      valid,
      unsourced,
      valid,
    ]);
    expect(actions).toHaveLength(1);
    expect(actions[0]?.diagnostics).toHaveLength(3);
  });

  it("withholds the fix when the rename would be ambiguous or collide", async () => {
    const cases = [
      "frontend web\nbackend web\nbackend web",
      "frontend web\nfrontend web\nbackend web",
      "frontend web\nbackend web\nlisten web",
      "frontend web\nbackend web\nfrontend FE_web",
      "frontend web\nbackend web\nbackend BE_web",
    ];
    for (const content of cases) {
      const document = await openIndexed(content, `file:///withhold-${cases.indexOf(content)}.cfg`);
      expect(actionsFor(document, [collisionDiagnostic(document, 0, "web")])).toEqual([]);
    }
  });

  it("renames from the current file when that file is not in the workspace graph", async () => {
    const content = "frontend web\n    use_backend web\nbackend web";
    const document = createDocument(content, "file:///external/web.cfg");
    mockTextDocuments.push(document as never);
    const workspaceIndex = await buildWorkspace(1000, 100000, ["**/does-not-match/**/*.cfg"]);
    expect(workspaceIndex?.documents.has(workspaceUriKey(document.uri))).not.toBe(true);

    const [action] = actionsFor(document, [collisionDiagnostic(document, 0, "web")]);
    expect(applyEdits(content, recordedEdits(action))).toBe(
      "frontend FE_web\n    use_backend BE_web\nbackend BE_web",
    );
  });

  it("renames from the current file when no workspace index exists", () => {
    const content = "frontend web\nbackend web\n    default_backend web";
    const document = createDocument(content, "file:///local.cfg");
    const [action] = actionsFor(document, [collisionDiagnostic(document, 0, "web")]);
    expect(applyEdits(content, recordedEdits(action))).toBe(
      "frontend FE_web\nbackend BE_web\n    default_backend BE_web",
    );
  });

  it("offers nothing when the local symbol index cannot be built", () => {
    const document = createDocument("frontend web\nbackend web", "file:///huge.cfg");
    expect(actionsFor(document, [collisionDiagnostic(document, 0, "web")], 1)).toEqual([]);
  });

  it("offers nothing when every diagnostic is unrelated", async () => {
    const document = await openIndexed("frontend web\nbackend web");
    const diagnostic = makeDiagnostic(
      new vscode.Range(0, 9, 0, 12),
      "other",
      vscode.DiagnosticSeverity.Warning,
      "duplicate-section",
    );
    expect(actionsFor(document, [diagnostic])).toEqual([]);
  });

  it("still renames when a capability-less proxy site shares the definition list", async () => {
    const document = await openIndexed("frontend web\nbackend web");
    const index = getWorkspaceSymbolIndex(document);
    if (!index) {
      throw new Error("expected workspace index");
    }
    const defs = findWorkspaceDefinitions(index, "proxy-section", "web", null);
    const frontend = defs.find((site) => site.proxyCapabilities?.[0] === "frontend");
    const originalKey = frontend?.uriKey ?? "";
    if (frontend) {
      frontend.uriKey = "missing";
    }
    index?.definitions.get("proxy-section:web")?.push({
      ...defs[0],
      proxyCapabilities: undefined,
    });
    const refs = index?.referencesByKey.get("proxy-section:web") ?? [];
    if (frontend) {
      refs.push(
        {
          ...frontend,
          uriKey: originalKey,
          role: "reference",
          proxyCapabilities: undefined,
        },
        {
          ...frontend,
          uriKey: originalKey,
          role: "reference",
          proxyCapabilities: undefined,
          start: 0,
          end: 1,
        },
        {
          ...frontend,
          uriKey: "no-such-file",
          role: "reference",
          proxyCapabilities: undefined,
        },
        {
          ...frontend,
          role: "reference",
          proxyCapabilities: ["backend"],
        },
      );
    }
    index.referencesByKey.set("proxy-section:web", refs);

    const [action] = actionsFor(document, [collisionDiagnostic(document, 0, "web")]);
    expect(action?.title).toContain("FE_web");
  });
});
