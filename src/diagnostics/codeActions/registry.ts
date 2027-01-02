/** Runs HAProxy quick-fix rules for the current document and schema version. */

import * as vscode from "vscode";

import { diagnosticCodeText } from "../diagnosticSuppressions";
import { versionInRange } from "../haproxyVersion";
import { provideUnusedAclCodeActions, provideMissingAclStubCodeActions } from "./aclFixes";
import { provideInheritedCheckFix } from "./inheritedCheck";
import { provideRequiredOptionFixes } from "./requiredOption";
import { provideCloseDelimiterCodeActions } from "./closeDelimiters";
import { provideDuplicateServerCodeActions } from "./duplicateServer";
import { provideMissingBackendStubCodeActions } from "./missingBackendStub";
import { provideModeHttpCodeActions } from "./modeHttp";
import { provideProxyNameCollisionCodeActions } from "./proxyNameCollision";
import { provideSpellingCodeActions } from "./spelling";
import {
  provideMisplacedRuleCodeActions,
  provideUnreachableRuleCodeActions,
} from "./ruleFlowFixes";
import { provideDiagnosticSuppressionCodeActions } from "./suppression";
import { provideCompletenessCodeActions } from "./completenessFixes";
import type { CodeActionProvideContext, CodeActionRule } from "./types";
import { VERSIONED_CODE_ACTION_RULES } from "./versioned/registry";

function wrap(
  id: string,
  codes: CodeActionRule["codes"],
  needsSchema: boolean,
  provide: CodeActionRule["provide"],
): CodeActionRule {
  return { id, codes, appliesTo: {}, needsSchema, provide };
}

export const CODE_ACTION_RULES: readonly CodeActionRule[] = [
  wrap("proxy-name-collision", ["proxy-name-collision"], true, (ctx) =>
    ctx.schema
      ? provideProxyNameCollisionCodeActions(
          ctx.document,
          ctx.context,
          ctx.schema,
          ctx.maxSymbolLines,
        )
      : [],
  ),
  wrap("duplicate-server", ["duplicate-server"], false, (ctx) =>
    provideDuplicateServerCodeActions(ctx.document, ctx.context),
  ),
  wrap("missing-backend-stub", ["missing-reference"], false, (ctx) =>
    provideMissingBackendStubCodeActions(ctx.document, ctx.context, ctx.schema),
  ),
  wrap("missing-acl-stub", ["missing-reference"], true, provideMissingAclStubCodeActions),
  wrap("unused-acl", ["unused-acl"], false, provideUnusedAclCodeActions),
  wrap(
    "spelling",
    [
      "unknown-keyword",
      "unknown-action",
      "sample-unknown-fetch",
      "sample-unknown-converter",
      "unknown-service",
    ],
    true,
    provideSpellingCodeActions,
  ),
  wrap("inherited-check", ["conflicting-options"], true, provideInheritedCheckFix),
  wrap("required-option", ["missing-required-option"], true, provideRequiredOptionFixes),
  wrap("close-delimiters", ["delimiter-unclosed"], false, provideCloseDelimiterCodeActions),
  wrap("mode-http", ["wrong-context"], true, provideModeHttpCodeActions),
  wrap("unreachable-rule", ["unreachable-rule"], true, provideUnreachableRuleCodeActions),
  wrap("misplaced-rule", ["misplaced-rule"], true, provideMisplacedRuleCodeActions),
  wrap(
    "completeness",
    [
      "missing-timeout",
      "missing-http-request-timeout",
      "unused-http-check",
      "unused-tcp-check",
      "log-format-no-log",
      "mixed-defaults-use",
    ],
    true,
    provideCompletenessCodeActions,
  ),
  ...VERSIONED_CODE_ACTION_RULES,
  wrap("diagnostic-suppression", "*", false, (ctx) =>
    provideDiagnosticSuppressionCodeActions(ctx.document, ctx.context),
  ),
];

function ruleMatchesDiagnostic(rule: CodeActionRule, codes: Set<string>): boolean {
  if (rule.codes === "*") {
    return codes.size > 0;
  }
  return rule.codes.some((code) => codes.has(code));
}

export function provideHaproxyCodeActions(ctx: CodeActionProvideContext): vscode.CodeAction[] {
  const codes = new Set<string>();
  for (const diagnostic of ctx.context.diagnostics) {
    const code = diagnosticCodeText(diagnostic.code)?.toLowerCase();
    if (code) {
      codes.add(code);
    }
  }

  const actions: vscode.CodeAction[] = [];
  for (const rule of CODE_ACTION_RULES) {
    if (rule.needsSchema && !ctx.schema) {
      continue;
    }
    if (ctx.schema && !versionInRange(ctx.schema.version, rule.appliesTo)) {
      continue;
    }
    if (!ctx.schema && Object.keys(rule.appliesTo).length > 0) {
      continue;
    }
    if (!ruleMatchesDiagnostic(rule, codes)) {
      continue;
    }
    try {
      actions.push(...rule.provide(ctx));
    } catch {
      continue;
    }
  }
  return actions;
}
