/** Offer separate, non-preferred insertions without deleting any existing options. */
import * as vscode from "vscode";
import {
  canAddOption,
  constraintViolation,
  cookieModifiers,
  effectiveOptions,
} from "../../language/optionConstraints";
import { tokenizeLine } from "../../parser";
import { haproxyDiagnosticCode, makeQuickFix, replaceRangeEdit } from "./helpers";
import type { CodeActionProvideContext } from "./types";

export function provideRequiredOptionFixes(ctx: CodeActionProvideContext): vscode.CodeAction[] {
  const policy = ctx.schema?.validation_rules.option_constraints?.cookie;
  if (!policy) return [];
  const actions: vscode.CodeAction[] = [];
  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== "missing-required-option") continue;
    const pos = diagnostic.range.start;
    const tokens = tokenizeLine(ctx.document.lineAt(pos.line).text);
    if (tokens[0]?.text !== "cookie") continue;
    const active = effectiveOptions(policy, cookieModifiers(tokens, policy));
    for (const rule of policy.rules) {
      if (rule.kind !== "requires_any" && rule.kind !== "requires_all") continue;
      const index = constraintViolation(rule, active);
      if (index === undefined || tokens[index].start !== pos.character) continue;
      for (const choice of rule.options.slice(1)) {
        if (
          active.has(choice) ||
          policy.value_options?.includes(choice) ||
          !canAddOption(policy, active, choice)
        )
          continue;
        actions.push(
          makeQuickFix(
            "Add '" + choice + "' before '" + rule.options[0] + "'",
            diagnostic,
            replaceRangeEdit(
              ctx.document,
              new vscode.Range(pos.line, pos.character, pos.line, pos.character),
              choice + " ",
            ),
          ),
        );
      }
    }
  }
  return actions;
}
