/** Evaluate same-statement constraints on parsed option positions, never argument text. */
import { unquoteConfigToken } from "../parser/tokenUtils";
import type { ParsedToken } from "../parser";
import type { OptionConstraint, OptionConstraints } from "../schema/metadata.generated";

export interface OptionUse {
  name: string;
  index: number;
  value?: string;
}

export function cookieModifiers(tokens: ParsedToken[], policy: OptionConstraints): OptionUse[] {
  const uses: OptionUse[] = [];
  for (let index = 2; index < tokens.length; index++) {
    const name = unquoteConfigToken(tokens[index].text).toLowerCase();
    const takesValue = policy.value_options?.includes(name);
    uses.push({ name, index, value: takesValue ? tokens[index + 1]?.text : undefined });
    if (takesValue) index++;
  }
  return uses;
}

export function effectiveOptions(
  policy: OptionConstraints,
  uses: OptionUse[],
  editing?: number,
): Map<string, number> {
  const active = new Map<string, number>();
  for (const { name, index, value } of uses) {
    if (index === editing) continue;
    const reset = policy.resets?.[name];
    if (reset) active.delete(reset);
    if (value !== undefined && policy.inactive_values?.[name] === unquoteConfigToken(value)) {
      active.delete(name);
    } else {
      active.set(name, index);
    }
  }
  return active;
}

export function constraintViolation(
  rule: OptionConstraint,
  active: Map<string, number>,
): number | undefined {
  const [subject, ...others] = rule.options;
  const index = active.get(subject);
  if (rule.kind === "requires_any")
    return others.some((name) => active.has(name)) ? undefined : index;
  if (rule.kind === "requires_all")
    return others.every((name) => active.has(name)) ? undefined : index;
  if (rule.kind === "conflicts_with" && index === undefined) return undefined;
  const present = rule.options
    .map((name) => active.get(name))
    .filter((index) => index !== undefined);
  return present.length > 1 ? Math.max(...present) : undefined;
}

function conflicts(policy: OptionConstraints, active: Map<string, number>, name: string): boolean {
  return policy.rules.some((rule) => {
    if (rule.severity !== "error" || !rule.options.includes(name)) return false;
    const [subject, ...others] = rule.options;
    if (rule.kind === "conflicts_with")
      return name === subject ? others.some((o) => active.has(o)) : active.has(subject);
    return (
      rule.kind === "mutually_exclusive" && rule.options.some((o) => o !== name && active.has(o))
    );
  });
}

/** Allow dependencies in either order, unless every way to satisfy them is blocked. */
export function canAddOption(
  policy: OptionConstraints,
  active: Map<string, number>,
  name: string,
): boolean {
  if (conflicts(policy, active, name)) return false;
  return !policy.rules.some((rule) => {
    if (rule.severity !== "error" || !rule.kind.startsWith("requires_")) return false;
    const [subject, ...choices] = rule.options;
    if (name !== subject && !active.has(subject)) return false;
    const blocked = (choice: string) =>
      !active.has(choice) &&
      choice !== name &&
      (conflicts(policy, active, choice) || conflicts(policy, new Map([[name, 0]]), choice));
    return rule.kind === "requires_any" ? choices.every(blocked) : choices.some(blocked);
  });
}

export function constraintMessages(policy: OptionConstraints | undefined, name: string): string[] {
  return policy
    ? [...policy.rules, ...(policy.effective_rules ?? [])]
        .filter((rule) => rule.options.includes(name))
        .map((rule) => rule.message)
    : [];
}
