import { describe, expect, it } from "vitest";

import { computeDiagnostics } from "../../../src/diagnostics";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
import { backendCheck, schemaWithGrammars } from "../../helpers/argumentGrammars";

const bundle = loadSchemaBundle("3.4");
const schema = schemaWithGrammars();

function codes(content: string, profile = schema) {
  return computeDiagnostics(createDocument(content), profile, {
    missingReferences: false,
    unusedSymbols: false,
    languageData: bundle.languageData,
  }).map((diagnostic) => diagnostic.code);
}

describe("argument grammar diagnostics", () => {
  it("accepts valid send and expect lines", () => {
    expect(codes(backendCheck("http-check send"))).toEqual([]);
    expect(codes(backendCheck("http-check send hdr X foo meth PATCH uri /"))).toEqual([]);
    expect(codes(backendCheck("http-check expect !status 200-299,404"))).toEqual([]);
    expect(codes(backendCheck("http-check expect string if"))).toEqual([]);
  });

  it("diagnoses incomplete and invalid grammar lines", () => {
    expect(codes(backendCheck("http-check send hdr Host"))).toContain("missing-argument");
    expect(codes(backendCheck("http-check send banana"))).toContain("unknown-value");
    expect(codes(backendCheck("http-check expect status bad"))).toContain("invalid-value");
    expect(codes(backendCheck("http-check expect status 200 string x"))).toContain(
      "extra-argument",
    );
    expect(codes(backendCheck("http-check send hdr Host a hdr host b"))).toContain("invalid-value");
  });

  it("does not treat a send header value addr as a connect address", () => {
    expect(codes(backendCheck("http-check send hdr X addr"))).toEqual([]);
    expect(codes(backendCheck("http-check connect addr bad!addr"))).toContain("invalid-address");
  });

  it("falls back when grammars are absent and keeps inactive valid rules", () => {
    const legacy = structuredClone(schema);
    delete legacy.validation_rules.argument_grammars;
    expect(codes(backendCheck("http-check send hdr Host"), legacy)).toEqual(["missing-argument"]);
    expect(
      codes("backend b\n  http-check send meth GET uri /health\n  http-check expect status 200"),
    ).toContain("unused-http-check");
  });

  it("updates diagnostics when a matcher is edited or the profile loses grammars", () => {
    expect(codes(backendCheck("http-check expect status 200"))).toEqual([]);
    expect(codes(backendCheck("http-check expect string 200"))).toEqual([]);
    const switched = structuredClone(loadSchemaBundle("3.2").schema);
    expect(codes(backendCheck("http-check send hdr Host"), switched)).toContain("missing-argument");
    const legacy = structuredClone(switched);
    delete legacy.validation_rules.argument_grammars;
    expect(codes(backendCheck("http-check send hdr Accept"), legacy)).toEqual(["missing-argument"]);
  });

  it("skips grammar diagnostics when the parser hits its budget", () => {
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
    expect(codes(backendCheck("http-check send o0"), wide)).toEqual([]);
  });

  it("validates grammar operands when sample metadata is absent", () => {
    const bare = structuredClone(schema);
    delete (bare as { sample_fetches?: unknown }).sample_fetches;
    delete (bare as { sample_converters?: unknown }).sample_converters;
    expect(codes(backendCheck("http-check expect status-code bogus"), bare).length).toBeGreaterThan(
      0,
    );
  });
});
