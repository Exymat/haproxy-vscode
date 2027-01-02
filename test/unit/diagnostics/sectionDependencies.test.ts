import { describe, it, expect } from "vitest";
import { provideInheritedCheckFix } from "../../../src/diagnostics/codeActions/inheritedCheck";
import { computeDiagnostics } from "../../../src/diagnostics";
import { provideCompletenessCodeActions } from "../../../src/diagnostics/codeActions/completenessFixes";
import { normalizeSchemaData } from "../../../src/schema/contract";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
import { setMockWorkspaceFile } from "../../helpers/vscode";
import { buildWorkspace, setupWorkspaceSymbolIndexTests } from "../workspaceSymbolIndex/helpers";

import { completionLabels } from "../completion/helpers";
import { hoverMarkdown } from "../hover/helpers";
import { getDocumentAnalysis } from "../../../src/parser/documentAnalysis";
import { dependenciesAt } from "../../../src/parser/inheritedSettings";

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
    const related = conflicts(text)[0]?.relatedInformation?.[0];
    expect(related?.location.uri.toString()).toContain("defaults.cfg");
    expect(related?.location.range.start.line).toBe(2);
    expect(related?.message).toContain("defaults 'base'");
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
  it("uses the applicable defaults at the cursor", async () => {
    const base = "defaults d\n default-server check\nbackend b from d\n " + server;
    expect(await completionLabels(base + "tr", 3)).not.toContain("track");
    expect(await completionLabels(base + "no-check tr", 3)).toContain("track");
    expect(await completionLabels(base + "no", 3)).toContain("no-check");
    expect(
      await completionLabels("backend b\n " + server + "tr\n default-server check", 1),
    ).toContain("track");
    expect(
      await completionLabels("backend b\n default-server check\n " + server + "tr", 2),
    ).not.toContain("track");
    expect(
      await completionLabels(
        "backend b\n.if 0\n default-server check\n.endif\n " + server + "tr",
        4,
      ),
    ).toContain("track");
    expect(await completionLabels("backend b from unknown\n " + server + "tr", 1)).toContain(
      "track",
    );
  });
  it("links inherited and local check settings from a section hover", () => {
    const text =
      "defaults web\n option httpchk\n default-server check\nbackend b from web\n default-server init-state up\nbackend c";
    const md = hoverMarkdown(text, 3, 2, "3.4").replaceAll("\\-", "-");
    expect(md).toContain("option httpchk");
    expect(md).toContain("default-server check");
    expect(md).toContain("defaults web, line 3");
    expect(md).toContain("default-server init-state up");
    expect(md).toContain("backend b, line 5");
    expect(md).toContain("command:vscode.open");
    expect(
      hoverMarkdown(text.replace("backend b", "frontend b"), 3, 2, "3.4").replaceAll("\\-", "-"),
    ).not.toContain("default-server check");
    expect(
      hoverMarkdown("backend x\n.if unknown\n option httpchk\n.endif", 0, 2, "3.4"),
    ).not.toContain("option httpchk");
  });
  it("resolves uncertain and inactive branches at a server", () => {
    const document = createDocument(
      "backend b\n.if 0\nbackend ignored\n.endif\n.if unknown\n " + server + "check\n.endif",
    );
    expect(dependenciesAt(document.uri, getDocumentAnalysis(document, schema), 5, null).size).toBe(
      0,
    );
  });
  it("does not activate one of two competing rule families", () => {
    const text = "backend b\n http-check send\n tcp-check connect";
    expect(fixes(text)).toEqual([]);
    expect(
      diagnostics(text).filter((d) => d.message.includes("Choose one check protocol")),
    ).toHaveLength(2);
  });
  it.each([
    ["http-check send hdr X foo hdr Y", "missing-argument"],
    ["http-check send hdr X meth", "unused-http-check"],
    ["http-check send hdr X addr", "unused-http-check"],
    ["http-check send meth", "missing-argument"],
    ["tcp-check connect addr", "missing-argument"],
    ["http-check expect status", "missing-argument"],
    ["tcp-check expect custom", "unused-tcp-check"],
    ["http-check send-state", ""],
  ])("separates syntax and activation for %s", (line, code) => {
    expect(diagnostics("backend b\n " + line).map((d) => d.code)).toEqual(code ? [code] : []);
  });
  it.each([
    ["default-server agent-check", "weight 10", true],
    ["default-server agent-check", "no-agent-check", false],
    ["default-server agent-port 9000", "agent-check port 0", false],
    ["default-server port 9000", "agent-port 0 agent-check", true],
    ["default-server agent-check", "port 9001", false],
    [".if unknown\n default-server agent-port 9000\n.endif", "agent-check", false],
    [".if unknown\n default-server agent-port 9000\n.endif", "agent-check port 0", false],
    [".if unknown\n default-server port 9000\n.endif", "agent-check", false],
    [".if unknown\n default-server port 9000\n.endif", "agent-check agent-port 0", true],
    ["default-server agent-port 0", "agent-check port 9000", true],
  ])("handles inherited agent settings %s and %s", (settings, options, missing) => {
    const text = "backend b\n " + settings + "\n " + server + options;
    const issues = diagnostics(text).filter((d) => d.code === "missing-required-option");
    expect(issues.length).toBe(missing ? 1 : 0);
  });
  it("skips a check override without a schema or a matching diagnostic", () => {
    const content = "backend b\n http-check send";
    const ctx = {
      document: createDocument(content),
      context: { diagnostics: diagnostics(content), only: undefined, triggerKind: 1 },
      maxSymbolLines: 4000,
    };
    expect(provideInheritedCheckFix(ctx)).toEqual([]);
    expect(provideInheritedCheckFix({ ...ctx, schema })).toEqual([]);
  });
  it("leaves unmodeled connect options alone with an older schema", () => {
    const old = structuredClone(schema);
    const model = old.keywords["tcp-check connect"].argument_model;
    if (!model) throw new Error("Missing connect model");
    model.slots = [];
    expect(diagnostics("backend b\n option tcp-check\n tcp-check connect ssl", old)).toEqual([]);
  });
  it("keeps older selectors compatible", () => {
    const old = structuredClone(schema);
    if (old.validation_rules.check_dependencies)
      delete old.validation_rules.check_dependencies.forbidden_modifiers;
    expect(diagnostics("backend b\n no option tcp-check", old)[0].code).toBe("invalid-modifier");
  });
  it("rejects malformed dependencies", () => {
    const profile = structuredClone(schema);
    Object.assign(profile.validation_rules.check_dependencies ?? {}, {
      forbidden_modifiers: ["option"],
    });
    expect(() => normalizeSchemaData(profile)).toThrow("forbidden_modifiers");
    Object.assign(profile.validation_rules.check_dependencies ?? {}, {
      forbidden_modifiers: ["no"],
      clear_pending: "never",
    });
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
