import { parseDocument } from "../../helpers/parse";
import { tryActionArgumentCompletion } from "../../../src/completion/handlers/actionArgument";
import { actionGrammar } from "../../../src/language/actionGrammar";
import { it, expect } from "vitest";
import { provideCompletionItems } from "../../../src/completion";
import { provideHover } from "../../../src/hover";
import { provideSignatureHelp } from "../../../src/signatureHelp";
import { normalizeSchemaData } from "../../../src/schema/contract";
import { computeDiagnostics } from "../../../src/diagnostics";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
const { schema, languageData } = loadSchemaBundle("3.4");
function at(t: string) {
  const doc = createDocument("frontend f\n " + t.replace("|", ""));
  const pos = { line: 1, character: t.indexOf("|") + 1 } as never;
  return { doc, pos };
}
async function labels(t: string, profile = schema) {
  const { doc, pos } = at(t);
  const items = await provideCompletionItems(doc, pos, languageData, profile);
  return items.map((i) => (typeof i.label === "string" ? i.label : i.label.label));
}
function help(t: string) {
  const { doc, pos } = at(t);
  return provideSignatureHelp(doc, pos, schema, languageData, 4000);
}
function hover(t: string) {
  const { doc, pos } = at(t);
  const h = provideHover(doc, pos, languageData, schema);
  const value = h?.contents && "value" in h.contents ? h.contents.value : "";
  return { value, word: h?.range && doc.getText(h.range) };
}
it("offers only applicable redirect options and condition boundaries", async () => {
  const names = await labels("http-request redirect |");
  expect(names).toEqual(
    expect.arrayContaining(["prefix", "scheme", "location", "keep-query", "set-cookie-fmt"]),
  );
  expect(names).not.toContain("if");
  expect(await labels("http-response redirect |")).not.toContain("scheme");
  expect(await labels("http-request redirect scheme https code |")).toEqual([
    "301",
    "302",
    "303",
    "307",
    "308",
  ]);
  expect(await labels("http-request redirect scheme https co|de 301")).toEqual(["code"]);
  expect(await labels("http-request redirect location / |")).toContain("unless");
  expect(await labels("http-request redirect code 301 |")).not.toContain("if");
  expect(await labels("http-request redirect location / if |")).toContain("TRUE");
  expect(help("http-request redirect location / if |")).toBeNull();
  expect(help("http-request redirect scheme |")?.signatures[0].label).toContain(
    "scheme <destination>",
  );
  expect(hover("http-request redirect |scheme https").word).toBe("scheme");
  expect(hover("http-request redirect scheme |https").value).toContain("destination");
});
it("keeps the active return header and enforces a single payload", async () => {
  const prefix = "http-request return hdr X a hdr ";
  expect(await labels(prefix + "|")).toContain("Location");
  expect(await labels(prefix + "Y |")).not.toContain("status");
  expect(await labels(prefix + "Y z |")).toContain("hdr");
  expect(help(prefix + "Y |")?.activeParameter).toBe(1);
  expect(help(prefix + "|Y foo")?.activeParameter).toBe(0);
  expect(hover(prefix + "|Y foo").value).toContain("Header 2");
  expect(hover(prefix + "Y |foo").word).toBe("foo");
  const body = await labels("http-request return string ok |");
  expect(body).toContain("content-type");
  expect(body).not.toContain("if");
  expect(body).not.toContain("lf-string");
  expect(await labels("http-request return string ok content-type text/plain |")).toContain("if");
  expect(help("http-request return |")?.signatures[0].label).toContain("<option>");
  expect(hover("http-response replace-header X |foo bar").value).toContain("regex");
});
it("matches TCP content arguments without crossing phases", async () => {
  expect(await labels("tcp-request content capture |")).toContain("src");
  expect(await labels("tcp-request content capture src |")).toEqual(["len"]);
  expect(await labels("tcp-request content capture src len 4 |")).toEqual(["if", "unless"]);
  expect(help("tcp-request content capture src len |")?.activeParameter).toBe(2);
  expect(await labels("tcp-request content track-sc0 src |")).toContain("table");
  expect(await labels("tcp-request content track-sc0 src table mytable |")).not.toContain("table");
  expect(await labels("tcp-response content set-var(txn.x) int(1) |")).toContain("unless");
});
it("preserves slots on older profiles and rejects malformed action grammar metadata", async () => {
  const old = structuredClone(schema);
  delete old.validation_rules.action_grammars;
  expect(() => normalizeSchemaData(old)).not.toThrow();
  expect(await labels("http-request set-header |", old)).toContain("Host");
  expect(await labels("http-request redirect |", old)).not.toContain("scheme");
  old.validation_rules.action_grammars = {
    "http-request redirect": { type: "sequence", items: [] },
  };
  expect(() => normalizeSchemaData(old)).toThrow("action_grammars.http-request redirect");
});
it("checks actual condition references and preserves syntax inside literals", () => {
  const check = (t: string) =>
    computeDiagnostics(createDocument("backend b\n mode http\n " + t), schema, {
      languageData,
      unusedSymbols: false,
    }).map((d) => d.code);
  expect(check("http-request return hdr X if unless absent")).toEqual(["missing-reference"]);
  expect(check("http-request redirect location unless if absent")).toEqual(["missing-reference"]);
  expect(check("http-request return content-type text/plain string %[missing")).toEqual([]);
  expect(check("http-request return hdr X %[status] if { bogus }")).toEqual(
    expect.arrayContaining(["sample-unknown-fetch", "sample-fetch-context"]),
  );
  expect(check("http-request redirect location / if { path / }")).toEqual([]);
});

