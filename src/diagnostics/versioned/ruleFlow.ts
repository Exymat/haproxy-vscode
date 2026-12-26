/** Exceptions to current rule flow. Remove an entry when the support audit reports its ID. */

import { versionInRange } from "../haproxyVersion";
import type { RuleFlowVersionedRule } from "./types";

export const RULE_FLOW_OVERRIDES: readonly RuleFlowVersionedRule[] = [
  {
    id: "dynamic-use-backend-stops-switching",
    codes: ["unreachable-rule"],
    scope: "rule-flow",
    appliesTo: { before: "3.4" },
    // Before 3.4 a dynamic match ends switching even if lookup fails.
    // The default backend can still handle an unresolved name.
    stopsRuleset: (rule) => rule.ruleset === "use_backend" && !!rule.targetName?.includes("%"),
  },
];

export function ruleFlowOverridesFor(version: string): readonly RuleFlowVersionedRule[] {
  return RULE_FLOW_OVERRIDES.filter((rule) => versionInRange(version, rule.appliesTo));
}
