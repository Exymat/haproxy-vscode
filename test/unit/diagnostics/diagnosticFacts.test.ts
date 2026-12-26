import { describe, expect, it } from "vitest";
import * as vscode from "vscode";

import {
  diagnosticFacts,
  missingReferenceFacts,
  ruleFlowFacts,
  setDiagnosticFacts,
  wrongContextFacts,
} from "../../../src/diagnostics/diagnosticFacts";
import { provideMissingAclStubCodeActions } from "../../../src/diagnostics/codeActions/aclFixes";
import { provideModeHttpCodeActions } from "../../../src/diagnostics/codeActions/modeHttp";
import { computeDiagnostics } from "../../../src/diagnostics";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";

describe("diagnostic facts", () => {
  it("lets ACL and mode fixes survive a wording-only message change", () => {
    const bundle = loadSchemaBundle("3.4");
    const missing = createDocument("frontend web\n    http-request deny if allowed");
    const missingDiagnostics = computeDiagnostics(missing, bundle.schema, {
      languageData: bundle.languageData,
    });
    const missingAcl = missingDiagnostics.find(
      (diagnostic) => diagnostic.code === "missing-reference",
    );
    expect(missingAcl).toBeDefined();
    if (!missingAcl) {
      throw new Error("expected missing ACL diagnostic");
    }
    missingAcl.message = "rewritten missing ACL wording";
    expect(missingReferenceFacts(missingAcl)?.name).toBe("allowed");
    const stubActions = provideMissingAclStubCodeActions({
      document: missing,
      context: { diagnostics: missingDiagnostics, only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(stubActions.some((action) => action.title === "Create ACL 'allowed' stub")).toBe(true);
    expect(stubActions[0]?.isPreferred).toBeFalsy();

    const tcp = createDocument("frontend web\n    mode tcp\n    http-request deny");
    const tcpDiagnostics = computeDiagnostics(tcp, bundle.schema, {
      languageData: bundle.languageData,
    });
    const wrong = tcpDiagnostics.find((diagnostic) => diagnostic.code === "wrong-context");
    expect(wrong).toBeDefined();
    if (!wrong) {
      throw new Error("expected wrong-context diagnostic");
    }
    wrong.message = "rewritten mode wording";
    expect(wrongContextFacts(wrong)?.allowed.map((value) => value.toLowerCase())).toContain("http");
    const modeActions = provideModeHttpCodeActions({
      document: tcp,
      context: { diagnostics: tcpDiagnostics, only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(modeActions.length).toBeGreaterThan(0);
    expect(modeActions.every((action) => !action.isPreferred)).toBe(true);

    const bare = createDocument("http-request deny");
    const bareDiagnostic = new vscode.Diagnostic(
      new vscode.Range(0, 0, 0, 12),
      "'http-request' is not supported in mode 'tcp' (allowed in: http)",
      vscode.DiagnosticSeverity.Warning,
    );
    bareDiagnostic.source = "haproxy";
    bareDiagnostic.code = "wrong-context";
    expect(
      provideModeHttpCodeActions({
        document: bare,
        context: { diagnostics: [bareDiagnostic], only: undefined, triggerKind: 1 },
        schema: bundle.schema,
        languageData: bundle.languageData,
        maxSymbolLines: 4000,
      }),
    ).toEqual([]);

    const unindented = createDocument("frontend web\nhttp-request deny");
    const unindentedDiagnostic = new vscode.Diagnostic(
      new vscode.Range(1, 0, 1, 16),
      "'http-request' is not supported in mode 'tcp' (allowed in: http)",
      vscode.DiagnosticSeverity.Warning,
    );
    unindentedDiagnostic.source = "haproxy";
    unindentedDiagnostic.code = "wrong-context";
    const unindentedActions = provideModeHttpCodeActions({
      document: unindented,
      context: { diagnostics: [unindentedDiagnostic], only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(unindentedActions.map((action) => action.title)).toContain("Insert 'mode http'");
  });

  it("stores and reads typed diagnostic facts", () => {
    const diagnostic = new vscode.Diagnostic(new vscode.Range(0, 0, 0, 1), "x");
    expect(diagnosticFacts(diagnostic)).toBeUndefined();
    setDiagnosticFacts(diagnostic, {
      kind: "misplaced-rule",
      relatedLine: 2,
      stage: 6,
      branchKey: "",
      reason: "misplaced",
    });
    expect(ruleFlowFacts(diagnostic)?.relatedLine).toBe(2);
    setDiagnosticFacts(diagnostic, {
      kind: "unreachable-rule",
      relatedLine: 1,
      stage: 8,
      branchKey: "if",
      reason: "unreachable",
    });
    expect(ruleFlowFacts(diagnostic)?.kind).toBe("unreachable-rule");
    setDiagnosticFacts(diagnostic, {
      kind: "wrong-context",
      keyword: "http-request",
      mode: "tcp",
      allowed: ["http"],
    });
    expect(ruleFlowFacts(diagnostic)).toBeUndefined();
    expect(missingReferenceFacts(diagnostic)).toBeUndefined();
    expect(wrongContextFacts(diagnostic)?.keyword).toBe("http-request");
  });
});
