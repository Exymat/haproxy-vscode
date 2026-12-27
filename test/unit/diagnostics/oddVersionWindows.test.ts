/** Rule windows between two LTS releases, as reported by `haproxy -c` of each version. */
import { describe, expect, it } from "vitest";

import { computeDiagnostics } from "../../../src/diagnostics";
import { proxyNameCollisionSeverity } from "../../../src/diagnostics/proxyNameCollisionDiagnostics";
import type { HaproxySchema } from "../../../src/schema/types";
import { createDocument } from "../../helpers/document";
import { formatDiagnosticCode } from "../../helpers/diagnosticFormat";
import { loadSchemaBundle } from "../../helpers/schema";
import * as vscode from "vscode";

type Outcome = "error" | "warning" | "none";

/** Uses the nearest bundled LTS schema under another version, as only the window matters here. */
function outcome(version: string, base: string, code: string, text: string): Outcome {
  const bundle = loadSchemaBundle(base);
  const schema: HaproxySchema = { ...bundle.schema, version };
  const found = computeDiagnostics(createDocument(text), schema, {
    languageData: bundle.languageData,
    unusedSymbols: false,
  }).filter((diagnostic) => formatDiagnosticCode(diagnostic.code) === code);
  if (found.length === 0) {
    return "none";
  }
  return found[0].severity === vscode.DiagnosticSeverity.Error ? "error" : "warning";
}

const DUPLICATE_WITH_ID = "backend b\n    server a 127.0.0.1:1 id 1\n    server a 127.0.0.1:2 id 2";
const PROGRAM = "program x\n    command /bin/true";
const MAILERS = "mailers m\nbackend b\n    email-alert mailers m";
const RHTTP = "backend b\n    server a rhttp@";
const QUIC_SERVER = "backend b\n    server a quic4@127.0.0.1:443 ssl";
const UNUSED_FLAG = "global\n    expose-experimental-directives";

describe("rule windows between LTS releases", () => {
  it.each<[string, string, string, string, Outcome]>([
    ["2.4", "2.6", "removed-keyword", "global\n    nbproc 1", "none"],
    ["2.5", "2.6", "removed-keyword", "global\n    nbproc 1", "error"],
    ["2.4", "2.6", "removed-keyword", "global\n    tune.chksize 16384", "none"],
    ["2.5", "2.6", "removed-keyword", "global\n    tune.chksize 16384", "error"],
    ["2.4", "2.6", "removed-keyword", "listen l\n    grace 10s", "none"],
    ["2.5", "2.6", "removed-keyword", "listen l\n    grace 10s", "error"],
    ["2.4", "2.6", "removed-keyword", "defaults\n    clitimeout 5s", "error"],
    ["2.4", "2.6", "deprecated-keyword", "frontend f\n    bind-process 1", "none"],
    ["2.5", "2.6", "deprecated-keyword", "frontend f\n    bind-process 1", "warning"],
    ["2.5", "2.6", "removed-keyword", "frontend f\n    bind :80 process 1", "none"],
    ["2.7", "2.6", "removed-keyword", "frontend f\n    bind :80 process 1", "error"],
    ["2.8", "2.8", "experimental-keyword", RHTTP, "none"],
    ["2.9", "3.0", "experimental-keyword", RHTTP, "error"],
    ["2.9", "3.0", "duplicate-server", DUPLICATE_WITH_ID, "none"],
    ["3.1", "3.0", "duplicate-server", DUPLICATE_WITH_ID, "warning"],
    ["3.3", "3.4", "duplicate-server", DUPLICATE_WITH_ID, "error"],
    ["2.9", "3.0", "deprecated-program-section", PROGRAM, "none"],
    ["3.1", "3.2", "deprecated-program-section", PROGRAM, "error"],
    [
      "3.1",
      "3.2",
      "deprecated-program-section",
      `global\n    expose-deprecated-directives\n${PROGRAM}`,
      "none",
    ],
    [
      "3.3",
      "3.2",
      "deprecated-program-section",
      `global\n    expose-deprecated-directives\n${PROGRAM}`,
      "error",
    ],
    ["2.9", "3.0", "deprecated-mailers", MAILERS, "none"],
    ["3.1", "3.2", "deprecated-mailers", MAILERS, "warning"],
    ["3.1", "3.2", "empty-argument", 'frontend f\n    acl ok path ""', "none"],
    ["3.3", "3.2", "empty-argument", 'frontend f\n    acl ok path ""', "error"],
    ["3.2", "3.2", "experimental-keyword", QUIC_SERVER, "none"],
    ["3.3", "3.4", "experimental-keyword", QUIC_SERVER, "error"],
    ["3.2", "3.2", "unused-experimental-directives", UNUSED_FLAG, "none"],
    ["3.3", "3.4", "unused-experimental-directives", UNUSED_FLAG, "warning"],
    ["3.2", "3.2", "invalid-value", "global\n    tune.stick-counters 200", "none"],
    ["3.3", "3.4", "invalid-value", "global\n    tune.stick-counters 200", "error"],
    ["2.8", "2.8", "invalid-value", "global\n    tune.stick-counters -1", "error"],
    ["3.3", "3.4", "invalid-value", "global\n    tune.stick-counters -1", "error"],
    ["2.8", "2.8", "invalid-value", "global\n    tune.stick-counters 0", "none"],
    ["3.3", "3.4", "invalid-value", "global\n    tune.stick-counters 0", "none"],
    ["3.5", "3.4", "invalid-value", "global\n    tune.stick-counters 100", "none"],
    ["2.7", "2.6", "invalid-value", "global\n    tune.maxpollevents 1000001", "none"],
    ["2.8", "2.8", "invalid-value", "global\n    tune.maxpollevents 1000001", "error"],
    ["2.8r1", "2.8", "invalid-value", "global\n    tune.maxpollevents 1000001", "error"],
    ["2.9", "2.8", "invalid-value", "global\n    tune.maxpollevents 1000001", "none"],
    ["3.0", "3.0", "invalid-value", "global\n    tune.maxpollevents 1000001", "error"],
    ["3.0", "3.0", "invalid-value", "global\n    tune.maxpollevents 1000000", "none"],
  ])("%s (based on %s) reports %s for %j as %s", (version, base, code, text, expected) => {
    expect(outcome(version, base, code, text)).toBe(expected);
  });

  // This rule needs the workspace index, so only its version window is checked here.
  it.each([
    ["3.0", null],
    ["3.1", vscode.DiagnosticSeverity.Warning],
    ["3.3", vscode.DiagnosticSeverity.Error],
  ])("rates a frontend and backend sharing a name on %s", (version, severity) => {
    expect(proxyNameCollisionSeverity(version)).toBe(severity);
  });
});
