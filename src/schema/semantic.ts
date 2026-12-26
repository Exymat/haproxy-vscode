import type { SchemaSemanticGroups, KeysOfType, RecordKeys } from "./metadata.generated";
/** Accessors for semantic groups used by completion and validation. */
import { recordValue, stringArrayValue, stringMapValue } from "./contractHelpers";
import type { HaproxySchema } from "./types";

export function semanticStringList(
  schema: HaproxySchema,
  key: KeysOfType<SchemaSemanticGroups, string[]>,
): string[] {
  return stringArrayValue(schema.semantic_groups[key], `semantic_groups.${key}`);
}

export function semanticStringMap(
  schema: HaproxySchema,
  key: KeysOfType<SchemaSemanticGroups, Record<string, string>>,
): Record<string, string> {
  return stringMapValue(schema.semantic_groups, key, "semantic_groups");
}

export function semanticRecord<K extends RecordKeys<SchemaSemanticGroups>>(
  schema: HaproxySchema,
  key: K,
): NonNullable<SchemaSemanticGroups[K]> {
  return recordValue(schema.semantic_groups, key, "semantic_groups") as NonNullable<
    SchemaSemanticGroups[K]
  >;
}

export function actionGroupNames(schema: HaproxySchema): string[] {
  return semanticStringList(schema, "action_groups");
}

export function deprecatedActionGroupNames(schema: HaproxySchema): string[] {
  return semanticStringList(schema, "deprecated_action_groups");
}

export function actionGroupForCompletionKind(schema: HaproxySchema, kind: string): string | null {
  return semanticStringMap(schema, "completion_kind_to_action_group")[kind] ?? null;
}

export function lineOptionGroupForKind(schema: HaproxySchema, kind: string): string | null {
  return semanticStringMap(schema, "line_option_group_for_kind")[kind] ?? null;
}

export function sampleExpressionGroupForKind(schema: HaproxySchema, kind: string): string | null {
  return semanticStringMap(schema, "sample_expression_group_for_kind")[kind] ?? null;
}

export function statementRuleGroupForKind(schema: HaproxySchema, kind: string): string | null {
  for (const rule of schema.statement_rules ?? []) {
    if (rule.kind === kind && rule.group) {
      return rule.group;
    }
  }
  return null;
}

export function hasStatementRuleKind(schema: HaproxySchema, kind: string): boolean {
  return (schema.statement_rules ?? []).some((rule) => rule.kind === kind);
}

const actionCompletionKindCache = new WeakMap<HaproxySchema, Set<string>>();

export function actionCompletionKindSet(schema: HaproxySchema): Set<string> {
  const cached = actionCompletionKindCache.get(schema);
  if (cached) {
    return cached;
  }
  const kinds = new Set(Object.keys(semanticStringMap(schema, "completion_kind_to_action_group")));
  actionCompletionKindCache.set(schema, kinds);
  return kinds;
}

const DEFAULT_ACL_REF_GROUPS = [
  "acl_flags",
  "acl_match_methods",
  "acl_int_operators",
  "acl_string_match_methods",
  "acl_predefined",
];

export function aclRefGroupNames(schema: HaproxySchema): string[] {
  const names = semanticStringList(schema, "acl_ref_groups");
  return names.length > 0 ? names : DEFAULT_ACL_REF_GROUPS;
}

export function statementRuleKinds(schema: HaproxySchema): Set<string> {
  return new Set((schema.statement_rules ?? []).map((rule) => rule.kind));
}

export function dynamicActionPrefixes(schema: HaproxySchema): string[] {
  return semanticStringList(schema, "dynamic_action_prefixes");
}
