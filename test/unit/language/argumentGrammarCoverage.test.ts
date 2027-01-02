import { describe, expect, it } from "vitest";

import { computeDiagnostics } from "../../../src/diagnostics";
import { expressionDiagnostics } from "../../../src/diagnostics/expressionDiagnostics";
import { logFormatDiagnostics } from "../../../src/diagnostics/logFormatDiagnostics";
import { sampleAvailabilityDiagnostics } from "../../../src/diagnostics/sampleAvailability";
import { provideHover } from "../../../src/hover";
import { provideSignatureHelp } from "../../../src/signatureHelp";
import {
  argumentGrammarParseInvocations,
  grammarOperandSpans,
  parseArgumentGrammar,
  resetArgumentGrammarParseInvocations,
} from "../../../src/language/argumentGrammar";
import { parseDocument } from "../../helpers/parse";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
import { schemaWithGrammars } from "../../helpers/argumentGrammars";

const bundle = loadSchemaBundle("3.4");
const schema = schemaWithGrammars();

function parseKeyword(text: string, keyword: string, profile = schema, cursorCharacter?: number) {
  const content = `backend b\n    ${text}`;
  const line = parseDocument(createDocument(content), "3.4")[1];
  const cursor =
    cursorCharacter === undefined
      ? undefined
      : {
          tokenIndex: line.tokens.findIndex(
            (token) => cursorCharacter >= token.start && cursorCharacter <= token.end,
          ),
          character: cursorCharacter,
          prefix: "",
        };
  if (cursor && cursor.tokenIndex < 0) cursor.tokenIndex = line.tokens.length;
  return { line, parsed: parseArgumentGrammar(line, profile, keyword, 1, cursor) };
}

