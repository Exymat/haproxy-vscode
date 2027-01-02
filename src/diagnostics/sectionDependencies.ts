/** Replay local declarations in source order, starting with the resolved defaults. */
import * as vscode from "vscode";
import {
  CHECK_SELECTOR,
  selectedCheck,
  inheritedUses,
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
import { normalizedOptionToken, unquoteConfigToken } from "../parser/tokenUtils";
import type { OptionUse } from "../language/optionConstraints";
import { makeLineDiagnostic } from "./diagnosticUtils";

/** An explicit agent-port takes precedence even if port appears later. */
function resolveAgentPort(
  uses: OptionUse[],
  active: Map<string, number>,
  defaults: DependencyDefaults,
) {
  const agent = uses.findLast((u) => u.name === "agent-port");
  const port = agent ?? uses.findLast((u) => u.name === "port");
  if (agent) active.delete("port");
  if (port?.value && /^0+$/.test(unquoteConfigToken(port.value))) active.delete(port.name);
  // A conditional port may satisfy the requirement. Do not guess its value.
  if ((!agent && defaults.get("agent-port") === null) || (!port && defaults.get("port") === null))
    active.delete("agent-check");
}

function relatedDefaults(names: string[], defaults: DependencyDefaults) {
  const related: vscode.DiagnosticRelatedInformation[] = [];
  for (const [name, source] of defaults) {
    if (!source || !names.includes(name)) continue;
    const range = new vscode.Range(source.line, source.column, source.line, source.end);
    const profile = source.profileName ? " in defaults '" + source.profileName + "'" : "";
    related.push(
      new vscode.DiagnosticRelatedInformation(
        new vscode.Location(source.uri, range),
        "Inherited '" + name + "' from default-server" + profile + ".",
      ),
    );
  }
  return related;
}

function inheritedServerErrors(
  schema: HaproxySchema,
  line: ParsedLine,
  defaults: DependencyDefaults,
) {
  const policy = schema.validation_rules.option_constraints?.[line.tokens[0].text];
  if (!policy?.inherits_from) return [];
  // Most servers have neither inherited options nor a deferred requirement.
  if (
    (!defaults.size || (defaults.size === 1 && defaults.has(CHECK_SELECTOR))) &&
    !policy.effective_rules?.some((rule) =>
      line.tokens.some((token) => normalizedOptionToken(token.text) === rule.options[0]),
    )
  )
    return [];
  const uses = serverUses(schema, line);
  const local = effectiveOptions(policy, uses);
  const combined = [...inheritedUses(defaults), ...uses];
  const active = effectiveOptions(policy, combined);
  resolveAgentPort(combined, active, defaults);
  const diagnostics: vscode.Diagnostic[] = [];
  const rules = policy.rules.filter((rule) => constraintViolation(rule, local) === undefined);
  for (const rule of [...rules, ...(policy.effective_rules ?? [])]) {
    const index = constraintViolation(rule, active);
    if (index === undefined) continue;
    const names = rule.options.filter((name) => active.get(name) === -1);
    const suffix = names.length
      ? " Inherited from " + policy.inherits_from + " (" + names.join(", ") + ")."
      : "";
    const diagnostic = makeLineDiagnostic(
      line,
      Math.max(0, index),
      rule.message + suffix,
      rule.kind.startsWith("requires_") ? "missing-required-option" : "conflicting-options",
      rule.severity === "error"
        ? vscode.DiagnosticSeverity.Error
        : vscode.DiagnosticSeverity.Warning,
    );
    if (names.length) diagnostic.relatedInformation = relatedDefaults(names, defaults);
    diagnostics.push(diagnostic);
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
  schema: HaproxySchema,
  state: CheckState,
  policy: CheckDependencies,
  line: ParsedLine,
  certain: boolean,
) {
  const [first, second] = line.tokens;
  const keyword = first.text.toLowerCase();
  const selector = selectedCheck(schema, line);
  if (selector) {
    selectProtocol(state, policy, selector, certain);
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
  uri: vscode.Uri,
  checkActivity: boolean,
  lineDiagnostics: vscode.Diagnostic[][],
  section: string,
): vscode.Diagnostic[] {
  const { schema } = analysis;
  const policy = schema.validation_rules.check_dependencies;
  const defaults = new Map(inherited);
  const branches = conditionalBranchInfoForDocument(analysis.parsed);
  const state: CheckState = {
    selected: inherited.has(CHECK_SELECTOR)
      ? (inherited.get(CHECK_SELECTOR)?.name ?? null)
      : undefined,
    pending: new Map(),
    diagnostics: [],
  };
  for (const line of lines) {
    const certain = branches[line.line].branchState === "active";
    const name = line.tokens[0].text;
    if (
      checkActivity &&
      policy &&
      !lineDiagnostics[line.line].some((d) => d.severity === vscode.DiagnosticSeverity.Error)
    )
      updateChecks(schema, state, policy, line, certain);
    if (name === schema.validation_rules.option_constraints?.server?.inherits_from)
      recordDependencyDefault(defaults, schema, line, certain, uri, null);
    else if (certain && (name === "server" || name === "server-template"))
      state.diagnostics.push(...inheritedServerErrors(schema, line, defaults));
  }
  if (policy && checkActivity) {
    const mixed = state.pending.size > 1;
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
            "', so the rules are ignored." +
            (mixed ? " Choose one check protocol for this section." : ""),
          "unused-" + name,
        ),
      );
    }
  }
  return state.diagnostics;
}
