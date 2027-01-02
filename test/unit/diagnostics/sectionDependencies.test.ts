import { describe, it, expect } from "vitest";
import { computeDiagnostics } from "../../../src/diagnostics";
import { provideCompletenessCodeActions } from "../../../src/diagnostics/codeActions/completenessFixes";
import { normalizeSchemaData } from "../../../src/schema/contract";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
import { setMockWorkspaceFile } from "../../helpers/vscode";
import { buildWorkspace, setupWorkspaceSymbolIndexTests } from "../workspaceSymbolIndex/helpers";

const { schema, languageData } = loadSchemaBundle("3.4");
const server = "server replica 127.0.0.1:80 ";
const legacy = structuredClone(schema);
delete legacy.validation_rules.check_dependencies;
const diagnostics = (content: string, profile = schema, uri = "file:///repo/backend.cfg") =>
  computeDiagnostics(createDocument(content, uri), profile, {
    missingReferences: false,
    unusedSymbols: false,
    languageData,
  });
const conflicts = (content: string) =>
  diagnostics(content).filter((d) => d.code === "conflicting-options");
function fixes(content: string, profile = schema) {
  const issues = diagnostics(content, profile).filter((d) => d.code === "unused-http-check");
  expect(issues).toHaveLength(1);
  return provideCompletenessCodeActions({
    document: createDocument(content),
    context: { diagnostics: issues, only: undefined, triggerKind: 1 },
    schema: profile,
    languageData,
    maxSymbolLines: 4000,
  });
}

