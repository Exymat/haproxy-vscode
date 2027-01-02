/** Track the selected check protocol separately from individual server options. */
import type { ParsedLine } from "../parser";
import type { HaproxySchema } from "../schema/types";
import { findStatementRule } from "../schema/statementLayout";
import { unquoteConfigToken } from "../parser/tokenUtils";
import { collectLineOptions } from "./lineOptionSpan";
import type { OptionUse } from "./optionConstraints";

// Missing means unset. A null value masks an ancestor in an uncertain branch.
export type DependencyDefaults = Map<string, string | null>;
export const CHECK_SELECTOR = "check-selector";

export function serverUses(schema: HaproxySchema, line: ParsedLine): OptionUse[] {
  const rule = findStatementRule(schema, line);
  if (!rule?.group || rule.nested_start_index == null) return [];
  return collectLineOptions(schema, line, rule.group, rule.kind, rule.nested_start_index).filter(
    (use) => {
      if (use.name === "track") return Boolean(use.value);
      if (use.name !== "init-state") return true;
      return (
        use.value &&
        schema.keywords["init-state"]?.argument_model?.slots?.[0]?.enum?.includes(
          unquoteConfigToken(use.value),
        )
      );
    },
  );
}

export function recordDependencyDefault(
  defaults: DependencyDefaults,
  schema: HaproxySchema,
  line: ParsedLine,
  certain: boolean,
): void {
  const keyword = line.tokens[0]?.text.toLowerCase();
  const checks = schema.validation_rules.check_dependencies;
  if (keyword === "option" && checks?.selectors.includes(line.tokens[1]?.text)) {
    defaults.set(CHECK_SELECTOR, certain ? line.tokens[1].text : null);
  }
  const policy = schema.validation_rules.option_constraints?.server;
  if (!keyword || keyword !== policy?.inherits_from) return;
  for (const { name, value } of serverUses(schema, line)) {
    const target = policy.resets?.[name] ?? name;
    if (!policy.rules.some((rule) => rule.options.includes(target))) continue;
    const inactive =
      name !== target ||
      (value !== undefined && policy.inactive_values?.[name] === unquoteConfigToken(value));
    defaults.set(target, certain ? (inactive ? "off" : "on") : null);
  }
}
