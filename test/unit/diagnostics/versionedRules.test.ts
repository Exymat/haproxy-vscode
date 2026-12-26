import { describe, expect, it } from "vitest";

import { versionedCodeActionsOutsideSupport } from "../../../src/diagnostics/codeActions";
import { DiagnosticContext } from "../../../src/diagnostics/diagnosticContext";
import {
  compareHaproxyVersions,
  rangeMatchesAnyVersion,
  versionInRange,
} from "../../../src/diagnostics/haproxyVersion";
import {
  VERSIONED_RULES,
  runDocumentVersionedRules,
  runLineVersionedRules,
  runWorkspaceVersionedRules,
  versionedRulesOutsideSupport,
} from "../../../src/diagnostics/versionedRules";
import {
  HAPEE_SCHEMA_VERSIONS,
  schemaArtifactId,
  SUPPORTED_HAPROXY_VERSIONS,
} from "../../../src/extension/version";
import { runDiagnostics } from "../../helpers/diagnostics";
import { createDocument } from "../../helpers/document";
import { parseDocument } from "../../helpers/parse";
import { loadSchema, loadSchemaBundle } from "../../helpers/schema";

const supportedArtifacts = [
  ...SUPPORTED_HAPROXY_VERSIONS,
  ...HAPEE_SCHEMA_VERSIONS.map((version) => schemaArtifactId(version, "hapee")),
];

describe("HAProxy version ranges", () => {
  it("compares parseable versions and rejects incomplete ranges", () => {
    expect(compareHaproxyVersions("2.6", "3.0")).toBeLessThan(0);
    expect(compareHaproxyVersions("3.4", "3.2")).toBeGreaterThan(0);
    expect(compareHaproxyVersions("3.2r1", "3.2")).toBe(0);
    expect(compareHaproxyVersions("nope", "3.2")).toBeNull();
    expect(compareHaproxyVersions("3.2", "nope")).toBeNull();

    expect(versionInRange("3.2r1", { from: "3.2", until: "3.4" })).toBe(true);
    expect(versionInRange("2.6", { from: "2.8" })).toBe(false);
    expect(versionInRange("3.4", { until: "3.2" })).toBe(false);
    expect(versionInRange("3.2r1", { before: "3.3" })).toBe(true);
    expect(versionInRange("3.3r1", { before: "3.3" })).toBe(false);
    expect(versionInRange("3.10", { before: "3.4" })).toBe(false);
    expect(versionInRange("3.2", { before: "bad" })).toBe(false);
    expect(versionInRange("nope", { from: "3.2" })).toBe(false);
    expect(versionInRange("3.2", { from: "nope" })).toBe(false);
    expect(versionInRange("3.2", { until: "nope" })).toBe(false);
    expect(versionInRange("3.4", {})).toBe(true);

    expect(rangeMatchesAnyVersion({ from: "2.6", until: "2.6" }, ["2.8", "3.4"])).toBe(false);
    expect(rangeMatchesAnyVersion({ from: "2.8" }, ["2.6", "2.8"])).toBe(true);
  });
});