describe("section dependencies", () => {
  setupWorkspaceSymbolIndexTests();
  it.each([
    "defaults\n default-server check\nbackend b\n " + server + "track p",
    "defaults d\n default-server check\nbackend b from d\n " + server + "track p",
    "defaults d\n default-server check\ndefaults child from d\nbackend b from child\n " +
      server +
      "track p",
    "listen l\n default-server check\n default-server weight 4\n server-template s 1 127.0.0.1:80 track p",
    "backend b\n default-server track p\n " + server + "check",
    "backend b\n default-server init-state up\n " + server + "track p",
    "backend b\n default-server track p\n " + server + "init-state down",
    "backend b\n default-server track p check\n " + server + "weight 2",
    "backend b\n default-server check\n " + server + "cookie track track p",
  ])("diagnoses an inherited conflict at the affected server in %s", (text) => {
    const issues = conflicts(text);
    expect(issues).toHaveLength(1);
    expect(issues[0].range.start.line).toBe(text.split("\n").length - 1);
    expect(issues[0].message).toContain("default-server");
  });
  it.each([
    "backend b\n " + server + "track p\n default-server check",
    "defaults\n default-server check\nbackend b\n default-server no-check\n " + server + "track p",
    "backend b\n default-server check\n " + server + "no-check track p",
    "backend b\n default-server check\n " + server + "cookie track",
    "backend b\n default-server track p\n " + server + "init-state none",
    "backend b\n default-server check\n " + server + "track",
    "backend b\n default-server track p\n " + server + "init-state invalid",
    "backend b\n default-server init-state up\n default-server init-state none\n " +
      server +
      "track p",
    "backend b\n default-server check\nbackend c\n " + server + "track p",
    "backend b\n.if 0\n default-server check\n.endif\n " + server + "track p",
    "defaults\n default-server check\nbackend b\n.if unknown\n default-server no-check\n.endif\n " +
      server +
      "track p",
    "backend b\n default-server check\n.if unknown\n " + server + "track p\n.endif",
    "backend b from missing\n " + server + "track p",
  ])("respects boundaries, overrides and incomplete values in %s", (text) =>
    expect(conflicts(text)).toEqual([]),
  );
  it("reports a local conflict once and keeps inherited options for the next server", () => {
    const issues = conflicts(
      "backend b\n default-server check\n " +
        server +
        "check track p\n server other 127.0.0.1:81 track p",
    );
    expect(issues.map((d) => d.range.start.line)).toEqual([2, 3]);
  });
  it("resolves both kinds of defaults from another workspace file", async () => {
    setMockWorkspaceFile(
      "file:///repo/defaults.cfg",
      "defaults base\n option httpchk\n default-server check",
    );
    const text = "backend b from base\n http-check send\n " + server + "track p";
    setMockWorkspaceFile("file:///repo/backend.cfg", text);
    await buildWorkspace();
    const codes = diagnostics(text).map((d) => d.code);
    expect(codes).toContain("conflicting-options");
    expect(codes).not.toContain("unused-http-check");
  });
  it.each([
    "backend b\n http-check send\n option httpchk",
    "backend b\n option httpchk\n http-check send\n option tcp-check",
    "backend b\n.if unknown\n option httpchk\n.endif\n http-check send",
    "defaults\n.if unknown\n option httpchk\n.endif\nbackend b\n http-check send",
    "backend b\n.if unknown\n http-check send\n.endif",
    "defaults\n http-check connect\nbackend b",
    "backend b\n http-check send-state\n http-check disable-on-404",
  ])("skips inactive or uncertain rule warnings in %s", (text) => {
    expect(diagnostics(text).map((d) => d.code)).not.toContain("unused-http-check");
  });
  it.each([
    "defaults\n option tcp-check\nbackend b\n http-check send",
    "backend b\n option redis-check\n http-check send",
    "backend b\n http-check send\n option tcp-check",
    "backend b\n http-check send\n no option httpchk",
  ])("does not silently change a selected protocol in %s", (text) =>
    expect(fixes(text)).toEqual([]),
  );
  it("keeps the upstream warning message for diagnostics without binary line numbers", () => {
    expect(
      diagnostics("backend b8\n tcp-check connect addr 0.0.0.1").find(
        (d) => d.code === "unused-tcp-check",
      )?.message,
    ).toBe(
      "backend 'b8' uses tcp-check rules without 'option tcp-check', so the rules are ignored.",
    );
  });
  it("checks a rule after an inherited protocol is overridden", () => {
    const text =
      "defaults\n option httpchk\nbackend b\n option tcp-check\n http-check send\n http-check expect status 200";
    expect(
      diagnostics(text)
        .filter((d) => d.code === "unused-http-check")
        .map((d) => d.range.start.line),
    ).toEqual([4]);
  });
  it("keeps the legacy check activation path working", () => {
    expect(
      diagnostics("defaults\n option httpchk\nbackend b\n http-check connect", legacy).map(
        (d) => d.code,
      ),
    ).not.toContain("unused-http-check");
    expect(
      diagnostics("backend b\n.if unknown\n no option httpchk\n.endif").map((d) => d.code),
    ).not.toContain("invalid-modifier");
  });
  it("ignores incomplete statement metadata and respects profile severity", () => {
    const profile = structuredClone(schema);
    const policy = profile.validation_rules.option_constraints?.server;
    if (!policy) throw new Error("Missing server policy");
    policy.rules[0].severity = "warning";
    const text = "backend b\n default-server check\n " + server + "track p";
    expect(diagnostics(text, profile).find((d) => d.code === "conflicting-options")?.severity).toBe(
      1,
    );
    const incomplete = structuredClone(profile);
    incomplete.statement_rules = incomplete.statement_rules.filter(
      (r) => r.keyword !== "default-server",
    );
    expect(diagnostics(text, incomplete).map((d) => d.code)).not.toContain("conflicting-options");
  });
  it("preserves old-pack quick fixes", () => {
    expect(fixes("backend b\n http-check connect\n no option httpchk", legacy)[0].title).toContain(
      "Enable",
    );
    expect(fixes("backend b\n http-check connect", legacy)[0].title).toContain("Insert");
  });
  it("rejects malformed dependencies", () => {
    const profile = structuredClone(schema);
    Object.assign(profile.validation_rules.check_dependencies ?? {}, { clear_pending: "never" });
    expect(() => normalizeSchemaData(profile)).toThrow("clear_pending");
    Object.assign(profile.validation_rules.check_dependencies ?? {}, {
      clear_pending: "all",
      requires: {},
    });
    expect(() => normalizeSchemaData(profile)).toThrow("requires");
    delete profile.validation_rules.check_dependencies;
    Object.assign(profile.validation_rules.option_constraints?.server ?? {}, {
      inherits_from: "other",
    });
    expect(() => normalizeSchemaData(profile)).toThrow("inherits_from");
  });
});
