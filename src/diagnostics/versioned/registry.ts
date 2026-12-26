/** Collects and runs custom HAProxy rules for a version window. */

import * as vscode from "vscode";

import { DiagnosticContext, LineDiagnosticMemo } from "../diagnosticContext";
import { rangeMatchesAnyVersion, versionInRange } from "../haproxyVersion";
import { HaproxyLanguageData } from "../../language/languageData";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import type { WorkspaceSymbolIndex } from "../../symbolIndex";
import { bindProcessDeprecatedRule } from "./bindProcessDeprecated";
import { bindProcessOptionRule } from "./bindProcessOption";
import { COMPATIBILITY_WINDOWS } from "./compatibility";
import { duplicateServersRule } from "./duplicateServers";
import { dynamicServerEnabledRule } from "./dynamicServerEnabled";
import { emptyArgumentsRule } from "./emptyArguments";
import { experimentalKeywordsRule } from "./experimentalKeywords";
import { leftoverRemovedKeywordsRule } from "./leftoverRemovedKeywords";
import { mailersRule } from "./mailers";
import { programSectionRule } from "./programSection";
import { proxyNameCollisionsRule } from "./proxyNameCollisions";
import { RULE_FLOW_OVERRIDES } from "./ruleFlow";
import type {
  DocumentVersionedRule,
  LineVersionedRule,
  LineVersionedScope,
  VersionedRule,
  WorkspaceVersionedRule,
} from "./types";
import { unusedExperimentalFlagRule } from "./unusedExperimentalFlag";
import { valueCapsRule } from "./valueCaps";

export type {
  DocumentVersionedRule,
  LineVersionedRule,
  LineVersionedScope,
  RuleFlowVersionedRule,
  VersionedRule,
  VersionedRuleScope,
  WorkspaceVersionedRule,
} from "./types";

export const VERSIONED_RULES: readonly VersionedRule[] = [
  leftoverRemovedKeywordsRule,
  bindProcessDeprecatedRule,
  bindProcessOptionRule,
  emptyArgumentsRule,
  dynamicServerEnabledRule,
  valueCapsRule,
  experimentalKeywordsRule,
  programSectionRule,
  duplicateServersRule,
  mailersRule,
  unusedExperimentalFlagRule,
  proxyNameCollisionsRule,
  ...RULE_FLOW_OVERRIDES,
];

function isLineRule(rule: VersionedRule): rule is LineVersionedRule {
  return "scopes" in rule;
}

function isDocumentRule(rule: VersionedRule): rule is DocumentVersionedRule {
  return "scope" in rule && rule.scope === "document";
}

function isWorkspaceRule(rule: VersionedRule): rule is WorkspaceVersionedRule {
  return "scope" in rule && rule.scope === "workspace";
}

const lineRuleCache = new WeakMap<HaproxySchema, Map<LineVersionedScope, LineVersionedRule[]>>();

function lineRulesFor(schema: HaproxySchema, scope: LineVersionedScope): LineVersionedRule[] {
  let perSchema = lineRuleCache.get(schema);
  if (!perSchema) {
    perSchema = new Map();
    lineRuleCache.set(schema, perSchema);
  }
  const cached = perSchema.get(scope);
  if (cached) {
    return cached;
  }
  const rules = VERSIONED_RULES.filter(
    (rule): rule is LineVersionedRule =>
      isLineRule(rule) &&
      rule.scopes.includes(scope) &&
      versionInRange(schema.version, rule.appliesTo),
  );
  perSchema.set(scope, rules);
  return rules;
}

export function runLineVersionedRules(
  scope: LineVersionedScope,
  ctx: DiagnosticContext,
  line: ParsedLine,
  memo: LineDiagnosticMemo | undefined,
): vscode.Diagnostic[] {
  const diagnostics: vscode.Diagnostic[] = [];
  for (const rule of lineRulesFor(ctx.schema, scope)) {
    const produced = rule.run(ctx, line, memo);
    if (produced.length > 0) {
      diagnostics.push(...produced);
    }
  }
  return diagnostics;
}

export function runDocumentVersionedRules(
  document: vscode.TextDocument,
  parsed: ParsedLine[],
  schema: HaproxySchema,
  languageData: HaproxyLanguageData | undefined,
): vscode.Diagnostic[] {
  const diagnostics: vscode.Diagnostic[] = [];
  for (const rule of VERSIONED_RULES) {
    if (!isDocumentRule(rule) || !versionInRange(schema.version, rule.appliesTo)) {
      continue;
    }
    diagnostics.push(...rule.run(document, parsed, schema, languageData));
  }
  return diagnostics;
}

export function runWorkspaceVersionedRules(
  document: vscode.TextDocument,
  workspaceIndex: WorkspaceSymbolIndex | null,
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  const diagnostics: vscode.Diagnostic[] = [];
  for (const rule of VERSIONED_RULES) {
    if (!isWorkspaceRule(rule) || !versionInRange(schema.version, rule.appliesTo)) {
      continue;
    }
    diagnostics.push(...rule.run(document, workspaceIndex, schema));
  }
  return diagnostics;
}

export function versionedRulesOutsideSupport(supportedVersions: readonly string[]): string[] {
  return [...VERSIONED_RULES, ...COMPATIBILITY_WINDOWS]
    .filter((rule) => !rangeMatchesAnyVersion(rule.appliesTo, supportedVersions))
    .map((rule) => rule.id);
}
