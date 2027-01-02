import { describe, it, expect } from "vitest";
import * as vscode from "vscode";
import { computeDiagnostics } from "../../../src/diagnostics";
import { normalizeSchemaData } from "../../../src/schema/contract";
import { createDocument } from "../../helpers/document";
import { bundle, completionLabels } from "../completion/helpers";
import { hoverMarkdown } from "../hover/helpers";
import { canAddOption } from "../../../src/language/optionConstraints";

const { schema, languageData } = bundle;
const server = "backend b\n  timeout connect 1s\n  timeout server 1s\n  server s 127.0.0.1:80 ";
const cookie = "backend b\n  mode http\n  cookie SID ";
const diagnostics = (text: string, profile = schema) =>
  computeDiagnostics(createDocument(text), profile, { languageData, unusedSymbols: false });

describe("same-line option constraints", () => {
  it.each([
    [cookie + "preserve", "preserve", "missing-required-option"],
    [cookie + "rewrite insert", "insert", "conflicting-options"],
    [cookie + "indirect rewrite", "rewrite", "conflicting-options"],
    [cookie + "prefix insert", "insert", "conflicting-options"],
    [cookie + "attr", "attr", "missing-argument"],
    [server + "check track backend/primary", "track", "conflicting-options"],
    [server + "track primary init-state down", "init-state", "conflicting-options"],
    [server + "init-state down track primary", "track", "conflicting-options"],
    [server + "track primary check no-check check", "check", "conflicting-options"],
  ])("highlights the responsible modifier in %s", (text, token, code) => {
    const d = diagnostics(text).find((d) => d.code === code);
    expect(d?.severity).toBe(vscode.DiagnosticSeverity.Error);
    expect(d?.range.start.character).toBe(text.split("\n").at(-1)?.lastIndexOf(token));
  });
  it.each([
    cookie + "insert insert preserve",
    cookie + "rewrite attr indirect",
    cookie + "domain preserve attr insert",
    cookie + 'attr "rewrite" insert',
    cookie + "preserve indirect prefix",
    cookie.replace("SID", "preserve") + "rewrite",
    server + "track check",
    server + "track primary cookie check",
    server + "check cookie track",
    server + "track primary no-check",
    server + "check no-check track primary",
    server + "init-state none track primary",
    "backend b\n  default-server check track primary",
    "backend b\n  mode http\n  .if 0\n  cookie SID preserve\n  .endif",
  ])("respects option boundaries and overrides in %s", (text) =>
    expect(diagnostics(text).map((d) => d.code)).toEqual([]),
  );

  it("leaves incomplete option values to syntax validation", () => {
    expect(diagnostics(server + "check track").map((d) => d.code)).toEqual(["missing-argument"]);
    expect(diagnostics(server + "track primary init-state xyz").map((d) => d.code)).toEqual([
      "unknown-value",
    ]);
  });
  it("filters cookie modes without imposing a fixed order", async () => {
    expect(await completionLabels(cookie + "preserve ", 2)).toEqual(
      expect.arrayContaining(["insert", "indirect"]),
    );
    expect(await completionLabels(cookie + "rewrite ", 2)).not.toContain("preserve");
    expect(await completionLabels(cookie + "insert ", 2)).not.toContain("prefix");
    expect(await completionLabels(cookie + "attr ", 2)).toEqual([]);
    expect(await completionLabels(cookie + "attr rewrite ins", 2)).toEqual(["insert"]);
  });
  it("filters server options after completed values", async () => {
    const check = await completionLabels(server + "check ", 3);
    expect(check).toContain("no-check");
    expect(await completionLabels(server + "verify bogus check tr", 3)).not.toContain("track");
    expect(diagnostics(server + "source 127.0.0.1 check track primary").map((d) => d.code)).toEqual(
      ["conflicting-options"],
    );
    expect(check).not.toContain("track");
    const track = await completionLabels(server + "track primary ", 3);
    expect(track).toContain("weight");
    expect(track).not.toContain("check");
    expect(await completionLabels(server + "track primary init-state ", 3)).toEqual(["none"]);
    expect(await completionLabels(server + "init-state none tr", 3)).toContain("track");
    expect(await completionLabels(server + "init-state up tr", 3)).not.toContain("track");
    expect(await completionLabels(server + "check no-check tr", 3)).toContain("track");
    expect(await completionLabels(server + "cookie check tr", 3)).toContain("track");
  });
  it("shows relevant requirements on hover", () => {
    expect(hoverMarkdown(server + "cookie check", 3, 32, "3.4")).not.toContain("health checks");
    expect(hoverMarkdown(cookie + "preserve", 2, 15, "3.4")).toContain("requires");
    expect(hoverMarkdown(server + "track primary", 3, 26, "3.4")).toContain("health checks");
  });
  it("accepts profiles without constraints", () => {
    const legacy = structuredClone(schema);
    delete legacy.validation_rules.option_constraints;
    expect(diagnostics(cookie + "preserve", normalizeSchemaData(legacy))).toEqual([]);
    expect(diagnostics(server + "check track primary", legacy)).toEqual([]);
  });
  it("uses the supplied rule and severity", () => {
    const profile = structuredClone(schema);
    const policy = profile.validation_rules.option_constraints?.cookie;
    if (!policy) throw new Error("Missing cookie policy");
    policy.rules.push({
      kind: "requires_all",
      options: ["secure", "insert", "httponly"],
      severity: "warning",
      message: "Both modifiers required",
    });
    expect(diagnostics(cookie + "secure insert", profile)[0]).toMatchObject({
      severity: vscode.DiagnosticSeverity.Warning,
      message: "Both modifiers required",
    });
    expect(diagnostics(cookie + "secure insert httponly", profile)).toEqual([]);
    expect(canAddOption(policy, new Map([["rewrite", 2]]), "secure")).toBe(true);
    policy.rules[policy.rules.length - 1].severity = "error";
    expect(canAddOption(policy, new Map([["rewrite", 2]]), "secure")).toBe(false);
  });
  it.each([
    { kind: "unknown" },
    { kind: ["requires_any"] },
    { options: ["check"] },
    { options: ["a", "a"] },
    { options: ["a", "bad option"] },
    { severity: "info" },
    { message: 42 },
  ])("rejects malformed option constraints %j", (bad) => {
    const copy = structuredClone(schema);
    Object.assign(copy.validation_rules.option_constraints?.cookie.rules[0] ?? {}, bad);
    expect(() => normalizeSchemaData(copy)).toThrow("option_constraints");
  });
  it("rejects a missing rules list", () => {
    const copy = structuredClone(schema);
    Object.assign(copy.validation_rules.option_constraints?.cookie ?? {}, { rules: null });
    expect(() => normalizeSchemaData(copy)).toThrow("option_constraints");
  });
});