describe("versioned diagnostic rules", () => {
  it("registers every custom rule against at least one supported version", () => {
    expect(VERSIONED_RULES.length).toBeGreaterThan(0);
    expect(versionedRulesOutsideSupport(supportedArtifacts)).toEqual([]);
    expect(versionedCodeActionsOutsideSupport(supportedArtifacts)).toEqual([]);
    expect(versionedRulesOutsideSupport(["3.4"])).toContain("bind-process-deprecated");
  });

  it("reports retiring exceptions separately from their ongoing diagnostics", () => {
    const remaining = ["3.4", "3.4r1", "3.10"];
    const expired = versionedRulesOutsideSupport(remaining);
    expect(expired).toEqual(
      expect.arrayContaining([
        "dynamic-use-backend-stops-switching",
        "duplicate-server-explicit-id-allowed",
        "duplicate-server-explicit-id-warning",
        "dynamic-server-enabled-warning",
        "empty-argument-warning",
        "mailers-native-deprecation",
        "program-section-expose-deprecated",
        "proxy-name-collision-warning",
        "experimental-rhttp-guard",
        "experimental-acme-guard",
        "experimental-quic-server-guard",
      ]),
    );
    for (const id of [
      "duplicate-servers",
      "dynamic-server-enabled",
      "empty-arguments",
      "mailers",
      "program-section",
      "proxy-name-collisions",
      "experimental-keywords",
    ]) {
      expect(expired).not.toContain(id);
    }
    expect(versionedCodeActionsOutsideSupport(remaining)).toContain("expose-deprecated-directives");
    expect(versionedCodeActionsOutsideSupport(["3.2r1", ...remaining])).not.toContain(
      "expose-deprecated-directives",
    );
  });

  it("keeps a legacy exception while either edition still needs it", () => {
    const supported = ["2.8r1", "3.0", "3.2r1", "3.4"];
    expect(versionedRulesOutsideSupport(supported)).toEqual(["bind-process-deprecated"]);
    const after28 = versionedRulesOutsideSupport(["3.0", "3.2r1", "3.4"]);
    expect(after28).toContain("dynamic-server-enabled-warning");
    expect(after28).toContain("experimental-rhttp-guard");
    expect(after28).not.toContain("experimental-acme-guard");
    expect(after28).not.toContain("empty-argument-warning");
    const after30 = versionedRulesOutsideSupport(["3.2r1", "3.4"]);
    expect(after30).toContain("duplicate-server-explicit-id-allowed");
    expect(after30).toContain("experimental-acme-guard");
    expect(after30).not.toContain("duplicate-server-explicit-id-warning");
    expect(after30).not.toContain("experimental-quic-server-guard");
  });

  it("skips rules whose version window does not match the schema", () => {
    const bundle = loadSchemaBundle("2.6");
    const document = createDocument("frontend web\n    bind :80 process 1");
    const ctx = new DiagnosticContext(document, bundle.schema, {
      languageData: bundle.languageData,
    });
    const line = parseDocument(document, "2.6")[1];
    const memo = ctx.getLineMemo(line);

    expect(runLineVersionedRules("line-early", ctx, line, memo)).toEqual([]);
    expect(runLineVersionedRules("line", ctx, line, memo)).toEqual([]);
    expect(
      runDocumentVersionedRules(document, ctx.parsed, bundle.schema, bundle.languageData),
    ).toEqual([]);
    expect(runWorkspaceVersionedRules(document, null, bundle.schema)).toEqual([]);
  });

  it("skips every registered rule when the schema version cannot be parsed", () => {
    const bundle = loadSchemaBundle("3.4");
    const schema = { ...bundle.schema, version: "nope" };
    const document = createDocument(
      "global\n    nbproc 2\nfrontend web\n    bind :80\nprogram checker",
    );
    const ctx = new DiagnosticContext(document, schema, { languageData: bundle.languageData });
    const keywordLine = parseDocument(document, "3.4")[1];
    const headerLine = parseDocument(document, "3.4")[4];

    expect(
      runLineVersionedRules("line-early", ctx, keywordLine, ctx.getLineMemo(keywordLine)),
    ).toEqual([]);
    expect(runLineVersionedRules("section", ctx, headerLine, undefined)).toEqual([]);
    expect(runDocumentVersionedRules(document, ctx.parsed, schema, bundle.languageData)).toEqual(
      [],
    );
    expect(runWorkspaceVersionedRules(document, null, schema)).toEqual([]);
  });
});

describe("dynamic use_backend switching", () => {
  it.each(supportedArtifacts)("accounts for disabled runtime targets on %s", (version) => {
    const config = [
      "frontend web",
      "    default_backend fallback",
      "    use_backend %[req.hdr(host)]",
      "    use_backend other if HTTP",
      "backend offline",
      "    disabled",
      "backend fallback",
      "backend other",
    ].join("\n");
    const schema = loadSchema(version);
    const unreachable = runDiagnostics(createDocument(config), schema).filter(
      (entry) => entry.code === "unreachable-rule",
    );
    expect(unreachable.map((entry) => entry.range.start.line)).toEqual(
      versionInRange(schema.version, { before: "3.4" }) ? [3] : [],
    );
  });

  it.each(supportedArtifacts)("ends switching after a matching runtime name on %s", (version) => {
    const config = [
      "frontend web",
      "    mode http",
      "    default_backend fallback",
      "    use_backend %[req.hdr(host)]",
      "    use_backend other if HTTP",
      "backend fallback",
      "    mode http",
    ].join("\n");
    const diagnostics = runDiagnostics(createDocument(config), loadSchema(version));
    const unreachable = diagnostics.filter((entry) => entry.code === "unreachable-rule");
    expect(unreachable.map((entry) => entry.range.start.line)).toEqual([4]);
  });
});
