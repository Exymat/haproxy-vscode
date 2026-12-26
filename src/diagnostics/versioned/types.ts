/** Shared types for custom HAProxy rules that apply to a version window. */

import * as vscode from "vscode";

import { DiagnosticContext, LineDiagnosticMemo } from "../diagnosticContext";
import { HaproxyVersionRange } from "../haproxyVersion";
import { HaproxyLanguageData } from "../../language/languageData";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import type { WorkspaceSymbolIndex } from "../../symbolIndex";

export type LineVersionedScope = "line-early" | "line" | "section";
export type VersionedRuleScope = LineVersionedScope | "document" | "workspace" | "rule-flow";

interface VersionedRuleBase {
  id: string;
  codes: readonly string[];
  appliesTo: HaproxyVersionRange;
}

export interface LineVersionedRule extends VersionedRuleBase {
  scopes: readonly LineVersionedScope[];
  run: (
    ctx: DiagnosticContext,
    line: ParsedLine,
    memo: LineDiagnosticMemo | undefined,
  ) => vscode.Diagnostic[];
}

export interface DocumentVersionedRule extends VersionedRuleBase {
  scope: "document";
  run: (
    document: vscode.TextDocument,
    parsed: ParsedLine[],
    schema: HaproxySchema,
    languageData: HaproxyLanguageData | undefined,
  ) => vscode.Diagnostic[];
}

export interface WorkspaceVersionedRule extends VersionedRuleBase {
  scope: "workspace";
  run: (
    document: vscode.TextDocument,
    workspaceIndex: WorkspaceSymbolIndex | null,
    schema: HaproxySchema,
  ) => vscode.Diagnostic[];
}

export interface RuleFlowVersionedRule extends VersionedRuleBase {
  scope: "rule-flow";
  stopsRuleset: (rule: { ruleset: string; targetName: string | null }) => boolean;
}

export type VersionedRule =
  LineVersionedRule | DocumentVersionedRule | WorkspaceVersionedRule | RuleFlowVersionedRule;
