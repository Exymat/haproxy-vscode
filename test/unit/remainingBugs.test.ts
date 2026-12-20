import { describe, expect, it } from "vitest";
import * as vscode from "vscode";

import { provideCompletionItems } from "../../src/completion";
import { computeDiagnostics } from "../../src/diagnostics";
import { validateAclConditions } from "../../src/diagnostics/aclCondition";
import { provideMissingAclStubCodeActions } from "../../src/diagnostics/codeActions/aclFixes";
import { provideModeHttpCodeActions } from "../../src/diagnostics/codeActions/modeHttp";
import { provideSpellingCodeActions } from "../../src/diagnostics/codeActions/spelling";
import { provideExperimentalFlagCodeActions } from "../../src/diagnostics/codeActions/versioned/exposeFlags";
import { entryPointWithoutBindDiagnostics } from "../../src/diagnostics/entryPointDiagnostics";
import { unusedExperimentalFlagDiagnostics } from "../../src/diagnostics/experimentalDiagnostics";
import { duplicateServerDiagnostics } from "../../src/diagnostics/versioned/duplicateServers";
import { mailersDiagnostics } from "../../src/diagnostics/versioned/mailers";
import { getSymbolIndex } from "../../src/document/session";
import { provideHover } from "../../src/hover/provideHover";
import { prepareRename, provideRenameEdits } from "../../src/navigation/rename";
import { conditionalBranchInfoForDocument } from "../../src/parser/conditionalDirectives";
import { getDocumentContext } from "../../src/parser/documentContext";
import { findClosingSquareBracket, isInsideQuotedString } from "../../src/parser/expressionParsing";
import { parseDocument as parseDocumentRaw } from "../../src/parser";
import { applyEffectiveParseState } from "../../src/parser/effectiveParseState";
import { findSampleFetchCalls } from "../../src/symbolIndex/collectors/sampleFetch";
import { bindDetectKeywordSet, entryPointSectionSet } from "../../src/schema/symbols";
import { sectionHeaderSet } from "../../src/schema/layout";
import { resolveSymbolAtPosition } from "../../src/symbolIndex/resolve";
import { createOpenDocumentEntry } from "../../src/symbolIndex/workspaceDocuments";
import { resolveExpectedSymbolReferenceAtCompletion } from "../../src/symbolIndex/expectedReference";
import { formatDiagnosticCode } from "../helpers/diagnosticFormat";
import { createDocument } from "../helpers/document";
import { loadSchemaBundle } from "../helpers/schema";

const bundle = loadSchemaBundle("3.4");
const schema = bundle.schema;
const headers = sectionHeaderSet(schema);

function parseDocument(document: ReturnType<typeof createDocument>) {
  return parseDocumentRaw(document, { sectionHeaders: headers });
}

function pos(line: number, character: number): vscode.Position {
  return new vscode.Position(line, character);
}

