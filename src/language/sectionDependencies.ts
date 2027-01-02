/** Track the selected check protocol separately from individual server options. */
import type { Uri } from "vscode";
import type { ParsedLine } from "../parser";
import type { HaproxySchema } from "../schema/types";
import { findStatementRule } from "../schema/statementLayout";
import { normalizedOptionToken, unquoteConfigToken } from "../parser/tokenUtils";
import { collectLineOptions } from "./lineOptionSpan";
import type { OptionUse } from "./optionConstraints";

// Missing means unset. A null value masks an ancestor in an uncertain branch.
export interface DependencySetting extends OptionUse {
  active: boolean;
  uri: Uri;
  profileName: string | null;
  line: number;
  column: number;
  end: number;
}
export type DependencyDefaults = Map<string, DependencySetting | null>;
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

export function selectedCheck(schema: HaproxySchema, line: ParsedLine) {
  const name = normalizedOptionToken(line.tokens[1]?.text ?? "");
  if (
    line.tokens[0]?.text === "option" &&
    schema.validation_rules.check_dependencies?.selectors.includes(name)
  )
    return name;
}

export function inheritedUses(defaults: DependencyDefaults): OptionUse[] {
  const result: OptionUse[] = [];
  for (const [key, setting] of defaults) {
    if (key !== CHECK_SELECTOR && setting?.active)
      result.push({ name: key, value: setting.value, index: -1 });
  }
  return result;
}

export function recordDependencyDefault(
  defaults: DependencyDefaults,
  schema: HaproxySchema,
  line: ParsedLine,
  certain: boolean,
  uri: Uri,
  profileName: string | null,
): void {
  function record(key: string, use: OptionUse, active: boolean) {
    const token = line.tokens[use.index];
    defaults.set(
      key,
      certain
        ? { ...use, active, uri, profileName, line: line.line, column: token.start, end: token.end }
        : null,
    );
  }
  const selector = selectedCheck(schema, line);
  if (selector) record(CHECK_SELECTOR, { name: selector, index: 1 }, true);
  const policy = schema.validation_rules.option_constraints?.server;
  if (!policy?.inherits_from || line.tokens[0]?.text !== policy.inherits_from) return;
  const rules = [...policy.rules, ...(policy.effective_rules ?? [])];
  for (const use of serverUses(schema, line)) {
    const { name, value } = use;
    const target = policy.resets?.[name] ?? name;
    if (!rules.some((rule) => rule.options.includes(target))) continue;
    const inactive =
      name !== target ||
      (value !== undefined && policy.inactive_values?.[name] === unquoteConfigToken(value));
    record(target, use, !inactive);
  }
}
