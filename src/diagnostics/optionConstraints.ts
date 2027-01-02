import * as vscode from "vscode";
import { constraintViolation, effectiveOptions, OptionUse } from "../language/optionConstraints";
import type { ParsedLine } from "../parser";
import type { OptionConstraints } from "../schema/metadata.generated";
import { makeLineDiagnostic } from "./diagnosticUtils";

export function optionConstraintDiagnostics(
  line: ParsedLine,
  policy: OptionConstraints,
  uses: OptionUse[],
): vscode.Diagnostic[] {
  const active = effectiveOptions(policy, uses);
  const diagnostics: vscode.Diagnostic[] = [];
  for (const rule of policy.rules) {
    const index = constraintViolation(rule, active);
    if (index === undefined) continue;
    diagnostics.push(
      makeLineDiagnostic(
        line,
        index,
        rule.message,
        rule.kind.startsWith("requires_") ? "missing-required-option" : "conflicting-options",
        rule.severity === "error"
          ? vscode.DiagnosticSeverity.Error
          : vscode.DiagnosticSeverity.Warning,
      ),
    );
  }
  return diagnostics;
}
