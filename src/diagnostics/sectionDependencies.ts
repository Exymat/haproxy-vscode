/** Replay local declarations in source order, starting with the resolved defaults. */
import * as vscode from "vscode";
import {
  CHECK_SELECTOR,
  recordDependencyDefault,
  serverUses,
  type DependencyDefaults,
} from "../language/sectionDependencies";
import { constraintViolation, effectiveOptions } from "../language/optionConstraints";
import { conditionalBranchInfoForDocument } from "../parser/conditionalDirectives";
import type { DocumentAnalysis } from "../parser/documentAnalysis";
import type { ParsedLine } from "../parser";
import type { HaproxySchema } from "../schema/types";
import type { CheckDependencies } from "../schema/metadata.generated";
import { makeError, makeLineDiagnostic } from "./diagnosticUtils";

function inheritedServerErrors(
  schema: HaproxySchema,
  line: ParsedLine,
  defaults: DependencyDefaults,
) {
  const policy = schema.validation_rules.option_constraints?.[line.tokens[0].text];
  if (
    !policy?.inherits_from ||
    !policy.rules.some((r) => r.options.some((name) => defaults.get(name) === "on"))
  )
    return [];
  const uses = serverUses(schema, line);
  const local = effectiveOptions(policy, uses);
  const inherited = [...defaults]
    .filter(([, state]) => state === "on")
    .map(([name]) => ({ name, index: -1 }));
  const active = effectiveOptions(policy, [...inherited, ...uses]);
  const diagnostics: vscode.Diagnostic[] = [];
  for (const rule of policy.rules) {
    if (constraintViolation(rule, local) !== undefined) continue;
    const index = constraintViolation(rule, active);
    if (index === undefined) continue;
    const names = rule.options.filter((name) => active.get(name) === -1);
    diagnostics.push(
      makeLineDiagnostic(
        line,
        Math.max(0, index),
        rule.message + " Inherited from " + policy.inherits_from + " (" + names.join(", ") + ").",
        "conflicting-options",
        rule.severity === "error"
          ? vscode.DiagnosticSeverity.Error
          : vscode.DiagnosticSeverity.Warning,
      ),
    );
  }
  return diagnostics;
}

interface CheckState {
  selected: string | null | undefined;
  pending: Map<string, ParsedLine>;
  diagnostics: vscode.Diagnostic[];
}

function selectProtocol(
  state: CheckState,
  policy: CheckDependencies,
  selector: string,
  certain: boolean,
) {
  const repeatedTcp = selector === policy.requires["tcp-check"] && state.selected === selector;
  state.selected = certain ? selector : null;
  // Before the per-protocol flags, switching protocols cleared both pending lists.
  for (const name of state.pending.keys()) {
    if (policy.requires[name] === selector || (policy.clear_pending === "all" && !repeatedTcp))
      state.pending.delete(name);
  }
}

function updateChecks(
  state: CheckState,
  policy: CheckDependencies,
  line: ParsedLine,
  certain: boolean,
) {
  const [first, second, third] = line.tokens;
  const keyword = first.text.toLowerCase();
  if (keyword === "no" && second?.text === "option" && policy.selectors.includes(third?.text)) {
    if (certain)
      state.diagnostics.push(
        makeError(
          line,
          0,
          "HAProxy does not support 'no option " + third.text + "'.",
          "invalid-modifier",
        ),
      );
    return;
  }
  if (keyword === "option" && policy.selectors.includes(second?.text)) {
    selectProtocol(state, policy, second.text, certain);
    return;
  }
  if (
    !certain ||
    !second ||
    state.selected === null ||
    (keyword !== "http-check" && keyword !== "tcp-check")
  )
    return;
  if (policy.excluded.includes(keyword + " " + second.text)) return;
  if (state.selected !== policy.requires[keyword] && !state.pending.has(keyword))
    state.pending.set(keyword, line);
}

export function sectionDependencyDiagnostics(
  analysis: DocumentAnalysis,
  lines: ParsedLine[],
  inherited: DependencyDefaults,
  isDefaults: boolean,
  section: string,
): vscode.Diagnostic[] {
  const { schema } = analysis;
  const policy = schema.validation_rules.check_dependencies;
  const defaults = new Map(inherited);
  const branches = conditionalBranchInfoForDocument(analysis.parsed);
  const state: CheckState = {
    selected: defaults.get(CHECK_SELECTOR),
    pending: new Map(),
    diagnostics: [],
  };
  for (const line of lines) {
    const certain = branches[line.line].branchState === "active";
    if (policy) updateChecks(state, policy, line, certain);
    const name = line.tokens[0].text;
    if (isDefaults) continue;
    if (name === schema.validation_rules.option_constraints?.server?.inherits_from)
      recordDependencyDefault(defaults, schema, line, certain);
    else if (certain && defaults.size && (name === "server" || name === "server-template"))
      state.diagnostics.push(...inheritedServerErrors(schema, line, defaults));
  }
  if (policy && !isDefaults) {
    for (const [name, line] of state.pending) {
      state.diagnostics.push(
        makeLineDiagnostic(
          line,
          0,
          section +
            " uses " +
            name +
            " rules without 'option " +
            policy.requires[name] +
            "', so the rules are ignored.",
          "unused-" + name,
        ),
      );
    }
  }
  return state.diagnostics;
}
