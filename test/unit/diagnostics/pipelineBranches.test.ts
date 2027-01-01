import { describe, expect, it } from "vitest";

import { runSpecialArgumentHandlers } from "../../../src/diagnostics/argumentHandlers/registry";
import { DiagnosticContext } from "../../../src/diagnostics/diagnosticContext";
import { runLineDiagnosticPipeline } from "../../../src/diagnostics/diagnosticPipeline";
import { buildLineDiagnosticMemo } from "../../helpers/lineMemo";
import { createDocument } from "../../helpers/document";
import { parseDocument } from "../../helpers/parse";
import { loadSchemaBundle } from "../../helpers/schema";

const bundle = loadSchemaBundle("3.4");
const bundle26 = loadSchemaBundle("2.6");

describe("diagnostic pipeline branch behavior", () => {
  it("ignores conditional macro guard lines", () => {
    for (const content of ["global\n    .if TRUE", "global\n    .endif"]) {
      const doc = createDocument(content);
      const ctx = new DiagnosticContext(doc, bundle.schema, {
        languageData: bundle.languageData,
      });
      expect(runLineDiagnosticPipeline(ctx, parseDocument(doc)[1])).toEqual([]);
    }
  });

  it("keeps unknown-keyword diagnostics next to a deprecated leftover", () => {
    const schema = structuredClone(bundle26.schema);
    delete schema.validation_rules.lifecycle;
    delete schema.keywords["bind-process"];
    for (const section of Object.values(schema.sections)) {
      section.keywords = section.keywords.filter((keyword) => keyword !== "bind-process");
    }
    const doc = createDocument("frontend web\n    bind-process 1");
    const ctx = new DiagnosticContext(doc, schema, {
      languageData: bundle26.languageData,
    });
    const codes = runLineDiagnosticPipeline(ctx, parseDocument(doc)[1]).map(
      (diagnostic) => diagnostic.code,
    );
    expect(codes).toContain("unknown-keyword");
    expect(codes).toContain("deprecated-keyword");
  });

  it("defaults missing branch metadata to the parsed line section", () => {
    const doc = createDocument("defaults\n    mode http");
    const ctx = new DiagnosticContext(doc, bundle.schema, {
      languageData: bundle.languageData,
    });
    const parsed = parseDocument(doc)[1];
    expect(parsed).toBeDefined();
    if (!parsed) {
      throw new Error("expected parsed mode line");
    }
    const line = { ...parsed, line: 99 };
    expect(ctx.branchStateForLine(line)).toBe("active");
    expect(ctx.effectiveLine(line)).toEqual(line);
  });

  it("ignores unused special argument handler rule keys", () => {
    const handlerSchema = structuredClone(bundle.schema);
    handlerSchema.validation_rules = {
      ...handlerSchema.validation_rules,
      special_argument_rules: {
        ...(handlerSchema.validation_rules.special_argument_rules as Record<string, unknown>),
        "unused-rule-key": {},
      },
    };
    const line = parseDocument(createDocument("defaults\n    mode http"))[1];

    expect(
      runSpecialArgumentHandlers({
        line,
        schema: handlerSchema,
        match: { matched: true, end: 4, keyword: "mode" },
        memo: buildLineDiagnosticMemo(line, handlerSchema, new Set(["mode"])),
        fullKeyword: undefined,
        schemaKw: undefined,
        getConditionals: () => new Set(),
      }),
    ).toBeNull();
  });
});
