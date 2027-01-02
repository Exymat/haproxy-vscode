import * as vscode from "vscode";
import { describe, it, expect } from "vitest";
import { computeDiagnostics } from "../../../src/diagnostics";
import { provideSignatureHelp } from "../../../src/signatureHelp";
import { normalizeSchemaData } from "../../../src/schema/contract";
import { createDocument } from "../../helpers/document";
import { bundle, completionLabels } from "../completion/helpers";

const { schema, languageData } = bundle;
const backend = "backend b\n  mode http\n";
function codes(content: string, profile = schema) {
  return computeDiagnostics(createDocument(content), profile, {
    languageData,
    unusedSymbols: false,
  }).map((d) => d.code);
}

describe("typed action arguments", () => {
  it.each([
    ["http-request set-header X-Flag if", []],
    ["http-request set-header if unless", []],
    ["http-request set-header X-Flag if unless TRUE", []],
    ['http-request add-header X-Flag "a b" if TRUE', []],
    ["http-request set-header X-Flag a b", ["extra-argument"]],
    ["http-request set-header", ["missing-argument"]],
    ["http-request set-var src", ["missing-argument"]],
    ["http-request set-var() src", ["missing-argument"]],
    ["http-request set-var(txn.client,ifnotset) src", []],
    ["http-request set-src status", ["sample-fetch-context"]],
    ["http-request strict-mode maybe", ["unknown-value"]],
    ["http-request strict-mode on unless FALSE", []],
    ['http-response set-status 200 reason "all good" if TRUE', []],
    ["http-response set-status 200 reason if TRUE", ["missing-argument"]],
    ["http-response set-status 200 reason", ["missing-argument"]],
    ["http-response set-status 1000", ["invalid-value"]],
    ["http-request wait-for-body time 1s use-large-buffer", []],
    ["http-request wait-for-body time 1s at-least 32k", []],
    ["http-request wait-for-body time forever", ["invalid-value"]],
    ["tcp-request content set-var(txn.foo)", ["missing-argument"]],
    ["http-request set-timeout client int(5000)", []],
    ["http-request set-timeout invalid 1s", ["unknown-value"]],
    ["http-request set-header X-Flag x if missing", ["missing-reference"]],
    ["http-request deny if { src 127.0.0.1 }", []],
  ] as [string, string[]][])("checks %s", (line, expected) =>
    expect(codes(backend + line)).toEqual(expected),
  );

  it("uses version-specific limits and skips substitutions", () => {
    const profile = structuredClone(schema);
    for (const variant of profile.keywords["tune.stick-counters"].variants ?? []) {
      const slot = variant.argument_model?.slots[0];
      if (slot) slot.maximum = 12;
    }
    expect(codes("global\n  tune.stick-counters 13", profile)).toEqual(["invalid-value"]);
    expect(codes('global\n  tune.stick-counters "$COUNT"')).toEqual([]);
    expect(codes("global\n  spread-checks 51")).toEqual(["invalid-value"]);
    expect(codes("global\n  tune.bufsize 16k")).toEqual([]);
    expect(codes("global\n  tune.bufsize 12mb")).toEqual(["invalid-value"]);
    expect(codes("defaults\n  timeout client 30seconds")).toContain("invalid-value");
    expect(codes("backend b\n  server s 127.0.0.1:80 check port 99999")).toContain("invalid-value");
    expect(codes("backend b\n  server s 127.0.0.1:80 check port 80 inter 2s")).not.toContain(
      "invalid-value",
    );
  });

  it("offers names, choices and fetches for the next argument only", async () => {
    const labels = (line: string) => completionLabels(backend + line, 2);
    expect(await labels("http-request set-header X-")).toContain("X-Forwarded-For");
    expect(await labels("http-response del-header ")).toContain("Set-Cookie");
    expect(await labels("http-request strict-mode ")).toEqual(["off", "on"]);
    expect(await labels("http-request set-header X-Test ok ")).toEqual(["if", "unless"]);
    expect(await labels("http-response set-status 200 ")).toContain("reason");
    expect(await labels("http-request set-var(txn.foo) ")).toContain("path");
    expect(await labels("http-request set-var(txn.foo) sta")).not.toContain("status");
    expect(await labels("http-response set-var(txn.foo) sta")).toContain("status");
    expect(await labels("http-request set-var(txn.foo) src,he")).toContain("hex");
    expect(await labels("http-request set-var(txn.foo) req.hdr(")).not.toContain("path");
    expect(await labels("http-request set-header X-Test ")).not.toContain("Host");
  });

  it("shows action signatures and accounts for inline arguments", () => {
    function help(line: string, column = line.length) {
      return provideSignatureHelp(
        createDocument(backend + line),
        new vscode.Position(2, column),
        schema,
        languageData,
        50,
      );
    }
    const header = help("http-request set-header Host ");
    expect(header?.signatures[0].label).toBe("http-request set-header <name> <fmt>");
    expect(header?.activeParameter).toBe(1);
    expect(help("http-request set-var(txn.foo) ")?.activeParameter).toBe(1);
    expect(help("http-request set-var(txn.foo) ", 24)?.activeParameter).toBe(0);
    expect(help("http-response set-status 204 reason ")?.activeParameter).toBe(2);
    expect(help("http-request wait-for-body time 2s use-large-buffer")?.activeParameter).toBe(4);
  });

  it("ignores absent models and rejects malformed action contracts", () => {
    const profile = structuredClone(schema);
    delete profile.validation_rules.action_grammars;
    delete profile.validation_rules.action_arguments;
    expect(codes(backend + "http-request set-header X", profile)).toEqual([]);
    expect(() => normalizeSchemaData(profile)).not.toThrow();
    profile.validation_rules.action_arguments = {
      bad: { signature: "bad", min_args: 1, max_args: 0, slots: [], supports_condition: true },
    };
    expect(() => normalizeSchemaData(profile)).toThrow("action_arguments.bad");
    const bad = profile.validation_rules.action_arguments.bad;
    bad.min_args = 0;
    bad.max_args = 1;
    bad.slots = [{ optional: true, requires_value: true, enum: ["reason"] }];
    expect(() => normalizeSchemaData(profile)).toThrow("action_arguments.bad");
  });
});
