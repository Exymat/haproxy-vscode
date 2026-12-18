import { describe, expect, it } from "vitest";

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
import { createDocument } from "../../helpers/document";
import { parseDocument } from "../../helpers/parse";
import { loadSchemaBundle, SUPPORTED_VERSIONS } from "../../helpers/schema";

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
    expect(versionedRulesOutsideSupport(SUPPORTED_VERSIONS)).toEqual([]);
    expect(versionedRulesOutsideSupport(["3.4"])).toContain("bind-process-deprecated");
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
