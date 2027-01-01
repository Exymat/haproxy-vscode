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
import { emptyArgumentsRule } from "./emptyArguments";
import { experimentalKeywordsRule } from "./experimentalKeywords";
import { leftoverRemovedKeywordsRule, removedTimeoutsRule } from "./leftoverRemovedKeywords";
import { mailersRule } from "./mailers";
import { programSectionRule } from "./programSection";
import { proxyNameCollisionsRule } from "./proxyNameCollisions";
import type {
  DocumentVersionedRule,
  LineVersionedRule,
  LineVersionedScope,
  VersionedRule,
  WorkspaceVersionedRule,
} from "./types";
import { unusedExperimentalFlagRule } from "./unusedExperimentalFlag";

export type {
  DocumentVersionedRule,
  LineVersionedRule,
  LineVersionedScope,
  VersionedRule,
  VersionedRuleScope,
  WorkspaceVersionedRule,
} from "./types";

export const VERSIONED_RULES: readonly VersionedRule[] = [
  leftoverRemovedKeywordsRule,
  removedTimeoutsRule,
  bindProcessDeprecatedRule,
  bindProcessOptionRule,
  emptyArgumentsRule,
  experimentalKeywordsRule,
  programSectionRule,
  duplicateServersRule,
  mailersRule,
  unusedExperimentalFlagRule,
  proxyNameCollisionsRule,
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

type LineRuleCache = WeakMap<HaproxySchema, Map<LineVersionedScope, LineVersionedRule[]>>;
let lineRuleCache: LineRuleCache = new WeakMap();

/** Rules contributed at runtime by version packs. */
let packRules: readonly VersionedRule[] = [];

function activeRules(): readonly VersionedRule[] {
  return packRules.length === 0 ? VERSIONED_RULES : [...VERSIONED_RULES, ...packRules];
}

/** Adds rules from a version pack and returns a function that removes them. */
export function registerPackVersionedRules(rules: readonly VersionedRule[]): () => void {
  const added = new Set(rules);
  packRules = [...packRules, ...added];
  lineRuleCache = new WeakMap();
  return () => {
    packRules = packRules.filter((rule) => !added.has(rule));
    lineRuleCache = new WeakMap();
  };
}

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
  // API 3 packs predating schema 1.3.0 still need the old version windows.
  const legacy = schema.validation_rules?.lifecycle
    ? [
        leftoverRemovedKeywordsRule,
        removedTimeoutsRule,
        bindProcessDeprecatedRule,
        bindProcessOptionRule,
      ]
    : [];
  const rules = activeRules().filter(
    (rule): rule is LineVersionedRule =>
      isLineRule(rule) &&
      !legacy.includes(rule) &&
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
  for (const rule of activeRules()) {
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
  for (const rule of activeRules()) {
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
