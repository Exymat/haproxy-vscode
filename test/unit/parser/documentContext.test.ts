import {
  getDocumentContext,
  getSectionKeywords,
  groupItems,
  keywordsForSection,
  sectionKeywordNames,
} from "../../../src/parser/documentContext";
import { getDocumentAnalysis } from "../../../src/parser/documentAnalysis";
import { DiagnosticContext } from "../../../src/diagnostics/diagnosticContext";
import { parseCacheFns } from "../../../src/parser/parseCache";
import { parseDocument } from "../../helpers/parse";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";

const { schema, languageData } = loadSchemaBundle("3.4");

function ctx(content: string, lineNo: number, character: number) {
  const doc = createDocument(content);
  return getDocumentContext(doc, { line: lineNo, character } as never, schema);
}

describe("documentContext", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null when parsed line is missing", () => {
    const doc = createDocument("global");
    vi.spyOn(parseCacheFns, "getParsedDocumentEntry").mockReturnValue({
      version: doc.version,
      lineTexts: [],
      parsed: [],
      reuse: {
        previousVersion: null,
        prefixLines: 0,
        suffixLines: 0,
        oldSuffixStart: 0,
        newSuffixStart: 0,
      },
    });
    expect(getDocumentContext(doc, { line: 0, character: 0 } as never, schema)).toBeNull();
  });

  it("returns null on section name tokens and conditional directives", () => {
    expect(ctx("global", 0, 0)?.kind).toBe("section");
    expect(ctx("defaults\n    mode http", 0, 0)?.kind).toBe("section");
    expect(ctx("frontend web", 0, "frontend web".indexOf("web"))).toBeNull();
    expect(ctx("global\n    .if { always_true }", 1, 5)).toBeNull();
  });

  it("classifies from-modifier slots on from-capable section headers", () => {
    expect(ctx("defaults ", 0, "defaults ".length)?.kind).toBe("section-header-modifier");
    expect(ctx("defaults fr", 0, "defaults fr".length)?.kind).toBe("section-header-modifier");
    expect(ctx("defaults myname ", 0, "defaults myname ".length)?.kind).toBe(
      "section-header-modifier",
    );
    expect(ctx("frontend web ", 0, "frontend web ".length)?.kind).toBe("section-header-modifier");
    expect(ctx("backend api ", 0, "backend api ".length)?.kind).toBe("section-header-modifier");
    expect(ctx("listen app ", 0, "listen app ".length)?.kind).toBe("section-header-modifier");
  });

  it("does not classify from-modifier slots on sections that cannot inherit", () => {
    expect(ctx("cache foo ", 0, "cache foo ".length)).toBeNull();
    expect(ctx("peers p1 ", 0, "peers p1 ".length)).toBeNull();
    expect(ctx("defaults myname", 0, "defaults myname".indexOf("myname"))).toBeNull();
    expect(ctx("frontend ", 0, "frontend ".length)).toBeNull();
  });

  it("allows completion on inherited defaults profile references", () => {
    const hit = ctx("defaults base\nfrontend web from ", 1, "frontend web from ".length);
    expect(hit?.kind).toBe("directive-argument");
  });

  it("returns null for section-header tokens before the profile reference", () => {
    const content = "frontend web from base";
    const webCol = content.indexOf("web") + 1;
    expect(ctx(content, 0, webCol)).toBeNull();
  });

  it("classifies top-level empty lines as section completion", () => {
    const hit = ctx("global\n    daemon\n\n    mode http", 2, 0);
    expect(hit?.kind).toBe("section");
    expect(hit?.tokenIndex).toBe(0);
    expect(hit?.token).toBeNull();
  });

  it("classifies indented blank lines as directive completion", () => {
    const lineText = "    ";
    const hit = ctx(`global\n    daemon\n${lineText}\n    mode http`, 2, lineText.length);
    expect(hit?.kind).toBe("directive");
  });

  it("classifies partial section header typing as section completion", () => {
    expect(ctx("fron", 0, 4)?.kind).toBe("section");
    expect(ctx("back", 0, 4)?.kind).toBe("section");
  });

  it("classifies expression fetch and converter contexts", () => {
    const fetchLine = "frontend web\n    http-request set-header X %[req.";
    const fetchCol = fetchLine.split("\n")[1].length;
    expect(ctx(fetchLine, 1, fetchCol)?.kind).toBe("expression-fetch");

    const convLine = "frontend web\n    http-request set-header X %[req.hdr(host),lower";
    const convCol = convLine.split("\n")[1].length;
    expect(ctx(convLine, 1, convCol)?.kind).toBe("expression-converter");
    const fetchArguments = "frontend web\n    http-request set-header X %[req.hdr(host,1";
    expect(ctx(fetchArguments, 1, fetchArguments.split("\n")[1].length)?.kind).not.toBe(
      "expression-fetch",
    );
    const closed = "frontend web\n    http-request set-header X %[req.hdr(host)] ";
    expect(ctx(closed, 1, closed.split("\n")[1].length)?.kind).toBe("http-request");
  });

  it("classifies statement rule kinds", () => {
    function colAt(content: string, lineNo: number, token: string) {
      const lineText = content.split("\n")[lineNo];
      return lineText.indexOf(token) + 1;
    }

    const cases: Array<{ content: string; line: number; token: string; kind: string }> = [
      { content: "defaults\n    no option httplog", line: 1, token: "httplog", kind: "option" },
      {
        content: "frontend web\n    http-request deny",
        line: 1,
        token: "deny",
        kind: "http-request",
      },
      {
        content: "frontend web\n    http-response set-header X v",
        line: 1,
        token: "set-header",
        kind: "http-response",
      },
      {
        content: "frontend web\n    http-after-response set-header X v",
        line: 1,
        token: "set-header",
        kind: "http-after-response",
      },
      {
        content: "frontend web\n    tcp-request connection accept",
        line: 1,
        token: "accept",
        kind: "tcp-request",
      },
      {
        content: "frontend web\n    tcp-response content reject",
        line: 1,
        token: "reject",
        kind: "tcp-response",
      },
      { content: "frontend web\n    acl test path", line: 1, token: "path", kind: "acl-criterion" },
      {
        content: "backend api\n    filter compression",
        line: 1,
        token: "compression",
        kind: "filter",
      },
      { content: "defaults\n    mode http", line: 1, token: "http", kind: "directive-argument" },
    ];
    for (const { content, line, token, kind } of cases) {
      expect(ctx(content, line, colAt(content, line, token))?.kind).toBe(kind);
    }
  });

  it("classifies directive and directive-argument by token index", () => {
    expect(ctx("defaults\n    mode", 1, 7)?.kind).toBe("directive");
    expect(ctx("defaults\n    mode ", 1, "    mode ".length)?.kind).toBe("directive-argument");
  });

  it("resolves token index in trailing whitespace after a token", () => {
    const lineText = "    mode  ";
    const content = `defaults\n${lineText}`;
    const hit = ctx(content, 1, lineText.length - 1);
    expect(hit?.tokenIndex).toBe(1);
    expect(hit?.token).toBeNull();
  });

  it("resolves token index in gaps between tokens", () => {
    const lineText = "    mode    http";
    const gapCol = lineText.indexOf("http") - 1;
    const hit = ctx(`defaults\n${lineText}`, 1, gapCol);
    expect(hit?.tokenIndex).toBe(1);
    expect(hit?.token).toBeNull();
  });

  it("resolves token index before first token content", () => {
    const lineText = "    mode http";
    const hit = ctx(`defaults\n${lineText}`, 1, 2);
    expect(hit?.tokenIndex).toBe(0);
    expect(hit?.token).toBeNull();
  });

  it("ignores multi-word statement rule prefixes", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [
      {
        keyword: "special",
        kind: "directive",
        prefix: "no option",
        value_token_index: 2,
      },
    ];
    const doc = createDocument("defaults\n    no option special");
    const hit = getDocumentContext(doc, { line: 1, character: 20 } as never, customSchema);
    expect(hit?.kind).toBe("directive-argument");
  });

  it("classifies rules that use each token-index fallback", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [
      { keyword: "min-rule", kind: "bind", minimum_token_index: 2 },
      { keyword: "value-rule", kind: "directive", value_token_index: 1 },
      { keyword: "action-rule", kind: "http-request", action_token_index: 1 },
      { keyword: "nested-rule", kind: "server", nested_start_index: 1 },
      { keyword: "phase-rule", kind: "tcp-request", phase_token_index: 1 },
      { keyword: "plain-rule", kind: "filter" },
    ];

    expect(
      getDocumentContext(
        createDocument("defaults\n    min-rule x y"),
        { line: 1, character: "    min-rule x y".length } as never,
        customSchema,
      )?.kind,
    ).toBe("bind");
    expect(
      getDocumentContext(
        createDocument("defaults\n    value-rule x"),
        { line: 1, character: "    value-rule x".length } as never,
        customSchema,
      )?.kind,
    ).toBe("directive-argument");
    expect(
      getDocumentContext(
        createDocument("frontend web\n    action-rule deny"),
        { line: 1, character: "    action-rule deny".length } as never,
        customSchema,
      )?.kind,
    ).toBe("http-request");
    expect(
      getDocumentContext(
        createDocument("backend api\n    nested-rule x"),
        { line: 1, character: "    nested-rule x".length } as never,
        customSchema,
      )?.kind,
    ).toBe("server");
    expect(
      getDocumentContext(
        createDocument("frontend web\n    phase-rule content"),
        { line: 1, character: "    phase-rule content".length } as never,
        customSchema,
      )?.kind,
    ).toBe("tcp-request");
    expect(
      getDocumentContext(
        createDocument("backend api\n    plain-rule x"),
        { line: 1, character: "    plain-rule x".length } as never,
        customSchema,
      )?.kind,
    ).toBe("filter");
  });

  it("falls back to directive classification when statement rules are absent", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [];
    const hit = getDocumentContext(
      createDocument("defaults\n    custom"),
      { line: 1, character: "    custom".length } as never,
      customSchema,
    );
    expect(hit?.kind).toBe("directive");
  });

  it("memoizes log-format regions per line", () => {
    const doc = createDocument("defaults\n    log-format %ci");
    const ctx = new DiagnosticContext(doc, schema, { languageData });
    const line = parseDocument(doc)[1];
    const first = ctx.getLogFormatMemo(line);
    const second = ctx.getLogFormatMemo(line);
    expect(second).toBe(first);
    expect(first.regions.length).toBeGreaterThan(0);
  });

  it("shares parsed entries and line analysis through document analysis", () => {
    const doc = createDocument("defaults\n    mode http");
    const analysis = getDocumentAnalysis(doc, schema);
    const hit = getDocumentContext(
      doc,
      { line: 1, character: "    mode http".length } as never,
      schema,
      analysis,
    );
    expect(hit?.line).toBe(analysis.parsed[1]);

    const ctx = new DiagnosticContext(doc, schema, { languageData }, analysis);
    expect(ctx.parsedEntry).toBe(analysis.parsedEntry);
    expect(ctx.getLineMemo(analysis.parsed[1])).toBe(analysis.getLineAnalysis(analysis.parsed[1]));
  });

  it("caches section outline lookups on document analysis", () => {
    const doc = createDocument("global\n    daemon\ndefaults\n    mode http");
    const analysis = getDocumentAnalysis(doc, schema);
    const first = analysis.sectionOutlineByStartLine();
    const second = analysis.sectionOutlineByStartLine();
    expect(second).toBe(first);
    expect(first.size).toBeGreaterThan(0);
  });

  it("returns no context inside comments", () => {
    expect(ctx("defaults\n    # comment", 1, 6)).toBeNull();
  });

  it("keywordsForSection and sectionKeywordNames filter by section", () => {
    const globalKeywords = keywordsForSection(languageData, "global");
    expect(globalKeywords.every((kw) => kw.sections.includes("global"))).toBe(true);
    expect(sectionKeywordNames(languageData, "global")).toEqual(
      globalKeywords.map((kw) => kw.name),
    );
    expect(keywordsForSection(languageData, null)).toEqual([]);
  });

  it("groupItems returns group entries or empty array", () => {
    const options = groupItems(languageData, "options");
    expect(options.length).toBeGreaterThan(0);
    expect(groupItems(languageData, "not_a_group")).toEqual([]);
  });

  it("getSectionKeywords lists section headers", () => {
    const names = getSectionKeywords(schema);
    expect(names).toEqual(expect.arrayContaining(["global", "defaults", "frontend", "backend"]));
  });

  it("keeps the frontend section after an inactive backend header", () => {
    const context = ctx("frontend web\n.if FALSE\nbackend hidden\n.endif\n    ", 4, 4);
    expect(context?.line.section).toBe("frontend");
  });
});