it("leaves ACL completion to the condition provider and isolates cursor parses", () => {
  const line = parseDocument(
    createDocument("backend b\n http-request redirect location / if TRUE"),
    "3.4",
  )[1];
  const full = actionGrammar(line, schema);
  expect(full?.conditionStart).toBe(4);
  expect(tryActionArgumentCompletion({ schema, ctx: { line, tokenIndex: 5 } } as never)).toBeNull();
  expect(actionGrammar(line, schema, 3)?.state).toBe("incomplete");
  expect(actionGrammar(line, schema)).toBe(full);
});
it("keeps slot validation on legacy profiles and when the grammar budget is exhausted", () => {
  const old = structuredClone(schema);
  const doc = createDocument("backend b\n http-request set-header X value extra");
  const check = () =>
    computeDiagnostics(doc, old, { languageData, unusedSymbols: false }).map((d) => d.code);
  delete old.validation_rules.action_grammars;
  expect(check()).toEqual(["extra-argument"]);
  const wide = structuredClone(schema);
  wide.validation_rules.action_grammars = {
    "http-request set-header": {
      type: "choice",
      branches: Array.from({ length: 65 }, (_, i) => ({
        type: "value",
        name: "word" + i,
        value_kind: "generic",
      })),
    },
  };
  expect(
    computeDiagnostics(doc, wide, { languageData, unusedSymbols: false }).map((d) => d.code),
  ).toEqual(["extra-argument"]);
});

it("uses the release error reply registry and reports empty values only once", () => {
  const check = (v: "3.4" | "3.0", t: string) => {
    const b = loadSchemaBundle(v);
    return computeDiagnostics(
      createDocument("backend b\n mode http\n http-request " + t),
      b.schema,
      { languageData: b.languageData, unusedSymbols: false },
    ).map((d) => d.code);
  };
  expect(check("3.4", "return status 414 default-errorfiles")).toEqual([]);
  expect(check("3.0", "return status 414 default-errorfiles")).toEqual(["invalid-value"]);
  expect(check("3.4", 'set-header X ""')).toEqual(["empty-argument"]);
  const bad = structuredClone(schema);
  bad.validation_rules.http_error_statuses = [700];
  expect(() => normalizeSchemaData(bad)).toThrow("http_error_statuses");
});

it("replaces the full invalid code while matching only the typed prefix", async () => {
  const { doc, pos } = at("http-request redirect scheme https code 30|6 if TRUE");
  const choices = await provideCompletionItems(doc, pos, languageData, schema);
  const code = choices.find((i) => i.label === "308");
  expect(code?.range).toBeDefined();
  expect(doc.getText(code?.range as import("vscode").Range)).toBe("306");
  expect(choices.map((i) => i.label)).not.toContain("306");
});
