/** Typed facts attached to HAProxy diagnostics so quick fixes do not parse English messages. */

import type * as vscode from "vscode";

export interface MissingReferenceFacts {
  kind: "missing-reference";
  symbolKind: string;
  name: string;
}

export interface WrongContextFacts {
  kind: "wrong-context";
  keyword: string;
  mode: string;
  allowed: string[];
}

export interface RuleFlowFacts {
  kind: "unreachable-rule" | "misplaced-rule";
  relatedLine: number | null;
  stage: number | null;
  branchKey: string;
  reason: string;
}

export type HaproxyDiagnosticFacts = MissingReferenceFacts | WrongContextFacts | RuleFlowFacts;

const FACTS_KEY = Symbol("haproxyDiagnosticFacts");

interface DiagnosticWithFacts extends vscode.Diagnostic {
  [FACTS_KEY]?: HaproxyDiagnosticFacts;
}

export function setDiagnosticFacts(
  diagnostic: vscode.Diagnostic,
  facts: HaproxyDiagnosticFacts,
): vscode.Diagnostic {
  (diagnostic as DiagnosticWithFacts)[FACTS_KEY] = facts;
  return diagnostic;
}

export function diagnosticFacts(diagnostic: vscode.Diagnostic): HaproxyDiagnosticFacts | undefined {
  return (diagnostic as DiagnosticWithFacts)[FACTS_KEY];
}

export function missingReferenceFacts(
  diagnostic: vscode.Diagnostic,
): MissingReferenceFacts | undefined {
  const facts = diagnosticFacts(diagnostic);
  return facts?.kind === "missing-reference" ? facts : undefined;
}

export function wrongContextFacts(diagnostic: vscode.Diagnostic): WrongContextFacts | undefined {
  const facts = diagnosticFacts(diagnostic);
  return facts?.kind === "wrong-context" ? facts : undefined;
}

export function ruleFlowFacts(diagnostic: vscode.Diagnostic): RuleFlowFacts | undefined {
  const facts = diagnosticFacts(diagnostic);
  return facts?.kind === "unreachable-rule" || facts?.kind === "misplaced-rule" ? facts : undefined;
}