describe("argument grammar coverage edges", () => {
  it("extends group spans across later operands and reuses a cached parse", () => {
    const { line, parsed } = parseKeyword("http-check send hdr Host api", "http-check send");
    expect(parsed?.groups?.find((group) => group.literal === "hdr")).toMatchObject({
      startToken: 2,
      endToken: 5,
    });
    resetArgumentGrammarParseInvocations();
    const reused = parseArgumentGrammar(
      line,
      schema,
      "http-check send",
      1,
      undefined,
      undefined,
      parsed,
    );
    expect(reused).toBe(parsed);
    expect(argumentGrammarParseInvocations()).toBe(0);
    if (!parsed) throw new Error("missing send parse");
    const spans = grammarOperandSpans(line, parsed);
    expect(spans.map((span) => span.text)).toEqual(["Host", "api"]);
    const missing = { ...line, tokens: line.tokens.slice(0, 3) };
    expect(grammarOperandSpans(missing, parsed)[1]).toMatchObject({ start: 0, end: 0 });
  });

  it("projects an explicit cursor prefix and a boundary caret", () => {
    const content = "backend b\n    http-check send meth GET";
    const line = parseDocument(createDocument(content), "3.4")[1];
    const inside = parseArgumentGrammar(line, schema, "http-check send", 1, {
      tokenIndex: 2,
      character: line.tokens[2].start + 1,
      prefix: "me",
    });
    expect(inside?.expected.map((item) => item.text)).toContain("meth");
    const boundary = parseArgumentGrammar(line, schema, "http-check send", 1, {
      tokenIndex: 3,
      character: line.tokens[3].end + 1,
      prefix: "",
    });
    expect(boundary?.expected.some((item) => item.role === "http-method")).toBe(true);
    const inverted = parseDocument(
      createDocument("backend b\n    http-check expect !st"),
      "3.4",
    )[1];
    expect(
      parseArgumentGrammar(inverted, schema, "http-check expect", 1, {
        tokenIndex: 2,
        character: inverted.tokens[2].end,
        prefix: "!st",
      })?.expected.some((item) => item.text === "status"),
    ).toBe(true);
    const method = parseDocument(createDocument("backend b\n    http-check send meth G"), "3.4")[1];
    expect(
      parseArgumentGrammar(method, schema, "http-check send", 1, {
        tokenIndex: 3,
        character: method.tokens[3].end,
        prefix: "G",
      })?.expected.some((item) => item.kind === "value"),
    ).toBe(true);
  });

  it("selects inverted matcher branches and keeps the farthest partial choice", () => {
    const inverted = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "!" },
              { type: "literal", text: "quiet" },
            ],
          },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "status" },
              { type: "value", name: "pattern", value_kind: "generic" },
            ],
          },
          { type: "literal", text: "string" },
        ],
      },
    });
    const invertedLine = parseDocument(createDocument("backend b\n    demo !status 200"), "3.4")[1];
    expect(parseArgumentGrammar(invertedLine, inverted, "demo", 0)?.state).toBe("invalid");
    const bangLine = parseDocument(createDocument("backend b\n    demo ! quiet"), "3.4")[1];
    expect(parseArgumentGrammar(bangLine, inverted, "demo", 0)?.state).toBe("complete");

    const partial = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "aa" },
              { type: "literal", text: "bb" },
            ],
          },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "aa" },
              { type: "literal", text: "cc" },
              { type: "literal", text: "dd" },
            ],
          },
          {
            type: "sequence",
            items: [
              { type: "value", name: "left", value_kind: "integer" },
              { type: "literal", text: "zz" },
            ],
          },
        ],
      },
    });
    const farther = parseDocument(createDocument("backend b\n    demo aa xx"), "3.4")[1];
    expect(parseArgumentGrammar(farther, partial, "demo", 0)?.state).toBe("invalid");
    const nearer = parseDocument(createDocument("backend b\n    demo aa bb extra"), "3.4")[1];
    expect(parseArgumentGrammar(nearer, partial, "demo", 0)?.errors.length).toBeGreaterThan(0);
    const started = parseDocument(createDocument("backend b\n    demo 1 nope"), "3.4")[1];
    expect(parseArgumentGrammar(started, partial, "demo", 0)?.state).toBe("invalid");
  });

  it("accepts the min-recv upper bound and reports two recorded matchers", () => {
    expect(
      parseKeyword("http-check expect min-recv 2147483647 status 200", "http-check expect").parsed
        ?.state,
    ).toBe("complete");
    expect(
      parseKeyword("http-check expect min-recv 2147483646 status 200", "http-check expect").parsed
        ?.state,
    ).toBe("complete");
    const two = schemaWithGrammars({
      "http-check expect": {
        type: "unordered",
        items: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "status" },
              { type: "value", name: "pattern", value_kind: "generic" },
            ],
          },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "string" },
              { type: "value", name: "pattern", value_kind: "generic" },
            ],
          },
        ],
      },
    });
    const line = parseDocument(
      createDocument("backend b\n    http-check expect status 200 string x"),
      "3.4",
    )[1];
    expect(parseArgumentGrammar(line, two, "http-check expect", 1)?.errors[0]?.code).toBe(
      "extra-argument",
    );
    const leftover = parseDocument(
      createDocument("backend b\n    http-check expect status 200 string x banana"),
      "3.4",
    )[1];
    expect(parseArgumentGrammar(leftover, two, "http-check expect", 1)?.errors[0]?.code).toBe(
      "extra-argument",
    );
    expect(
      parseKeyword("http-check expect min-recv -1 status 200", "http-check expect").parsed?.state,
    ).toBe("complete");
    expect(
      parseKeyword("http-check expect min-recv -0 status 200", "http-check expect").parsed?.state,
    ).toBe("complete");
    expect(
      parseKeyword("http-check expect min-recv 9 status 200", "http-check expect").parsed?.state,
    ).toBe("complete");
    expect(
      parseKeyword("http-check expect min-recv 10000000000 status 200", "http-check expect").parsed
        ?.errors[0]?.code,
    ).toBe("invalid-value");
    expect(parseKeyword("http-check expect !", "http-check expect").parsed?.errors[0]?.code).toBe(
      "missing-argument",
    );
  });

  it("covers started partials, repeat limits and remaining numeric edges", () => {
    const started = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          { type: "literal", text: "aa" },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "aa" },
              { type: "literal", text: "cc" },
            ],
          },
        ],
      },
    });
    const startedLine = parseDocument(createDocument("backend b\n    demo aa bb"), "3.4")[1];
    expect(parseArgumentGrammar(startedLine, started, "demo", 0)?.state).toBe("invalid");
    const unstartedFirst = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "aa" },
              { type: "literal", text: "cc" },
            ],
          },
          { type: "literal", text: "aa" },
        ],
      },
    });
    expect(parseArgumentGrammar(startedLine, unstartedFirst, "demo", 0)?.state).toBe("invalid");

    const limited = schemaWithGrammars({
      demo: {
        type: "unordered",
        items: [
          {
            type: "repeat",
            min: 1,
            max: 2,
            item: { type: "literal", text: "x" },
          },
        ],
      },
    });
    const twice = parseDocument(createDocument("backend b\n    demo x x"), "3.4")[1];
    expect(parseArgumentGrammar(twice, limited, "demo", 0)?.state).toBe("complete");
    const thrice = parseDocument(createDocument("backend b\n    demo x x x"), "3.4")[1];
    expect(parseArgumentGrammar(thrice, limited, "demo", 0)?.state).toBe("invalid");
    expect(parseArgumentGrammar(twice, limited, "demo", 0)?.expected).toEqual([]);
    const missing = parseDocument(createDocument("backend b\n    demo"), "3.4")[1];
    expect(parseArgumentGrammar(missing, limited, "demo", 0)?.state).toBe("incomplete");
    const bad = parseDocument(createDocument("backend b\n    demo y"), "3.4")[1];
    expect(parseArgumentGrammar(bad, limited, "demo", 0)?.state).toBe("invalid");

    const mixed = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "aa" },
              { type: "value", name: "n", value_kind: "integer" },
            ],
          },
          { type: "literal", text: "zz" },
        ],
      },
    });
    const mixedLine = parseDocument(createDocument("backend b\n    demo aa nope"), "3.4")[1];
    expect(parseArgumentGrammar(mixedLine, mixed, "demo", 0)?.errors.length).toBeGreaterThan(0);
    expect(
      parseKeyword("http-check send hdr", "http-check send").parsed?.errors[0]?.message,
    ).toContain("header name");
    expect(
      parseKeyword("http-check expect hdr name-lf Foo -m reg", "http-check expect").parsed?.errors
        .length,
    ).toBeGreaterThan(0);
    expect(
      parseKeyword("http-check expect hdr name -m reg Foo", "http-check expect").parsed?.state,
    ).toBe("complete");

    const optionalFirst = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "optional", item: { type: "literal", text: "quiet" } },
              { type: "literal", text: "go" },
            ],
          },
          { type: "literal", text: "stop" },
        ],
      },
    });
    const optionalLine = parseDocument(createDocument("backend b\n    demo go"), "3.4")[1];
    expect(parseArgumentGrammar(optionalLine, optionalFirst, "demo", 0)?.state).toBe("complete");

    const bothClean = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          { type: "literal", text: "x" },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "x" },
              { type: "optional", item: { type: "literal", text: "y" } },
            ],
          },
        ],
      },
    });
    const bothLine = parseDocument(createDocument("backend b\n    demo x"), "3.4")[1];
    expect(parseArgumentGrammar(bothLine, bothClean, "demo", 0)?.state).toBe("complete");

    const needed = schemaWithGrammars({
      needed: { type: "repeat", min: 2, item: { type: "literal", text: "x" } },
    });
    const neededLine = parseDocument(createDocument("backend b\n    needed y"), "3.4")[1];
    expect(parseArgumentGrammar(neededLine, needed, "needed", 0)?.state).toBe("invalid");

    const emptyFail = schemaWithGrammars({
      demo: { type: "repeat", min: 1, item: { type: "literal" } as never },
    });
    const emptyFailLine = parseDocument(createDocument("backend b\n    demo z"), "3.4")[1];
    expect(parseArgumentGrammar(emptyFailLine, emptyFail, "demo", 0)?.state).toBe("invalid");

    const emptySeq = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          { type: "sequence", items: [] },
          { type: "literal", text: "x" },
        ],
      },
    });
    const emptySeqLine = parseDocument(createDocument("backend b\n    demo x"), "3.4")[1];
    expect(parseArgumentGrammar(emptySeqLine, emptySeq, "demo", 0)?.state).toBe("complete");

    const expectIntro = schemaWithGrammars({
      demo: {
        type: "sequence",
        items: [
          { type: "literal", text: "expect" },
          { type: "literal", text: "matcher" },
        ],
      },
    });
    const expectIntroLine = parseDocument(createDocument("backend b\n    demo expect"), "3.4")[1];
    expect(
      parseArgumentGrammar(expectIntroLine, expectIntro, "demo", 0)?.errors[0]?.message,
    ).toContain("requires a matcher");

    const startedMix = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "aa" },
              { type: "literal", text: "bb" },
            ],
          },
          { type: "literal", text: "zz" },
        ],
      },
    });
    const startedMixLine = parseDocument(createDocument("backend b\n    demo aa"), "3.4")[1];
    expect(parseArgumentGrammar(startedMixLine, startedMix, "demo", 0)?.state).toBe("incomplete");
    const startedMixFail = parseDocument(createDocument("backend b\n    demo aa xx"), "3.4")[1];
    expect(parseArgumentGrammar(startedMixFail, startedMix, "demo", 0)?.state).toBe("invalid");
  });

  it("ranks overlapping choice partials by progress, start and errors", () => {
    const fartherFirst = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "aa" },
              { type: "literal", text: "bb" },
              { type: "literal", text: "cc" },
            ],
          },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "aa" },
              { type: "literal", text: "dd" },
            ],
          },
        ],
      },
    });
    const fartherSecond = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "aa" },
              { type: "literal", text: "dd" },
            ],
          },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "aa" },
              { type: "literal", text: "bb" },
              { type: "literal", text: "cc" },
            ],
          },
        ],
      },
    });
    const progress = parseDocument(createDocument("backend b\n    demo aa bb xx"), "3.4")[1];
    expect(parseArgumentGrammar(progress, fartherFirst, "demo", 0)?.state).toBe("invalid");
    expect(parseArgumentGrammar(progress, fartherSecond, "demo", 0)?.state).toBe("invalid");

    const errorsFirst = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "x" },
              { type: "value", name: "n", value_kind: "integer" },
              { type: "literal", text: "z" },
            ],
          },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "x" },
              { type: "value", name: "n", value_kind: "generic" },
              { type: "literal", text: "z" },
            ],
          },
        ],
      },
    });
    const errorsSecond = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "x" },
              { type: "value", name: "n", value_kind: "generic" },
              { type: "literal", text: "z" },
            ],
          },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "x" },
              { type: "value", name: "n", value_kind: "integer" },
              { type: "literal", text: "z" },
            ],
          },
        ],
      },
    });
    const typed = parseDocument(createDocument("backend b\n    demo x nope q"), "3.4")[1];
    expect(parseArgumentGrammar(typed, errorsFirst, "demo", 0)?.state).toBe("invalid");
    expect(parseArgumentGrammar(typed, errorsSecond, "demo", 0)?.state).toBe("invalid");

    const started = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          { type: "literal", text: "only" },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "go" },
              { type: "literal", text: "now" },
            ],
          },
        ],
      },
    });
    const startedLine = parseDocument(createDocument("backend b\n    demo go"), "3.4")[1];
    expect(parseArgumentGrammar(startedLine, started, "demo", 0)?.state).toBe("incomplete");

    const overlap = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "x" },
              { type: "value", name: "n", value_kind: "integer" },
            ],
          },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "x" },
              { type: "value", name: "n", value_kind: "generic" },
            ],
          },
        ],
      },
    });
    const clean = parseDocument(createDocument("backend b\n    demo x 1"), "3.4")[1];
    expect(parseArgumentGrammar(clean, overlap, "demo", 0)?.state).toBe("complete");
    const dirty = parseDocument(createDocument("backend b\n    demo x nope"), "3.4")[1];
    expect(parseArgumentGrammar(dirty, overlap, "demo", 0)?.state).toBe("complete");
  });

  it("routes sample-expression availability through a covered grammar", () => {
    const profile = structuredClone(bundle.schema);
    profile.validation_rules.argument_grammars = {
      ...profile.validation_rules.argument_grammars,
      "http-request deny": { type: "value", name: "expr", value_kind: "sample-expression" },
      "http-request allow": { type: "value", name: "flag", value_kind: "generic" },
    };
    const warnings = (lines: string[], analysis = true) => {
      const doc = createDocument(lines.join("\n"));
      const parsed = parseDocument(doc, "3.4");
      return sampleAvailabilityDiagnostics(
        parsed,
        lines,
        profile,
        analysis ? ({ getLineAnalysis: () => ({}) } as never) : undefined,
      )
        .filter((item) => item.code === "sample-fetch-context")
        .map((item) => doc.getText(item.range));
    };
    expect(warnings(["backend b", "  http-request deny status"])).toEqual(["status"]);
    expect(warnings(["backend b", '  http-request deny "status"'])).toEqual(["status"]);
    expect(warnings(["backend b", "  http-request deny 'status'"])).toEqual(["status"]);
    expect(warnings(["backend b", "  http-request deny src"])).toEqual([]);
    expect(warnings(["backend b", "  http-request deny 123"])).toEqual([]);
    expect(warnings(["backend b", "  http-request allow status"])).toEqual([]);
    expect(warnings(["backend b", "  http-request deny status"], false)).toEqual(["status"]);

    const wide = structuredClone(profile);
    wide.validation_rules.argument_grammars = {
      "http-request deny": {
        type: "choice",
        branches: Array.from({ length: 65 }, (_, index) => ({
          type: "value" as const,
          name: `v${index}`,
          value_kind: "generic" as const,
        })),
      },
    };
    const wideDoc = createDocument("backend b\n  http-request deny status");
    expect(
      sampleAvailabilityDiagnostics(
        parseDocument(wideDoc, "3.4"),
        ["backend b", "  http-request deny status"],
        wide,
      ),
    ).toEqual([]);
  });

  it("flags an unclosed quoted status-code operand", () => {
    const diagnostics = computeDiagnostics(
      createDocument('backend b\n  option httpchk\n  http-check expect status-code "bogus'),
      bundle.schema,
      { languageData: bundle.languageData, unusedSymbols: false, missingReferences: false },
    );
    expect(diagnostics.length).toBeGreaterThan(0);
    const line = parseDocument(
      createDocument('backend b\n    http-check expect status-code "bogus'),
      "3.4",
    )[1];
    const parsed = parseArgumentGrammar(line, bundle.schema, "http-check expect", 1);
    if (!parsed) throw new Error("missing expect parse");
    const missingTokenLine = { ...line, tokens: line.tokens.slice(0, 2) };
    expect(
      expressionDiagnostics(
        missingTokenLine,
        'http-check expect status-code "bogus',
        bundle.schema,
        [],
        {
          grammar: parsed,
        },
      ),
    ).toEqual([]);
    expect(
      logFormatDiagnostics(
        missingTokenLine,
        "http-check send uri-lf /x",
        bundle.schema,
        undefined,
        {
          ...parsed,
          captures: [
            {
              name: "fmt",
              valueKind: "log-format",
              token: 9,
              startToken: 9,
              endToken: 10,
              group: "uri-lf",
              occurrence: 0,
              text: "/x",
            },
          ],
        },
      ),
    ).toEqual([]);
  });

  it("covers remaining hover and signature roles", () => {
    const hover = (content: string, token: string, maxSymbolLines?: number) => {
      const line = content.split("\n")[1];
      const result = provideHover(
        createDocument(content),
        { line: 1, character: line.indexOf(token) } as never,
        bundle.languageData,
        bundle.schema,
        maxSymbolLines,
      );
      return result?.contents && "value" in result.contents ? result.contents.value : "";
    };
    expect(hover("backend b\n    http-check send body payload", "payload")).toContain(
      "Literal body",
    );
    expect(hover("backend b\n    http-check send meth GET", "GET")).toContain("HTTP method");
    expect(hover("backend b\n    http-check expect hdr name Host", "Host")).toContain(
      "Header name",
    );
    expect(hover("backend b\n    http-check expect custom", "custom")).toContain("custom");
    expect(hover("backend b\n    http-check send hdr Host api", "Host", 1)).toContain(
      "Header name",
    );
    expect(hover("backend b\n    http-check send hdr Host api", "hdr")).toContain("introducer");
    expect(hover("backend b\n    http-check expect hdr name Host value X", "X")).toContain(
      "Header value",
    );
    expect(hover("backend b\n    http-check send ver HTTP/1.1", "HTTP/1.1")).toContain("ver");
    expect(hover("backend b\n    http-check send banana", "banana")).toContain("banana");

    const help = (content: string) =>
      provideSignatureHelp(
        createDocument(content),
        { line: 1, character: content.split("\n")[1].length } as never,
        bundle.schema,
        bundle.languageData,
        4000,
      );
    expect(help("backend b\n    http-check expect fhdr name ")?.signatures[0]?.label).toContain(
      "fhdr",
    );
    expect(
      help("backend b\n    http-check expect fhdr name Host ")?.signatures[0]?.label,
    ).toContain("expect");
    expect(help("backend b\n    http-check expect fhdr ")?.signatures[0]?.label).toContain("fhdr");
    expect(
      help("backend b\n    http-check expect hdr name Host -m ")?.signatures[0]?.label,
    ).toContain("hdr");
    expect(
      help("backend b\n    http-check expect hdr name -m ")?.signatures[0]?.parameters[0]?.label,
    ).toBe("<method>");
    expect(help("backend b\n    http-check expect rstatus ")?.signatures[0]?.label).toContain(
      "rstatus",
    );
    expect(help("backend b\n    http-check send body ")?.signatures[0]?.label).toContain("body");
    expect(help("backend b\n    http-check expect status-code ")?.signatures[0]?.label).toContain(
      "status-code",
    );
    expect(
      help("backend b\n    http-check send ver ")?.signatures[0]?.parameters[0]?.label,
    ).toContain("version");
  });
});
