/** Exceptions to current rule flow. Remove an entry when the support audit reports its ID. */

import type { RuleFlowVersionedRule } from "./types";

export const RULE_FLOW_OVERRIDES: readonly RuleFlowVersionedRule[] = [];

export function ruleFlowOverridesFor(_version: string): readonly RuleFlowVersionedRule[] {
  return RULE_FLOW_OVERRIDES;
}
