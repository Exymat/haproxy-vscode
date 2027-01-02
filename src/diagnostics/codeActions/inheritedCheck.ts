/** A local override can disable inherited checks without changing sibling servers. */
import * as vscode from "vscode";
import { getDocumentAnalysis } from "../../parser/documentAnalysis";
import { dependenciesAt } from "../../parser/inheritedSettings";
import { getWorkspaceSymbolIndex } from "../../symbolIndex";
import { inheritedUses, serverUses } from "../../language/sectionDependencies";
import { constraintViolation, effectiveOptions } from "../../language/optionConstraints";
import { haproxyDiagnosticCode, makeQuickFix, replaceRangeEdit } from "./helpers";
import type { CodeActionProvideContext } from "./types";

export function provideInheritedCheckFix(ctx: CodeActionProvideContext): vscode.CodeAction[] {
  const { schema, document } = ctx;
  if (!schema) return [];
  const analysis = getDocumentAnalysis(document, schema);
  const actions: vscode.CodeAction[] = [];
  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== "conflicting-options") continue;
    const pos = diagnostic.range.start;
    const line = analysis.parsed[pos.line];
    const policy = schema.validation_rules.option_constraints?.[line?.tokens[0]?.text];
    if (!policy?.inherits_from || policy.resets?.["no-check"] !== "check") continue;
    const defaults = dependenciesAt(
      document.uri,
      analysis,
      pos.line,
      getWorkspaceSymbolIndex(document),
    );
    const uses = [...inheritedUses(defaults), ...serverUses(schema, line)];
    const active = effectiveOptions(policy, uses);
    const index = active.get("track");
    if (
      active.get("check") !== -1 ||
      index === undefined ||
      index < 0 ||
      line.tokens[index].start !== pos.character
    )
      continue;
    const fixed = effectiveOptions(policy, [...uses, { name: "no-check", index }]);
    if (policy.rules.some((rule) => constraintViolation(rule, fixed) !== undefined)) continue;
    actions.push(
      makeQuickFix(
        "Disable inherited health checks for this line with 'no-check'",
        diagnostic,
        replaceRangeEdit(
          document,
          new vscode.Range(pos.line, pos.character, pos.line, pos.character),
          "no-check ",
        ),
      ),
    );
  }
  return actions;
}
