import { describe, expect, it } from "vitest";

import { computeDiagnostics } from "../../../src/diagnostics";
import { createDocument } from "../../helpers/document";
import {
  HAPEE_SCHEMA_VERSIONS,
  SUPPORTED_VERSIONS,
  loadHapeeBundle,
  loadSchemaBundle,
} from "../../helpers/schema";
import {
  HTTP_CHECK_GRAMMAR_CASES,
  httpCheckGrammarConfig,
  httpCheckGrammarLine,
} from "../../helpers/httpCheckGrammarCases";
const bundle = loadSchemaBundle("3.4");
const schema = bundle.schema;

function diagnosticsFor(suffix: string, profile = schema) {
  return computeDiagnostics(createDocument(httpCheckGrammarConfig(suffix)), profile, {
    languageData: bundle.languageData,
    unusedSymbols: false,
    missingReferences: false,
  });
}

describe("http-check send/expect acceptance cases", () => {
  it("preserves quoting and checks only effective expression operands", () => {
    expect(diagnosticsFor('send uri "/%[literal" hdr X "%[path]"').map((d) => d.code)).toEqual([
      "sample-fetch-context",
    ]);
    expect(diagnosticsFor("send uri-lf /%[path] uri /ok")).toEqual([]);
    expect(diagnosticsFor("send body-lf %[path] body-lf ok")).toEqual([]);
    expect(diagnosticsFor('send uri "/broken').map((d) => d.code)).toContain("delimiter-unclosed");
    expect(diagnosticsFor("send uri /foo hdr X %[path").map((d) => d.code)).toContain(
      "delimiter-unclosed",
    );
    expect(diagnosticsFor("expect hdr name Foo value -m")[0].message).toContain("-m");
    expect(diagnosticsFor("expect hdr name")[0].message).toContain("pattern");
    expect(diagnosticsFor("expect status bad")[0].message).toContain("status");
    const text = httpCheckGrammarConfig("send hdr X %[path]").replace(" option httpchk\n", "");
    expect(
      computeDiagnostics(createDocument(text), schema, {
        languageData: bundle.languageData,
        unusedSymbols: false,
        missingReferences: false,
      }).map((d) => d.code),
    ).toEqual(["sample-fetch-context"]);
  });
  it.each(HTTP_CHECK_GRAMMAR_CASES)("case %s %s", (_id, suffix, code, target) => {
    const diagnostics = diagnosticsFor(suffix);
    const line = httpCheckGrammarLine(suffix);
    const start = target ? line.lastIndexOf(target) : -1;
    expect({
      codes: diagnostics.map((item) => item.code),
      severity: diagnostics[0]?.severity ?? null,
      line: diagnostics[0]?.range.start.line ?? null,
      start: diagnostics[0]?.range.start.character ?? null,
      end: diagnostics[0]?.range.end.character ?? null,
    }).toEqual(
      code === "ok"
        ? { codes: [], severity: null, line: null, start: null, end: null }
        : {
            codes: [code],
            severity: 0,
            line: 9,
            start,
            end: start + target.length,
          },
    );
  });

  it("reports the applicable operand for a missing group value", () => {
    expect(diagnosticsFor("expect status-code")[0].message).toContain("sample expression");
    expect(diagnosticsFor("send uri-lf")[0].message).toContain("URI log format");
    expect(diagnosticsFor("expect fhdr name-lf -m reg abc")[0].message).toContain("name-lf");
  });

  it("does not flag a mixed literal and log-format line twice", () => {
    const diagnostics = diagnosticsFor("send uri /%[bogus] hdr X %[bogus]");
    expect(diagnostics.map((item) => item.code)).toEqual(["sample-unknown-fetch"]);
    const line = httpCheckGrammarLine("send uri /%[bogus] hdr X %[bogus]");
    expect(diagnostics[0]?.range.start.character).toBe(line.lastIndexOf("bogus"));
  });

  it.each([
    ...SUPPORTED_VERSIONS.map((version) => [version, loadSchemaBundle(version)] as const),
    ...HAPEE_SCHEMA_VERSIONS.map((version) => [`${version}r1`, loadHapeeBundle(version)] as const),
  ])("matches all 93 cases on %s", (_id, profile) => {
    for (const [caseId, suffix, code, target] of HTTP_CHECK_GRAMMAR_CASES) {
      const diagnostics = computeDiagnostics(
        createDocument(httpCheckGrammarConfig(suffix)),
        profile.schema,
        {
          languageData: profile.languageData,
          unusedSymbols: false,
          missingReferences: false,
        },
      );
      const line = httpCheckGrammarLine(suffix);
      const start = target ? line.lastIndexOf(target) : -1;
      expect(
        {
          codes: diagnostics.map((item) => item.code),
          start: diagnostics[0]?.range.start.character ?? null,
          end: diagnostics[0]?.range.end.character ?? null,
        },
        `case ${caseId}`,
      ).toEqual(
        code === "ok"
          ? { codes: [], start: null, end: null }
          : { codes: [code], start, end: start + target.length },
      );
    }
  });
});
