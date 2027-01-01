/** Resolve one documented action, stopping before the cursor for completion. */
import type { ParsedLine } from "../parser";
import { normalizeActionName, unquoteConfigToken } from "../parser/tokenUtils";
import { keywordGroupSet } from "../schema/keywords";
import type { ActionArguments } from "../schema/metadata.generated";
import { findStatementRule } from "../schema/statementLayout";
import type { HaproxySchema } from "../schema/types";

export interface ActionUse {
  index: number;
  name: string;
  model: ActionArguments;
  values: { token: number; slot: number }[];
  next: number[];
  missing: boolean;
  condition?: number;
  extra?: number;
}

/** Optional keyword/value pairs may be omitted independently. A required
 * positional argument can itself be the literal word "if" or "unless". */
function consume(use: ActionUse, line: ParsedLine, stop: number) {
  const { model, values } = use;
  let token = use.index + 1;
  for (let slot = 0; slot < model.min_args; slot++) {
    if (token >= stop) {
      use.next = [slot];
      use.missing = true;
      return;
    }
    values.push({ token: token++, slot });
  }
  for (let i = model.min_args; i < model.slots.length; i++) {
    use.next.push(i);
    if (model.slots[i].requires_value) i++;
  }
  while (token < stop) {
    const raw = line.tokens[token].text;
    if (model.supports_condition && (raw === "if" || raw === "unless")) {
      use.condition = token;
      return;
    }
    const option = unquoteConfigToken(raw);
    const pos = use.next.findIndex((i) => model.slots[i].enum?.includes(option));
    if (pos < 0) {
      use.extra = token;
      return;
    }
    const [slot] = use.next.splice(pos, 1);
    values.push({ token: token++, slot });
    if (model.slots[slot].requires_value) {
      if (
        token >= stop ||
        (model.supports_condition && /^(if|unless)$/.test(line.tokens[token].text))
      ) {
        if (token < stop) use.condition = token;
        use.next = [slot + 1];
        use.missing = true;
        return;
      }
      values.push({ token: token++, slot: slot + 1 });
    }
  }
}

export function actionUse(
  line: ParsedLine,
  schema: HaproxySchema,
  stop = line.tokens.length,
): ActionUse | undefined {
  const rule = findStatementRule(schema, line);
  const index = rule?.action_token_index;
  if (index == null || !rule?.group || index >= line.tokens.length) return;
  const name = normalizeActionName(line.tokens[index].text);
  const models = schema.validation_rules.action_arguments;
  if (!models || !Object.hasOwn(models, name) || !keywordGroupSet(schema, rule.group).has(name))
    return;
  const use: ActionUse = { index, name, model: models[name], values: [], next: [], missing: false };
  consume(use, line, stop);
  return use;
}