describe("remaining extension bugs", () => {
  it("completes frontend keywords after an inactive backend header", async () => {
    const content = "frontend web\n.if FALSE\nbackend hidden\n.endif\n    ";
    const document = createDocument(content);
    const ctx = getDocumentContext(document, pos(4, 4), schema);
    const items = await provideCompletionItems(document, pos(4, 4), bundle.languageData, schema);

    expect(ctx?.line.section).toBe("frontend");
    expect(items.some((item) => item.label === "bind")).toBe(true);
    expect(items.some((item) => item.label === "server")).toBe(false);
  });

  it("does not treat defaults from as a profile named from", () => {
    const document = createDocument(
      "defaults from base\n    mode http\ndefaults base\n    mode tcp",
    );
    const index = getSymbolIndex(document, schema, 4000);
    const fromCol = "defaults from base".indexOf("from");

    expect(index?.definitions.has("defaults-profile:from")).toBe(false);
    expect(index?.definitions.has("defaults-profile:base")).toBe(true);
    expect(resolveSymbolAtPosition(document, pos(0, fromCol), schema)).toBeNull();
    expect(
      resolveSymbolAtPosition(document, pos(0, "defaults from base".indexOf("base")), schema),
    ).toEqual({
      kind: "defaults-profile",
      name: "base",
      scopeKey: null,
    });
  });

  it("does not offer rename for predefined ACL conditions", () => {
    const document = createDocument("frontend web\n    http-request deny if HTTP");
    const col = "    http-request deny if HTTP".indexOf("HTTP");
    const index = getSymbolIndex(document, schema, 4000);

    expect(index?.references.filter((site) => site.kind === "acl")).toEqual([]);
    expect(prepareRename(document, pos(1, col), schema, 4000)).toBeNull();
  });

  it("ignores sample expressions in comments and quoted strings", () => {
    const cases = [
      "frontend web\n    bind :80\n    http-request deny if TRUE # { not_a_fetch }",
      'frontend web\n    bind :80\n    http-request set-header X-Debug "value { not_a_fetch }"',
      "frontend web\n    bind :80\n    http-request deny if TRUE # %[not_a_fetch]",
      'frontend web\n    bind :80\n    http-request set-header X "%[not_a_fetch]"',
    ];
    for (const content of cases) {
      const diags = computeDiagnostics(createDocument(content), schema, {
        unusedSymbols: false,
        missingReferences: false,
        maxSymbolLines: 4000,
      }).filter((diag) => formatDiagnosticCode(diag.code).includes("sample"));
      expect(diags).toEqual([]);
    }
  });

  it("honors escaped quotes while scanning sample expressions", () => {
    expect(isInsideQuotedString('foo "a\\"b"', 8)).toBe(true);
    expect(findClosingSquareBracket('%[foo("a\\"]b")]', 1)).toBe('%[foo("a\\"]b")]'.length - 1);
  });

  it("does not count inactive bind lines or inactive frontends", () => {
    const missingBind = createDocument("frontend web\n    .if FALSE\n    bind :80\n    .endif");
    expect(
      entryPointWithoutBindDiagnostics(missingBind, parseDocument(missingBind), {
        entryPointSections: entryPointSectionSet(schema),
        bindDetectKeywords: bindDetectKeywordSet(schema),
        schema,
      }).some((diag) => diag.code === "no-bind-entry-point"),
    ).toBe(true);

    const ghost = createDocument(".if FALSE\nfrontend ghost\n.endif\nfrontend real\n    bind :80");
    expect(
      entryPointWithoutBindDiagnostics(ghost, parseDocument(ghost), {
        entryPointSections: entryPointSectionSet(schema),
        bindDetectKeywords: bindDetectKeywordSet(schema),
        schema,
      }),
    ).toEqual([]);
  });

  it("does not soften unknown fetches because of an inactive lua-load", () => {
    const diags = computeDiagnostics(
      createDocument(
        "global\n    .if FALSE\n    lua-load mailers.lua\n    .endif\nfrontend web\n    bind :80\n    http-request deny if { not_a_fetch }",
      ),
      schema,
      { unusedSymbols: false, missingReferences: false, maxSymbolLines: 4000 },
    ).filter((diag) => diag.code === "sample-unknown-fetch");
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe(vscode.DiagnosticSeverity.Error);
  });

  it("validates uppercase fetch arguments and converter chains in ACL braces", () => {
    const customSchema = structuredClone(schema);
    customSchema.sample_fetches = {
      ...customSchema.sample_fetches,
      needs_arg: {
        name: "needs_arg",
        args: ["string"],
        out_type: "str",
        min_args: 1,
        max_args: 1,
      },
    };
    expect(validateAclConditions("deny if { NEEDS_ARG }", customSchema)[0]?.code).toBe(
      "sample-fetch-args",
    );
    expect(
      validateAclConditions("deny if { url,not_a_converter -i /health }", schema).some(
        (issue) => issue.code === "sample-unknown-converter",
      ),
    ).toBe(true);
  });

  it("reports missing backend references from nbsrv, track, and stats scope", () => {
    const diags = computeDiagnostics(
      createDocument(
        [
          "frontend web",
          "    bind :80",
          "    acl slow nbsrv(missingbe) lt 1",
          "backend api",
          "    server s1 127.0.0.1:80 track missingbe/s1",
          "    stats scope missingbe",
        ].join("\n"),
      ),
      schema,
      { unusedSymbols: false, missingReferences: true, maxSymbolLines: 4000 },
    ).filter((diag) => diag.code === "missing-reference");
    expect(diags.map((diag) => diag.message)).toEqual(
      expect.arrayContaining([
        expect.stringContaining("missingbe"),
        expect.stringContaining("missingbe"),
      ]),
    );

    const noSlash = computeDiagnostics(
      createDocument("backend api\n    server s1 127.0.0.1:80 track missingbe"),
      schema,
      { unusedSymbols: false, missingReferences: true, maxSymbolLines: 4000 },
    ).filter((diag) => diag.code === "missing-reference");
    expect(noSlash).toEqual([]);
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

  it("does not flag duplicate servers in mutually exclusive unknown branches", () => {
    const document = createDocument(
      [
        "backend api",
        "    .if defined(FOO)",
        "    server s1 127.0.0.1:80",
        "    .else",
        "    server s1 127.0.0.1:81",
        "    .endif",
      ].join("\n"),
    );
    expect(duplicateServerDiagnostics(document, parseDocument(document), schema)).toEqual([]);
  });

  it("changes the active mode line instead of an inactive one", () => {
    const content = [
      "backend api",
      "    .if FALSE",
      "    mode tcp",
      "    .endif",
      "    mode tcp",
      "    http-request deny",
    ].join("\n");
    const document = createDocument(content);
    const diagnostic = new vscode.Diagnostic(
      new vscode.Range(5, 4, 5, 16),
      "'http-request' is not supported in mode 'tcp' (allowed in: http)",
      vscode.DiagnosticSeverity.Error,
    );
    diagnostic.source = "haproxy";
    diagnostic.code = "wrong-context";
    const [action] = provideModeHttpCodeActions({
      document,
      context: { diagnostics: [diagnostic], only: undefined, triggerKind: 1 },
      schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    const edits = (action?.edit as unknown as { edits: Array<{ range: vscode.Range }> }).edits;
    expect(edits[0]?.range.start.line).toBe(4);
  });

  it("inserts a missing ACL stub after an inactive section header", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    http-request deny if missingacl",
      ".if FALSE",
      "backend hidden",
      ".endif",
      "    timeout client 1s",
    ].join("\n");
    const document = createDocument(content);
    const diagnostic = new vscode.Diagnostic(
      new vscode.Range(2, 25, 2, 35),
      "Acl 'missingacl' is referenced but not defined in this file",
      vscode.DiagnosticSeverity.Warning,
    );
    diagnostic.source = "haproxy";
    diagnostic.code = "missing-reference";
    const [action] = provideMissingAclStubCodeActions({
      document,
      context: { diagnostics: [diagnostic], only: undefined, triggerKind: 1 },
      schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    const insertions = (
      action?.edit as unknown as { insertions: Array<{ position: vscode.Position }> }
    ).insertions;
    expect(insertions[0]?.position.line).toBe(6);
  });

  it("still offers an experimental flag quick fix when the flag is only inactive", () => {
    const content = [
      "global",
      "    .if FALSE",
      "    expose-experimental-directives",
      "    .endif",
      "frontend web",
      "    bind :80",
      "    http-request normalize-uri",
    ].join("\n");
    const document = createDocument(content);
    const diagnostic = new vscode.Diagnostic(
      new vscode.Range(6, 17, 6, 30),
      "'normalize-uri' is experimental",
      vscode.DiagnosticSeverity.Error,
    );
    diagnostic.source = "haproxy";
    diagnostic.code = "experimental-keyword";
    expect(
      provideExperimentalFlagCodeActions({
        document,
        context: { diagnostics: [diagnostic], only: undefined, triggerKind: 1 },
        schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }),
    ).toHaveLength(1);
  });

  it("does not treat inactive experimental use as making the flag used", () => {
    const parsed = parseDocument(
      createDocument(
        "global\n    expose-experimental-directives\nfrontend web\n    .if FALSE\n    http-request normalize-uri\n    .endif\n    bind :80",
      ),
    );
    expect(unusedExperimentalFlagDiagnostics(parsed, schema, bundle.languageData)).toHaveLength(1);

    const inactiveFlag = computeDiagnostics(
      createDocument(
        "global\n    .if FALSE\n    expose-experimental-directives\n    .endif\nfrontend web\n    bind :80\n    http-request normalize-uri",
      ),
      schema,
      { unusedSymbols: false, missingReferences: false, maxSymbolLines: 4000 },
    ).filter((diag) => formatDiagnosticCode(diag.code) === "experimental-keyword");
    expect(inactiveFlag.length).toBeGreaterThan(0);
  });

  it("ignores inactive mailers references and inactive lua-load", () => {
    const inactiveMailers = parseDocument(
      createDocument(
        "frontend web\n    bind :80\n    .if FALSE\n    email-alert mailers m1\n    .endif",
      ),
    );
    expect(mailersDiagnostics(inactiveMailers, schema)).toEqual([]);

    const inactiveLua = parseDocument(
      createDocument(
        "global\n    .if FALSE\n    lua-load mailers.lua\n    .endif\nfrontend web\n    bind :80\n    email-alert mailers m1",
      ),
    );
    expect(mailersDiagnostics(inactiveLua, loadSchemaBundle("3.4").schema).length).toBeGreaterThan(
      0,
    );
  });

  it("indexes an open plaintext HAProxy buffer", () => {
    const document = createDocument("backend api", "file:///listen.cfg");
    Object.defineProperty(document, "languageId", { value: "plaintext" });
    expect(createOpenDocumentEntry(document, schema, 4000).entry?.uriKey).toBe(
      "file:///listen.cfg",
    );
  });

  it("does not complete sample fetches inside fetch arguments", async () => {
    const content = "frontend web\n    http-request set-header X %[req.hdr(ho";
    const document = createDocument(content);
    const items = await provideCompletionItems(
      document,
      pos(1, "    http-request set-header X %[req.hdr(ho".length),
      bundle.languageData,
      schema,
    );
    expect(items.some((item) => item.label === "hostname")).toBe(false);
  });

  it("indexes sample-fetch references inside expressions, braces, and log-format strings", () => {
    const document = createDocument(
      [
        "backend api",
        "    server s1 127.0.0.1:80",
        "frontend web",
        "    bind :80",
        '    log-format "%[nbsrv(api)]"',
        "    http-request set-header X-N %[nbsrv(api)]",
        "    http-request deny if { nbsrv( api ) gt 0 }",
      ].join("\n"),
    );
    const index = getSymbolIndex(document, schema, 4000);
    expect(index?.referencesByKey.get("proxy-section:api")?.length).toBeGreaterThanOrEqual(3);
    const unused = computeDiagnostics(document, schema, {
      unusedSymbols: true,
      missingReferences: true,
      maxSymbolLines: 4000,
    }).filter((diag) => formatDiagnosticCode(diag.code) === "unused-section");
    expect(unused).toEqual([]);
  });

  it("does not offer HTTP actions inside fetch arguments or quoted sample expressions", async () => {
    const actionLine = "frontend web\n    http-request set-header X %[req.hdr(";
    const actionItems = await provideCompletionItems(
      createDocument(actionLine),
      pos(1, "    http-request set-header X %[req.hdr(".length),
      bundle.languageData,
      schema,
    );
    expect(actionItems.some((item) => item.label === "deny")).toBe(false);

    const quoted = 'frontend web\n    http-request set-header X-Debug "%[ho';
    const quotedItems = await provideCompletionItems(
      createDocument(quoted),
      pos(1, '    http-request set-header X-Debug "%[ho'.length),
      bundle.languageData,
      schema,
    );
    expect(quotedItems.some((item) => item.label === "hostname")).toBe(false);
  });

  it("completes frontend ACLs after an inactive backend header", async () => {
    const content = [
      "frontend web",
      "    acl is_admin hdr(host) -i admin.example",
      ".if FALSE",
      "backend hidden",
      ".endif",
      "    http-request deny if is_",
    ].join("\n");
    const items = await provideCompletionItems(
      createDocument(content),
      pos(5, "    http-request deny if is_".length),
      bundle.languageData,
      schema,
    );
    expect(items.some((item) => item.label === "is_admin")).toBe(true);
  });

  it("offers a frontend spelling fix after an inactive backend header", () => {
    const content = [
      "frontend web",
      "    bind :80",
      ".if FALSE",
      "backend hidden",
      ".endif",
      "    bindx :81",
    ].join("\n");
    const document = createDocument(content);
    const diagnostic = new vscode.Diagnostic(
      new vscode.Range(5, 4, 5, 9),
      "Unknown keyword 'bindx' in section 'frontend'",
      vscode.DiagnosticSeverity.Error,
    );
    diagnostic.source = "haproxy";
    diagnostic.code = "unknown-keyword";
    const actions = provideSpellingCodeActions({
      document,
      context: { diagnostics: [diagnostic], only: undefined, triggerKind: 1 },
      schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(actions.some((action) => action.title.includes("'bind'"))).toBe(true);
  });

  it("honors expose-deprecated-directives after an inactive section header", () => {
    const schema32 = loadSchemaBundle("3.2").schema;
    const document = createDocument(
      [
        "global",
        ".if FALSE",
        "frontend hidden",
        ".endif",
        "    expose-deprecated-directives",
        "program p1",
        "    command true",
      ].join("\n"),
    );
    const diags = computeDiagnostics(document, schema32, {
      unusedSymbols: false,
      missingReferences: false,
      maxSymbolLines: 4000,
    }).filter((diag) => formatDiagnosticCode(diag.code) === "deprecated-program-section");
    expect(diags).toEqual([]);
  });

  it("keeps anonymous defaults warnings after an inactive named defaults header", () => {
    const document = createDocument(
      "defaults\n.if FALSE\ndefaults named\n.endif\n    http-request deny",
    );
    const diags = computeDiagnostics(document, schema, {
      unusedSymbols: false,
      missingReferences: false,
      maxSymbolLines: 4000,
    }).filter((diag) => formatDiagnosticCode(diag.code) === "named-defaults-required");
    expect(diags.length).toBeGreaterThan(0);
  });

  it("does not treat stats scope . as a missing proxy", () => {
    const diags = computeDiagnostics(
      createDocument("frontend web\n    bind :80\n    stats scope ."),
      schema,
      { unusedSymbols: false, missingReferences: true, maxSymbolLines: 4000 },
    ).filter((diag) => formatDiagnosticCode(diag.code) === "missing-reference");
    expect(diags).toEqual([]);
  });

  it("completes proxy names and . after stats scope", async () => {
    const content = "backend api\nfrontend web\n    stats scope ";
    const items = await provideCompletionItems(
      createDocument(content),
      pos(2, "    stats scope ".length),
      bundle.languageData,
      schema,
    );
    expect(items.some((item) => item.label === "api")).toBe(true);
    expect(items.some((item) => item.label === ".")).toBe(true);

    const named = await provideCompletionItems(
      createDocument("backend api\nfrontend web\n    stats scope api"),
      pos(2, "    stats scope api".length),
      bundle.languageData,
      schema,
    );
    expect(named.some((item) => item.label === "api")).toBe(true);

    const afterScope = await provideCompletionItems(
      createDocument("backend api\nfrontend web\n    stats scope "),
      pos(2, "    stats scope ".length),
      bundle.languageData,
      schema,
    );
    expect(afterScope.some((item) => item.label === "api")).toBe(true);
    expect(
      resolveExpectedSymbolReferenceAtCompletion(
        createDocument("frontend web\n    stats scope"),
        pos(1, "    stats scope".length),
        schema,
      )?.kind,
    ).toBe("proxy-section");
  });

  it("indexes an open properties HAProxy buffer", () => {
    const document = createDocument("backend api", "file:///listen.cfg");
    Object.defineProperty(document, "languageId", { value: "properties" });
    expect(createOpenDocumentEntry(document, schema, 4000).entry?.uriKey).toBe(
      "file:///listen.cfg",
    );
  });

  it("evaluates streq predicates whose quoted arguments contain commas", () => {
    const parsed = parseDocument(createDocument('.if streq("a,b", "a,b")\nfrontend web\n.endif'));
    expect(conditionalBranchInfoForDocument(parsed)[1]?.branchState).toBe("active");
    const singleQuoted = parseDocument(
      createDocument(".if streq('a,b', 'a,b')\nfrontend web\n.endif"),
    );
    expect(conditionalBranchInfoForDocument(singleQuoted)[1]?.branchState).toBe("active");
    const escaped = parseDocument(
      createDocument('.if streq("a\\"b", "a\\"b")\nfrontend web\n.endif'),
    );
    expect(conditionalBranchInfoForDocument(escaped)[1]?.branchState).toBe("active");
    const incomplete = parseDocument(createDocument(".if streq(onlyone)\nfrontend web\n.endif"));
    expect(conditionalBranchInfoForDocument(incomplete)[1]?.branchState).toBe("unknown");
  });

  it("scans sample fetches around comments, quotes, and unclosed calls", () => {
    expect(findSampleFetchCalls("acl x nbsrv(api) # nbsrv(other)")).toEqual([
      expect.objectContaining({ fetch: "nbsrv", args: "api", closed: true }),
    ]);
    expect(findSampleFetchCalls('http-request set-header X "nbsrv(api)"')).toEqual([]);
    expect(findSampleFetchCalls('log-format "%[nbsrv(api)]"')[0]?.args).toBe("api");
    expect(findSampleFetchCalls('log-format "%[nbsrv(\\"api\\")]"')[0]?.fetch).toBe("nbsrv");
    expect(findSampleFetchCalls("%[nbsrv(api")).toEqual([
      expect.objectContaining({ fetch: "nbsrv", closed: false }),
    ]);
    const sparse = parseDocument(createDocument("frontend web"));
    sparse[1] = undefined as never;
    expect(applyEffectiveParseState(sparse)[0]?.section).toBe("frontend");
  });

  it("completes backends after track", async () => {
    const content =
      "backend api\n    server s1 127.0.0.1:80\nbackend other\n    server s2 127.0.0.1:81 track ";
    const items = await provideCompletionItems(
      createDocument(content),
      pos(3, "    server s2 127.0.0.1:81 track ".length),
      bundle.languageData,
      schema,
    );
    expect(items.some((item) => item.label === "api")).toBe(true);
    expect(
      resolveExpectedSymbolReferenceAtCompletion(
        createDocument("backend other\n    server s2 127.0.0.1:81 track"),
        pos(1, "    server s2 127.0.0.1:81 track".length),
        schema,
      )?.kind,
    ).toBe("proxy-section");
  });

  it("does not hover an unrelated host option inside a fetch argument", () => {
    const content = "frontend web\n    http-request set-header X %[req.hdr(Host)]";
    const hover = provideHover(
      createDocument(content),
      pos(1, "    http-request set-header X %[req.hdr(Host)]".indexOf("Host") + 1),
      bundle.languageData,
      schema,
    );
    expect(JSON.stringify(hover?.contents ?? "")).not.toContain("**host**");
  });

  it("does not flag duplicate servers across elif arms", () => {
    const document = createDocument(
      [
        "backend api",
        "    .if defined(FOO)",
        "    server s1 127.0.0.1:80",
        "    .elif defined(BAR)",
        "    server s1 127.0.0.1:81",
        "    .endif",
      ].join("\n"),
    );
    expect(duplicateServerDiagnostics(document, parseDocument(document), schema)).toEqual([]);
  });
});
