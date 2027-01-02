import { describe, expect, it } from "vitest";

import {
  compiledArgumentGrammar,
  parseArgumentGrammar,
  statusListProblem,
} from "../../../src/language/argumentGrammar";
import { parseDocument } from "../../helpers/parse";
import { createDocument } from "../../helpers/document";
import { PRODUCTION_GRAMMARS, schemaWithGrammars } from "../../helpers/argumentGrammars";
import type { ArgumentGrammarNode } from "../../../src/schema/types";

const schema = schemaWithGrammars();

function parseLine(text: string, cursorCharacter?: number) {
  const content = `backend b\n    ${text}`;
  const line = parseDocument(createDocument(content), "3.4")[1];
  const keyword = text.startsWith("http-check expect") ? "http-check expect" : "http-check send";
  const directiveEnd = 1;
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
  if (cursor && cursor.tokenIndex < 0) {
    cursor.tokenIndex = line.tokens.length;
  }
  const parsed = parseArgumentGrammar(line, schema, keyword, directiveEnd, cursor);
  if (!parsed) throw new Error(`missing grammar parse for ${keyword}`);
  return parsed;
}

describe("argumentGrammar parser", () => {
  it("counts occurrences across the entire unordered group", () => {
    const profile = schemaWithGrammars({
      demo: {
        type: "unordered",
        items: [
          { type: "repeat", min: 2, max: 2, item: { type: "literal", text: "x" } },
          { type: "literal", text: "y" },
          { type: "optional", item: { type: "literal", text: "z" } },
        ],
      },
    });
    const parse = (words: string) => {
      const line = parseDocument(createDocument("backend b\n    demo " + words), "3.4")[1];
      return parseArgumentGrammar(line, profile, "demo", 0);
    };
    for (const input of ["x x y", "x y x", "y x x", "x z y x"])
      expect(parse(input)?.state).toBe("complete");
    for (const input of ["x x y x", "x x x y", "x y z z x"])
      expect(parse(input)?.state).toBe("invalid");
    expect(parse("x y")?.state).toBe("incomplete");
    expect(parse("x y x")?.expected.map((x) => x.text)).toEqual(["z"]);
  });

  it("accepts empty send and captures free-order options", () => {
    expect(parseLine("http-check send").state).toBe("complete");
    const parsed = parseLine("http-check send hdr X foo meth PATCH uri /");
    expect(parsed.state).toBe("complete");
    expect(parsed.captures.map((capture) => capture.group)).toEqual(["hdr", "hdr", "meth", "uri"]);
    expect(
      parsed.captures.find((capture) => capture.group === "hdr" && capture.name === "fmt")?.text,
    ).toBe("foo");
  });

  it("treats a keyword-looking header value as data", () => {
    const parsed = parseLine("http-check send hdr X meth");
    expect(parsed.state).toBe("complete");
    expect(parsed.captures.find((capture) => capture.name === "fmt")?.text).toBe("meth");
  });

  it("reports a missing header value on the unfinished group", () => {
    const parsed = parseLine("http-check send hdr Host");
    expect(parsed.state).toBe("incomplete");
    expect(parsed.errors[0]?.code).toBe("missing-argument");
    expect(parsed.errors[0]?.token).toBe(3);
  });

  it("flags an unknown send option once", () => {
    const parsed = parseLine("http-check send banana uri /");
    expect(parsed.state).toBe("invalid");
    expect(parsed.errors).toHaveLength(1);
    expect(parsed.errors[0]?.token).toBe(2);
    const extra = schemaWithGrammars({
      go: {
        type: "sequence",
        items: [
          { type: "literal", text: "go" },
          { type: "value", name: "x", value_kind: "generic" },
        ],
      },
    });
    const extraLine = parseDocument(createDocument("backend b\n    go go x go"), "3.4")[1];
    expect(parseArgumentGrammar(extraLine, extra, "go", 0)?.errors[0]?.code).toBe("extra-argument");
    expect(parseLine("http-check expect !status").errors[0]?.code).toBe("missing-argument");
    expect(parseLine("http-check expect hdr name -m reg Host").state).toBe("complete");
    expect(
      parseLine("http-check expect hdr name Host value-lf -m reg x").errors.length,
    ).toBeGreaterThan(0);
  });

  it("reports duplicate Host after a successful parse", () => {
    const parsed = parseLine("http-check send hdr Host a hdr host b");
    expect(parsed.errors.some((error) => error.reason === "duplicate-host")).toBe(true);
  });

  it("keeps repeated non-Host headers legal", () => {
    expect(parseLine("http-check send hdr X 1 hdr X 2").state).toBe("complete");
  });

  it("captures expect inversion, status lists and trailing modifiers", () => {
    const attached = parseLine("http-check expect !status 200-299,404");
    expect(attached.state).toBe("complete");
    expect(attached.captures.find((capture) => capture.role === "status-list")?.text).toBe(
      "200-299,404",
    );
    const separated = parseLine("http-check expect ! rstring ^OK");
    expect(separated.state).toBe("complete");
    const trailing = parseLine('http-check expect rstring ^OK comment "expected result"');
    expect(trailing.state).toBe("complete");
    expect(trailing.captures.some((capture) => capture.group === "comment")).toBe(true);
  });

  it("captures if as an expect string pattern", () => {
    const parsed = parseLine("http-check expect string if");
    expect(parsed.state).toBe("complete");
    expect(parsed.captures.find((capture) => capture.group === "string")?.text).toBe("if");
    expect(parsed.conditionStart).toBeUndefined();
  });

  it("rejects a bad status pattern and a second matcher", () => {
    expect(parseLine("http-check expect status bad").errors[0]?.code).toBe("invalid-value");
    expect(parseLine("http-check expect status 200 string x").state).toBe("invalid");
  });

  it("projects completion from the token before the caret", () => {
    const introducers = parseLine("http-check send ", 20);
    expect(introducers.expected.some((item) => item.text === "meth")).toBe(true);
    const partial = parseLine("http-check send me", 22);
    expect(partial.expected.map((item) => item.text)).toContain("meth");
    const method = parseLine("http-check send meth ", 25);
    expect(method.expected.some((item) => item.role === "http-method")).toBe(true);
    const header = parseLine("http-check send hdr ", 24);
    expect(header.expected.some((item) => item.valueKind === "header-name")).toBe(true);
    const value = parseLine("http-check send hdr Host ", 29);
    expect(value.expected.some((item) => item.valueKind === "log-format")).toBe(true);
  });

  it("covers synthetic choice, optional, repeat, condition and budget cases", () => {
    const synthetic = schemaWithGrammars({
      demo: {
        type: "sequence",
        items: [
          {
            type: "choice",
            branches: [
              { type: "literal", text: "st" },
              { type: "literal", text: "status" },
            ],
          },
          { type: "optional", item: { type: "literal", text: "quiet" } },
          { type: "value", name: "name", value_kind: "generic" },
          {
            type: "repeat",
            min: 1,
            max: 2,
            item: { type: "literal", text: "x" },
          },
          { type: "condition" },
        ],
      },
      action: {
        type: "sequence",
        items: [
          { type: "literal", text: "hdr" },
          { type: "value", name: "name", value_kind: "header-name" },
          { type: "value", name: "fmt", value_kind: "generic" },
          { type: "condition" },
        ],
      },
    });
    const demoLine = parseDocument(
      createDocument("backend b\n    demo status quiet Host x x unless later"),
      "3.4",
    )[1];
    const demo = parseArgumentGrammar(demoLine, synthetic, "demo", 0);
    if (!demo) throw new Error("missing demo grammar");
    expect(demo.state).toBe("complete");
    expect(demo.conditionStart).toBe(demoLine.tokens.findIndex((token) => token.text === "unless"));

    const actionLine = parseDocument(
      createDocument("backend b\n    action hdr Host if unless done"),
      "3.4",
    )[1];
    const action = parseArgumentGrammar(actionLine, synthetic, "action", 0);
    if (!action) throw new Error("missing action grammar");
    expect(action.captures.find((capture) => capture.name === "fmt")?.text).toBe("if");
    expect(action.conditionStart).toBe(
      actionLine.tokens.findIndex((token) => token.text === "unless"),
    );

    const budgetLine = parseDocument(
      createDocument("backend b\n    http-check send meth GET"),
      "3.4",
    )[1];
    expect(
      parseArgumentGrammar(budgetLine, schema, "http-check send", 1, undefined, {
        maxTransitions: 1,
      })?.state,
    ).toBe("budget");
  });

  it("validates status lists and caches compiled grammars", () => {
    expect(statusListProblem("200-299,404")).toBeUndefined();
    expect(statusListProblem("399-200")).toBe("an inclusive status range");
    expect(statusListProblem("200 201")).toBe("a list of status codes or ranges");
    expect(compiledArgumentGrammar(schema, "http-check send")).toBe(
      compiledArgumentGrammar(schema, "http-check send"),
    );
    expect(
      parseArgumentGrammar(
        parseDocument(createDocument("backend b\n    timeout client 1s"), "3.4")[1],
        schema,
        "timeout client",
        1,
      ),
    ).toBeUndefined();
  });

  it("rejects name-lf regex matches and empty quoted values", () => {
    const regex = parseLine("http-check expect hdr name-lf -m reg Host");
    expect(regex.errors.length).toBeGreaterThan(0);
    expect(regex.state).toBe("invalid");
    expect(parseLine('http-check send hdr Host ""').errors[0]?.code).toBe("invalid-value");
  });

  it("parses 10, 100 and 1000 repeated headers in linear time", () => {
    const timings = [10, 100, 1000].map((count) => {
      const headers = Array.from({ length: count }, (_, index) => `hdr H${index} v${index}`).join(
        " ",
      );
      const line = `http-check send ${headers}`;
      parseLine(line);
      const samples = [0, 1, 2].map(() => {
        const started = performance.now();
        const parsed = parseLine(line);
        return { parsed, ms: performance.now() - started };
      });
      samples.sort((left, right) => left.ms - right.ms);
      return { count, parsed: samples[1].parsed, ms: samples[1].ms };
    });
    for (const row of timings) {
      expect(row.parsed.state).toBe("complete");
      expect(row.parsed.captures.filter((capture) => capture.group === "hdr")).toHaveLength(
        row.count * 2,
      );
    }
    expect(timings[2].ms).toBeLessThan(Math.max(timings[1].ms * 50, 500));
  });

  it("covers cache misses, typed roles, matchers and budget edges", () => {
    const bare = structuredClone(schema);
    delete bare.validation_rules.argument_grammars;
    expect(compiledArgumentGrammar(bare, "http-check send")).toBeUndefined();
    expect(compiledArgumentGrammar(schema, "timeout client")).toBeUndefined();

    expect(parseLine("http-check expect").errors).toHaveLength(1);
    expect(parseLine("http-check expect").errors[0]?.code).toBe("missing-argument");
    expect(parseLine("http-check expect min-recv").errors.length).toBeGreaterThan(0);
    expect(parseLine("http-check expect min-recv -2 status 200").errors[0]?.code).toBe(
      "invalid-value",
    );
    expect(parseLine("http-check expect ok-status nope status 200").errors[0]?.code).toBe(
      "unknown-value",
    );
    expect(parseLine("http-check expect error-status nope status 200").errors[0]?.code).toBe(
      "unknown-value",
    );
    expect(parseLine("http-check expect tout-status nope status 200").errors[0]?.code).toBe(
      "unknown-value",
    );
    expect(parseLine("http-check expect hdr name -m nope Host").errors[0]?.code).toBe(
      "unknown-value",
    );
    expect(parseLine("http-check expect min-recv nope status 200").errors[0]?.code).toBe(
      "invalid-value",
    );
    expect(parseLine("http-check expect status").errors).toHaveLength(1);
    expect(parseLine("http-check expect status").errors[0]?.code).toBe("missing-argument");
    expect(parseLine("http-check expect status 200 ok-status").errors[0]?.code).toBe(
      "missing-argument",
    );
    expect(parseLine("http-check expect status 200-").errors[0]?.code).toBe("invalid-value");
    expect(statusListProblem("")).toBe("a status code or range");
    expect(statusListProblem("200,")).toBeUndefined();
    expect(parseLine("http-check send hdr Host %[req.hdr(Host)]").state).toBe("complete");
    expect(parseLine("http-check expect min-recv 1 status 200").state).toBe("complete");

    const overlap = schemaWithGrammars({
      demo: {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "x" },
              { type: "value", name: "a", value_kind: "generic" },
            ],
          },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "x" },
              { type: "value", name: "b", value_kind: "generic" },
            ],
          },
        ],
      },
      needed: {
        type: "repeat",
        min: 2,
        item: { type: "literal", text: "x" },
      },
      loose: {
        type: "repeat",
        min: 0,
        item: { type: "optional", item: { type: "literal", text: "x" } },
      },
      cond: { type: "condition" },
      mystery: { type: "literal", text: "ok" },
      count: { type: "value", name: "n", value_kind: "integer" },
    });
    const overlapLine = parseDocument(createDocument("backend b\n    demo x foo"), "3.4")[1];
    expect(parseArgumentGrammar(overlapLine, overlap, "demo", 0)?.state).toBe("complete");
    const neededLine = parseDocument(createDocument("backend b\n    needed x"), "3.4")[1];
    expect(parseArgumentGrammar(neededLine, overlap, "needed", 0)?.state).toBe("incomplete");
    const condLine = parseDocument(createDocument("backend b\n    cond later"), "3.4")[1];
    expect(parseArgumentGrammar(condLine, overlap, "cond", 0)?.state).toBe("invalid");
    const looseLine = parseDocument(createDocument("backend b\n    loose nope"), "3.4")[1];
    expect(parseArgumentGrammar(looseLine, overlap, "loose", 0)?.state).toBe("invalid");
    const countLine = parseDocument(createDocument("backend b\n    count nope"), "3.4")[1];
    expect(parseArgumentGrammar(countLine, overlap, "count", 0)?.errors[0]?.code).toBe(
      "invalid-value",
    );
    const missing = schemaWithGrammars({
      "http-check send": PRODUCTION_GRAMMARS["http-check send"],
    });
    const missingGrammars = missing.validation_rules.argument_grammars;
    if (missingGrammars) missingGrammars["http-check send"] = undefined as never;
    const missingLine = parseDocument(createDocument("backend b\n    http-check send"), "3.4")[1];
    expect(compiledArgumentGrammar(missing, "http-check send")).toBeUndefined();
    expect(parseArgumentGrammar(missingLine, missing, "http-check send", 1)).toBeUndefined();
    const mystery = schemaWithGrammars({
      demo: { type: "literal", text: "ok" },
    });
    (mystery.validation_rules.argument_grammars as Record<string, { type: string }>).demo = {
      type: "nope",
    };
    const mysteryLine = parseDocument(createDocument("backend b\n    demo x"), "3.4")[1];
    expect(parseArgumentGrammar(mysteryLine, mystery, "demo", 0)?.state).toBe("invalid");
    const mysteryEmpty = parseDocument(createDocument("backend b\n    demo"), "3.4")[1];
    expect(parseArgumentGrammar(mysteryEmpty, mystery, "demo", 0)?.expected).toEqual([]);
    const nested = schemaWithGrammars({
      opt: { type: "optional", item: { type: "literal", text: "x" } },
      seq: {
        type: "sequence",
        items: [{ type: "literal", text: "x" }],
      },
      cho: { type: "choice", branches: [{ type: "literal", text: "x" }] },
      rep: { type: "repeat", min: 0, item: { type: "literal", text: "x" } },
      uno: { type: "unordered", items: [{ type: "literal", text: "x" }] },
      lit: { type: "literal", text: "x" },
    });
    for (const key of ["opt", "seq", "cho", "rep", "uno"]) {
      const nestedLine = parseDocument(createDocument(`backend b\n    ${key} x`), "3.4")[1];
      expect(
        parseArgumentGrammar(nestedLine, nested, key, 0, undefined, { maxDepth: 0 })?.state,
      ).toBe("budget");
    }
    const litLine = parseDocument(createDocument("backend b\n    lit x"), "3.4")[1];
    expect(parseArgumentGrammar(litLine, nested, "lit", 0)?.state).toBe("complete");
    const emptyExpect = schemaWithGrammars({
      "http-check expect": {
        type: "unordered",
        items: [{ type: "optional", item: { type: "literal", text: "comment" } }],
      },
    });
    const emptyExpectLine = parseDocument(
      createDocument("backend b\n    http-check expect"),
      "3.4",
    )[1];
    expect(
      parseArgumentGrammar(emptyExpectLine, emptyExpect, "http-check expect", 1)?.errors[0]?.code,
    ).toBe("missing-argument");

    const wide = schemaWithGrammars({
      "http-check send": {
        type: "choice",
        branches: Array.from({ length: 65 }, (_, index) => ({
          type: "value" as const,
          name: `v${index}`,
          value_kind: "generic" as const,
        })),
      },
    });
    const wideLine = parseDocument(createDocument("backend b\n    http-check send o0"), "3.4")[1];
    expect(parseArgumentGrammar(wideLine, wide, "http-check send", 1)?.state).toBe("budget");
    expect(
      parseArgumentGrammar(wideLine, wide, "http-check send", 1, undefined, { maxDepth: 0 })?.state,
    ).toBe("budget");

    const unnamed = schemaWithGrammars({
      bare: { type: "literal" } as never,
      anon: { type: "value", value_kind: "generic" } as never,
      once: { type: "repeat", item: { type: "literal", text: "x" } },
      gap: {
        type: "sequence",
        items: [{ type: "literal" } as never, { type: "value", name: "a", value_kind: "generic" }],
      },
    });
    const bareLine = parseDocument(createDocument("backend b\n    bare"), "3.4")[1];
    expect(parseArgumentGrammar(bareLine, unnamed, "bare", 0)?.state).toBe("incomplete");
    const bareMiss = parseDocument(createDocument("backend b\n    bare y"), "3.4")[1];
    expect(parseArgumentGrammar(bareMiss, unnamed, "bare", 0)?.state).toBe("invalid");
    const anonLine = parseDocument(createDocument("backend b\n    anon z"), "3.4")[1];
    expect(parseArgumentGrammar(anonLine, unnamed, "anon", 0)?.captures[0]?.name).toBe("value");
    const onceLine = parseDocument(createDocument("backend b\n    once x"), "3.4")[1];
    expect(parseArgumentGrammar(onceLine, unnamed, "once", 0)?.state).toBe("complete");
    const gapLine = parseDocument(createDocument("backend b\n    gap"), "3.4")[1];
    expect(parseArgumentGrammar(gapLine, unnamed, "gap", 0)?.errors[0]?.message).toContain(
      "argument",
    );
    const sendLine = parseDocument(createDocument("backend b\n    http-check send meth"), "3.4")[1];
    expect(
      parseArgumentGrammar(sendLine, schema, "http-check send", 1, {
        tokenIndex: 0,
        character: 0,
        prefix: "",
      })?.expected.length,
    ).toBeGreaterThan(0);
    const blank = parseDocument(createDocument("backend b\n    http-check send meth"), "3.4")[1];
    if (blank.tokens[2]) blank.tokens[2] = { ...blank.tokens[2], text: undefined as never };
    expect(parseArgumentGrammar(blank, schema, "http-check send", 1)?.state).toBe("invalid");
  });
});

describe("argumentGrammar fixture coverage", () => {
  it("keeps production grammar keys", () => {
    expect(Object.keys(PRODUCTION_GRAMMARS)).toEqual(["http-check send", "http-check expect"]);
    const unused: ArgumentGrammarNode = PRODUCTION_GRAMMARS["http-check send"];
    expect(unused.type).toBe("repeat");
  });
});
