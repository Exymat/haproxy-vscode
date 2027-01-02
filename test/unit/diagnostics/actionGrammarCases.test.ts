import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { computeDiagnostics } from "../../../src/diagnostics";
import { createDocument } from "../../helpers/document";
import {
  SUPPORTED_VERSIONS,
  HAPEE_SCHEMA_VERSIONS,
  loadSchemaBundle,
  loadHapeeBundle,
} from "../../helpers/schema";
const root = join(__dirname, "../../..");
const profiles = [
  ...SUPPORTED_VERSIONS.map((v) => [v, loadSchemaBundle(v)] as const),
  ...HAPEE_SCHEMA_VERSIONS.map((v) => [v + "r1", loadHapeeBundle(v)] as const),
];
const rows = JSON.parse(
  readFileSync(join(root, "test/fixtures/action-grammar-cases.json"), "utf8"),
) as [string, string?, string?][];
const base =
  "defaults\n mode http\n timeout client 1s\n timeout server 1s\n timeout connect 1s\nfrontend f\n bind :1234\n";

it.each(profiles)("checks structured rule actions on %s", (version, { schema, languageData }) => {
  expect(rows).toHaveLength(65);
  for (const [text, code, target] of rows) {
    const doc = createDocument(
      base + (text.startsWith("tcp-response") ? "backend b\n" : "") + " " + text + "\n",
    );
    const problems = computeDiagnostics(doc, schema, {
      languageData,
      unusedSymbols: false,
      missingReferences: false,
    });
    const start = target ? 1 + text.lastIndexOf(target) : 0;
    const line = text.startsWith("tcp-response") ? 8 : 7;
    expect({
      version,
      text,
      actual: problems.map((d) => [
        d.code,
        d.severity,
        d.range.start.line,
        d.range.start.character,
        d.range.end.line,
        d.range.end.character,
      ]),
    }).toEqual({
      version,
      text,
      actual: code && target ? [[code, 0, line, start, line, start + target.length]] : [],
    });
  }
});
