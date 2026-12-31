import { computeDiagnostics } from "../../../src/diagnostics";
import { sampleAvailability } from "../../../src/language/sampleAvailability";
import { createDocument } from "../../helpers/document";
import { parseDocument } from "../../helpers/parse";
import { loadSchemaBundle } from "../../helpers/schema";
import { completionLabels } from "../completion/helpers";

const { schema, languageData } = loadSchemaBundle("3.4");
function warnings(lines: string[], profile = schema) {
  const doc = createDocument(lines.join("\n"));
  return computeDiagnostics(doc, profile, { languageData, unusedSymbols: false })
    .filter((d) => d.code === "sample-fetch-context")
    .map((d) => [d.range.start.line, doc.getText(d.range)]);
}

it("checks each expression at the rule and highlights only the fetch", () => {
  expect(
    warnings([
      "backend b",
      "  mode http",
      '  http-request set-header X "%[status] %[src] %[status,hex]"',
      "  http-request set-var(txn.s) status",
      "  http-request track-sc0 status",
      "  http-response set-header X %[status]",
      "  http-after-response set-header X %[status]",
      "  http-request deny unless !{ status 503 } or { src 127.0.0.1 }",
      "  http-request set-header X %%[status] # %[status]",
      "  http-request set-header X %[unknown]",
    ]),
  ).toEqual([
    [2, "status"],
    [2, "status"],
    [3, "status"],
    [4, "status"],
    [7, "status"],
  ]);
});

it("checks ACL uses across phases, alternative definitions and section boundaries", () => {
  expect(
    warnings([
      "frontend f",
      "  acl bad status 503",
      "  acl either status 404",
      "  acl either src 127.0.0.1",
      "  http-request deny if !bad || either or { status 502 }",
      "  http-response deny if bad",
      "  redirect location / if bad",
      "  use_backend b unless bad",
      "  .if 0",
      "  http-request deny if bad",
      "  .endif",
      "backend b",
      "  http-request deny if bad",
      "  use-server s if { status 503 }",
    ]),
  ).toEqual([
    [4, "status"],
    [4, "bad"],
    [6, "bad"],
    [7, "bad"],
    [13, "status"],
  ]);
});

it("distinguishes TCP checkpoints and accepts either capability of a listen", () => {
  expect(
    warnings([
      "frontend f",
      "  tcp-request connection reject if { method GET }",
      "  tcp-request session reject if { method GET }",
      "  tcp-request content reject if { method GET }",
      "  tcp-request inspect-delay 5s",
      "listen l",
      "  tcp-request content reject if { status 503 }",
      "  tcp-response content reject if { status 503 }",
      "  tcp-response inspect-delay 2s",
      "backend b",
      "  tcp-request content reject if { status 503 }",
    ]),
  ).toEqual([
    [1, "method"],
    [2, "method"],
    [6, "status"],
    [10, "status"],
  ]);
});

it("uses names rather than positions and leaves incomplete metadata unrestricted", () => {
  const profile = structuredClone(schema);
  const lines = ["frontend f", "  http-request deny if { status 503 }"];
  const line = parseDocument(createDocument(lines.join("\n")))[1];
  const names = profile.semantic_groups.sample_checkpoints ?? [];
  names.reverse();
  profile.sample_fetches.status.contexts?.reverse();
  expect(sampleAvailability(profile, line)?.("status")).toBe(false);
  profile.sample_fetches.status.contexts = [];
  expect(sampleAvailability(profile, line)?.("status")).toBe(true);
  names.push("FE_HRQ_HDR");
  expect(sampleAvailability(profile, line)).toBeUndefined();
  delete profile.semantic_groups.sample_checkpoints;
  expect(sampleAvailability(profile, line)).toBeUndefined();
  expect(warnings(lines, profile)).toEqual([]);
});

it("filters fetch completions according to the containing HTTP rule", async () => {
  expect(await completionLabels("backend b\n  http-request set-header X %[sta", 1)).not.toContain(
    "status",
  );
  expect(await completionLabels("backend b\n  http-response set-header X %[sta", 1)).toContain(
    "status",
  );
});
