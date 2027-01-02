import { describe, expect, it } from "vitest";

import { computeDiagnostics } from "../../../src/diagnostics";
import { provideCompletionItems } from "../../../src/completion";
import { provideHover } from "../../../src/hover";
import { provideSignatureHelp } from "../../../src/signatureHelp";
import {
  parseArgumentGrammar,
  resetArgumentGrammarParseInvocations,
} from "../../../src/language/argumentGrammar";
import { getDocumentAnalysis } from "../../../src/parser/documentAnalysis";
import { formatDiagnosticCode } from "../../helpers/diagnosticFormat";
import { createDocument, updateDocument } from "../../helpers/document";
import { parseDocument } from "../../helpers/parse";
import { loadSchemaBundle } from "../../helpers/schema";
import { schemaWithGrammars } from "../../helpers/argumentGrammars";

const bundle = loadSchemaBundle("3.4");
const schema = schemaWithGrammars();

function sendLine(count: number): string {
  return `http-check send${" hdr X v".repeat(count)}`;
}

describe("argument grammar cache and linear parse", () => {
  it.each([10, 100, 250, 500, 1000, 2000])(
    "captures 2*%s header operands with stable occurrences",
    (count) => {
      const line = parseDocument(createDocument(`backend b\n    ${sendLine(count)}`), "3.4")[1];
      const parsed = parseArgumentGrammar(line, schema, "http-check send", 1);
      expect(parsed?.state).toBe("complete");
      expect(parsed?.captures).toHaveLength(2 * count);
      expect(parsed?.captures.map((capture) => capture.occurrence)).toEqual(
        Array.from({ length: count }, (_, index) => [index, index]).flat(),
      );
      expect(parsed?.groups?.filter((group) => group.literal === "hdr")).toHaveLength(count);
    },
  );

  it("falls back on budget exhaustion and then parses an ordinary line", () => {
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
    const ordinary = parseDocument(
      createDocument("backend b\n    http-check send hdr Host api"),
      "3.4",
    )[1];
    expect(parseArgumentGrammar(ordinary, schema, "http-check send", 1)?.state).toBe("complete");
    expect(
      computeDiagnostics(
        createDocument("backend b\n  option httpchk\n  http-check send o0"),
        wide,
        {
          languageData: bundle.languageData,
          unusedSymbols: false,
          missingReferences: false,
        },
      ).filter((item) => {
        const code = formatDiagnosticCode(item.code);
        return code.includes("argument") || code === "unknown-value";
      }),
    ).toEqual([]);
  });

  it("reuses the cached full parse for hover, completion and signature help", async () => {
    const content = "backend b\n    http-check send hdr Host api hdr Accept";
    const document = createDocument(content);
    const analysis = getDocumentAnalysis(document, schema);
    const line = analysis.parsed[1];
    const cached = analysis.getLineAnalysis(line).argumentGrammar;
    expect(cached?.captures).toHaveLength(3);
    resetArgumentGrammarParseInvocations();
    provideHover(
      document,
      { line: 1, character: content.split("\n")[1].lastIndexOf("Accept") } as never,
      bundle.languageData,
      schema,
    );
    await provideCompletionItems(
      document,
      { line: 1, character: content.split("\n")[1].length } as never,
      bundle.languageData,
      schema,
    );
    provideSignatureHelp(
      document,
      { line: 1, character: content.split("\n")[1].length } as never,
      schema,
      bundle.languageData,
      4000,
    );
    expect(analysis.getLineAnalysis(line).argumentGrammar).toBe(cached);
    expect(cached?.errors[0]?.code).toBe("missing-argument");
  });

  it("invalidates cached grammar results after edits, inserts and profile switches", () => {
    const document = createDocument(
      "backend b\n    http-check expect status 200\n    http-check send hdr Host api",
    );
    const before = getDocumentAnalysis(document, schema);
    const statusParse = before.getLineAnalysis(before.parsed[1]).argumentGrammar;
    expect(statusParse?.captures[0]?.group).toBe("status");
    updateDocument(
      document,
      "backend b\n    http-check expect string 200\n    http-check send hdr Host api",
    );
    const edited = getDocumentAnalysis(document, schema);
    expect(edited.getLineAnalysis(edited.parsed[1]).argumentGrammar?.captures[0]?.group).toBe(
      "string",
    );
    expect(statusParse?.captures[0]?.group).toBe("status");

    updateDocument(
      document,
      "backend b\n    http-check expect string 200\n    http-check send hdr Host",
    );
    const missing = getDocumentAnalysis(document, schema);
    expect(missing.getLineAnalysis(missing.parsed[2]).argumentGrammar?.errors[0]?.code).toBe(
      "missing-argument",
    );

    updateDocument(
      document,
      "# moved\nbackend b\n    http-check expect string 200\n    http-check send hdr Host api",
    );
    const moved = getDocumentAnalysis(document, schema);
    expect(moved.getLineAnalysis(moved.parsed[3]).argumentGrammar?.state).toBe("complete");

    const pack = loadSchemaBundle("3.2").schema;
    const switched = getDocumentAnalysis(document, pack);
    expect(switched.schema).toBe(pack);
  });
});
