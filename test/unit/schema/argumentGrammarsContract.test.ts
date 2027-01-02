import { describe, expect, it } from "vitest";

import { normalizeSchemaData } from "../../../src/schema/contract";
import { loadSchema } from "../../helpers/schema";
import { PRODUCTION_GRAMMARS } from "../../helpers/argumentGrammars";

function profile() {
  const schema = structuredClone(loadSchema("3.4"));
  schema.validation_rules.argument_grammars = structuredClone(PRODUCTION_GRAMMARS);
  return schema;
}

describe("argument grammar contract", () => {
  it("accepts production grammars and absent metadata", () => {
    expect(normalizeSchemaData(profile()).validation_rules.argument_grammars).toBeTruthy();
    const generated = normalizeSchemaData(structuredClone(loadSchema("3.4"))).validation_rules
      .argument_grammars;
    expect(generated?.["http-check send"]).toBeDefined();
    expect(generated?.["http-check expect"]).toBeDefined();
    expect(generated).toEqual(PRODUCTION_GRAMMARS);
    const legacy = structuredClone(loadSchema("3.4"));
    delete legacy.validation_rules.argument_grammars;
    expect(normalizeSchemaData(legacy).validation_rules.argument_grammars).toBeUndefined();
  });

  it.each([
    [{ type: "mystery" }, "unknown node type"],
    [{ type: "choice", branches: [] }, "non-empty branches"],
    [
      {
        type: "choice",
        branches: [
          { type: "literal", text: "hdr" },
          { type: "literal", text: "hdr" },
        ],
      },
      "duplicate unambiguous",
    ],
    [
      { type: "repeat", item: { type: "optional", item: { type: "literal", text: "x" } }, min: 0 },
      "possibly empty",
    ],
    [
      {
        type: "repeat",
        min: 0,
        item: {
          type: "sequence",
          items: [{ type: "optional", item: { type: "literal", text: "x" } }],
        },
      },
      "possibly empty",
    ],
    [
      {
        type: "repeat",
        min: 0,
        item: {
          type: "unordered",
          items: [{ type: "optional", item: { type: "literal", text: "x" } }],
        },
      },
      "possibly empty",
    ],
    [
      {
        type: "repeat",
        min: 0,
        item: {
          type: "choice",
          branches: [{ type: "optional", item: { type: "literal", text: "x" } }],
        },
      },
      "possibly empty",
    ],
    [{ type: "value", name: "x", value_kind: "http-method" }, "unknown value_kind"],
    [
      { type: "sequence", items: [{ type: "condition" }, { type: "literal", text: "hdr" }] },
      "terminal boundary",
    ],
    [{ type: "unordered", items: [{ type: "condition" }] }, "not valid in this position"],
    [{ type: "literal", text: "hdr", name: "nope" }, "unexpected fields"],
    [{ type: "literal", text: "" }, "non-empty text"],
    [{ type: "unordered", items: [] }, "non-empty items"],
    [{ type: "sequence", items: [] }, "non-empty items"],
    [{ type: "optional" }, "requires item"],
    [{ type: "repeat", item: { type: "literal", text: "x" }, min: -1 }, "non-negative integer"],
    [
      { type: "repeat", item: { type: "literal", text: "x" }, min: 2, max: 1 },
      "max must be an integer",
    ],
    [{ type: "value", name: "", value_kind: "generic" }, "requires a name"],
    [{ type: "value", name: "x", value_kind: "generic", role: "" }, "role must be a non-empty"],
  ])("rejects malformed grammar %#", (grammar, match) => {
    const raw = profile();
    raw.validation_rules.argument_grammars = { "http-check send": grammar as never };
    expect(() => normalizeSchemaData(raw)).toThrow(match);
    expect(() => normalizeSchemaData(raw)).toThrow(
      "validation_rules.argument_grammars.http-check send",
    );
  });

  it("rejects oversized and overly deep grammars", () => {
    const deep = (depth: number): unknown =>
      depth === 0 ? { type: "literal", text: "x" } : { type: "optional", item: deep(depth - 1) };
    const wide = {
      type: "unordered",
      items: Array.from({ length: 257 }, (_, index) => ({ type: "literal", text: `k${index}` })),
    };
    const raw = profile();
    raw.validation_rules.argument_grammars = { "http-check send": deep(26) as never };
    expect(() => normalizeSchemaData(raw)).toThrow("maximum depth");
    raw.validation_rules.argument_grammars = { "http-check send": wide as never };
    expect(() => normalizeSchemaData(raw)).toThrow("maximum size");
  });

  it("accepts a choice whose branches are not unambiguous literals", () => {
    const raw = profile();
    raw.validation_rules.argument_grammars = {
      "http-check send": {
        type: "choice",
        branches: [
          { type: "value", name: "a", value_kind: "generic" },
          { type: "value", name: "b", value_kind: "generic" },
        ],
      },
    };
    expect(normalizeSchemaData(raw).validation_rules.argument_grammars).toBeTruthy();
  });

  it("accepts non-nullable nested repeats and omitted repeat bounds", () => {
    const raw = profile();
    raw.validation_rules.argument_grammars = {
      "http-check send": { type: "repeat", item: { type: "literal", text: "x" } },
    };
    expect(normalizeSchemaData(raw).validation_rules.argument_grammars).toBeTruthy();
    raw.validation_rules.argument_grammars = {
      "http-check send": {
        type: "repeat",
        min: 1,
        item: {
          type: "repeat",
          min: 0,
          item: { type: "literal", text: "x" },
        },
      },
    };
    expect(() => normalizeSchemaData(raw)).toThrow("possibly empty");
    raw.validation_rules.argument_grammars = {
      "http-check send": {
        type: "repeat",
        min: 1,
        item: {
          type: "sequence",
          items: [
            { type: "literal", text: "x" },
            { type: "optional", item: { type: "literal", text: "y" } },
          ],
        },
      },
    };
    expect(normalizeSchemaData(raw).validation_rules.argument_grammars).toBeTruthy();
    raw.validation_rules.argument_grammars = {
      "http-check send": {
        type: "repeat",
        min: 1,
        item: { type: "choice", branches: [{ type: "literal", text: "x" }] },
      },
    };
    expect(normalizeSchemaData(raw).validation_rules.argument_grammars).toBeTruthy();
    raw.validation_rules.argument_grammars = {
      "http-check send": {
        type: "repeat",
        min: 1,
        item: { type: "unordered", items: [{ type: "literal", text: "x" }] },
      },
    };
    expect(normalizeSchemaData(raw).validation_rules.argument_grammars).toBeTruthy();
  });
});
