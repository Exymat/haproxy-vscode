/** Validates and normalizes loaded HAProxy schema JSON against the metadata contract. */
import { restoreArtifact } from "./artifact";
import {
  assertBooleanMatrixValue,
  assertNestedStringArrayRecord,
  assertOptionalBooleanArrayValue,
  assertOptionalBooleanValue,
  assertOptionalNumberValue,
  assertOptionalStringArrayValue,
  assertOptionalStringValue,
  assertRecordShape,
  assertStringArrayRecord,
  assertStringValue,
  isRecord,
  metadataContractError,
  stringArrayValue,
} from "./contractHelpers";
import { ARGUMENT_VALUE_KINDS } from "./metadata.generated";
import type { ArgumentGrammarNode, HaproxySchema } from "./types";

const ARGUMENT_GRAMMAR_NODE_TYPES = new Set([
  "sequence",
  "choice",
  "optional",
  "repeat",
  "literal",
  "value",
  "unordered",
  "condition",
]);
const ARGUMENT_GRAMMAR_MAX_DEPTH = 24;
const ARGUMENT_GRAMMAR_MAX_NODES = 256;

function assertAddressPoliciesContract(value: unknown): void {
  const policies = assertRecordShape(value, "address_policies");
  for (const [name, item] of Object.entries(policies)) {
    const path = `address_policies.${name}`;
    const policy = assertRecordShape(item, path);
    for (const key of ["portOk", "portMandatory", "portRange", "portOffset"] as const) {
      if (typeof policy[key] !== "boolean") {
        throw metadataContractError(`${path}.${key}`);
      }
    }
  }
}

function assertFixedSlotContract(value: unknown, path: string): void {
  const slot = assertRecordShape(value, path);
  assertStringValue(slot.role, `${path}.role`);
  assertOptionalStringValue(slot.port, `${path}.port`);
  assertOptionalStringValue(slot.address_policy, `${path}.address_policy`);
}

function assertStatementRulesContract(value: unknown): void {
  if (!Array.isArray(value)) {
    throw new Error("HAProxy schema is missing statement_rules");
  }
  value.forEach((item, index) => {
    const path = `statement_rules.${index}`;
    const rule = assertRecordShape(item, path);
    assertStringValue(rule.keyword, `${path}.keyword`);
    assertStringValue(rule.kind, `${path}.kind`);
    assertOptionalStringValue(rule.group, `${path}.group`);
    assertOptionalStringArrayValue(rule.match_tokens, `${path}.match_tokens`);
    assertOptionalNumberValue(rule.minimum_token_index, `${path}.minimum_token_index`);
    assertOptionalNumberValue(rule.value_token_index, `${path}.value_token_index`);
    assertOptionalNumberValue(rule.action_token_index, `${path}.action_token_index`);
    assertOptionalNumberValue(rule.phase_token_index, `${path}.phase_token_index`);
    assertOptionalNumberValue(rule.nested_start_index, `${path}.nested_start_index`);
    assertOptionalStringValue(rule.prefix, `${path}.prefix`);
    assertOptionalStringArrayValue(rule.sections, `${path}.sections`);
    assertOptionalStringValue(rule.reference_kind, `${path}.reference_kind`);
    assertOptionalStringValue(rule.definition_kind, `${path}.definition_kind`);
    assertOptionalNumberValue(rule.symbol_name_token_index, `${path}.symbol_name_token_index`);
    assertOptionalNumberValue(
      rule.symbol_name_token_from_index,
      `${path}.symbol_name_token_from_index`,
    );
    if (rule.fixed_slots !== undefined) {
      if (!Array.isArray(rule.fixed_slots)) {
        throw metadataContractError(`${path}.fixed_slots`);
      }
      rule.fixed_slots.forEach((slot, slotIndex) => {
        assertFixedSlotContract(slot, `${path}.fixed_slots.${slotIndex}`);
      });
    }
  });
}

function assertReferencePatternsContract(value: unknown): void {
  if (!Array.isArray(value)) {
    throw metadataContractError("reference_patterns");
  }
  value.forEach((item, index) => {
    const path = `reference_patterns.${index}`;
    const pattern = assertRecordShape(item, path);
    stringArrayValue(pattern.match_tokens, `${path}.match_tokens`);
    assertStringValue(pattern.reference_kind, `${path}.reference_kind`);
    if (typeof pattern.target_token_index !== "number") {
      throw metadataContractError(`${path}.target_token_index`);
    }
    if (
      pattern.scope !== undefined &&
      pattern.scope !== "global" &&
      pattern.scope !== "section" &&
      pattern.scope !== "section-header"
    ) {
      throw metadataContractError(`${path}.scope`);
    }
    assertOptionalStringValue(pattern.split, `${path}.split`);
    assertOptionalStringValue(pattern.target_prefix, `${path}.target_prefix`);
  });
}

function assertLineLayoutContract(value: unknown): void {
  const layout = assertRecordShape(value, "line_layout");
  assertOptionalStringArrayValue(layout.prefix_families, "line_layout.prefix_families");
  assertOptionalStringArrayValue(layout.tcp_request_phases, "line_layout.tcp_request_phases");
  assertOptionalStringArrayValue(layout.tcp_response_phases, "line_layout.tcp_response_phases");
  assertOptionalStringArrayValue(layout.stats_socket_levels, "line_layout.stats_socket_levels");
  assertOptionalStringArrayValue(layout.section_headers, "line_layout.section_headers");
  if (layout.prefix_subcommands !== undefined) {
    assertStringArrayRecord(layout.prefix_subcommands, "line_layout.prefix_subcommands");
  }
}

function assertSampleFunctionContract(value: unknown, path: string): void {
  const sample = assertRecordShape(value, path);
  assertStringValue(sample.name, `${path}.name`);
  stringArrayValue(sample.args, `${path}.args`);
  assertStringValue(sample.out_type, `${path}.out_type`);
  assertOptionalStringValue(sample.in_type, `${path}.in_type`);
  assertOptionalBooleanArrayValue(sample.contexts, `${path}.contexts`);
  assertOptionalNumberValue(sample.min_args, `${path}.min_args`);
  assertOptionalNumberValue(sample.max_args, `${path}.max_args`);
  assertOptionalStringValue(sample.signature, `${path}.signature`);
  assertOptionalStringValue(sample.chapter, `${path}.chapter`);
  assertOptionalBooleanValue(sample.deprecated, `${path}.deprecated`);
}

function assertSampleFunctionMapContract(value: unknown, path: string): void {
  const record = assertRecordShape(value, path);
  for (const [name, sample] of Object.entries(record)) {
    assertSampleFunctionContract(sample, `${path}.${name}`);
  }
}

function assertArgumentModelContract(value: unknown, path: string): void {
  if (value === undefined || value === null) {
    return;
  }
  const model = assertRecordShape(value, path);
  if (typeof model.min_args !== "number") {
    throw metadataContractError(`${path}.min_args`);
  }
  assertOptionalNumberValue(model.max_args, `${path}.max_args`);
  if (!Array.isArray(model.slots)) {
    throw metadataContractError(`${path}.slots`);
  }
  model.slots.forEach((value, index) => {
    const slotPath = `${path}.slots.${index}`;
    const slot = assertRecordShape(value, slotPath);
    assertOptionalBooleanValue(slot.optional, `${slotPath}.optional`);
    assertOptionalStringValue(slot.label, `${slotPath}.label`);
    assertOptionalBooleanValue(slot.requires_value, `${slotPath}.requires_value`);
    assertOptionalNumberValue(slot.minimum, `${slotPath}.minimum`);
    assertOptionalNumberValue(slot.maximum, `${slotPath}.maximum`);
    assertOptionalBooleanValue(slot.variadic, `${slotPath}.variadic`);
    assertOptionalBooleanValue(slot.comma_list, `${slotPath}.comma_list`);
    assertOptionalBooleanValue(slot.ignore_empty, slotPath + ".ignore_empty");
    assertOptionalBooleanValue(slot.allow_trailing_comma, slotPath + ".allow_trailing_comma");
    assertOptionalStringArrayValue(slot.exclusive_values, slotPath + ".exclusive_values");
    assertOptionalNumberValue(slot.max_ip_literals, slotPath + ".max_ip_literals");
    assertOptionalNumberValue(slot.max_items, slotPath + ".max_items");
    if (
      slot.element_kind !== undefined &&
      (!slot.comma_list ||
        typeof slot.element_kind !== "string" ||
        !["integer", "enum", "ip"].includes(slot.element_kind))
    )
      throw metadataContractError(slotPath + ".element_kind");
    assertOptionalStringArrayValue(slot.enum, `${slotPath}.enum`);
    if (
      slot.value_kind !== undefined &&
      !ARGUMENT_VALUE_KINDS.some((kind) => kind === slot.value_kind)
    ) {
      throw metadataContractError(`${slotPath}.value_kind`);
    }
  });
}

function assertCheckDependencies(value: unknown): void {
  const path = "validation_rules.check_dependencies";
  const policy = assertRecordShape(value, path);
  const selectors = stringArrayValue(policy.selectors, path + ".selectors");
  stringArrayValue(policy.excluded, path + ".excluded");
  if (
    policy.forbidden_modifiers !== undefined &&
    stringArrayValue(policy.forbidden_modifiers, path + ".forbidden_modifiers").some(
      (value) => value !== "no" && value !== "default",
    )
  )
    throw metadataContractError(path + ".forbidden_modifiers");
  const requires = assertRecordShape(policy.requires, path + ".requires");
  for (const name of ["http-check", "tcp-check"]) {
    const selector = requires[name];
    if (
      typeof selector !== "string" ||
      !selectors.includes(selector) ||
      !/^[a-z0-9-]+$/.test(selector)
    )
      throw metadataContractError(path + ".requires." + name);
  }
  if (policy.clear_pending !== "all" && policy.clear_pending !== "matching")
    throw metadataContractError(path + ".clear_pending");
}

function assertOptionConstraints(value: unknown): void {
  const root = "validation_rules.option_constraints";
  for (const [directive, raw] of Object.entries(assertRecordShape(value, root))) {
    const path = root + "." + directive;
    const policy = assertRecordShape(raw, path);
    if (policy.inherits_from !== undefined && policy.inherits_from !== "default-server")
      throw metadataContractError(path + ".inherits_from");
    assertOptionalStringArrayValue(policy.value_options, path + ".value_options");
    for (const key of ["resets", "inactive_values"]) {
      if (policy[key] !== undefined) {
        const map = assertRecordShape(policy[key], path + "." + key);
        for (const entry of Object.values(map)) assertStringValue(entry, path + "." + key);
      }
    }
    assertConstraintRules(policy.rules, path + ".rules");
    if (policy.effective_rules !== undefined)
      assertConstraintRules(policy.effective_rules, path + ".effective_rules");
  }
}

function assertConstraintRules(rules: unknown, path: string) {
  if (!Array.isArray(rules)) throw metadataContractError(path);
  rules.forEach((value, i) => {
    const field = path + "." + i;
    const rule = assertRecordShape(value, field);
    const options = stringArrayValue(rule.options, field + ".options");
    if (
      options.length < 2 ||
      new Set(options).size !== options.length ||
      options.some((name) => !/^[a-zA-Z0-9._-]+$/.test(name))
    )
      throw metadataContractError(field + ".options");
    if (
      typeof rule.kind !== "string" ||
      !["requires_all", "requires_any", "conflicts_with", "mutually_exclusive"].includes(rule.kind)
    )
      throw metadataContractError(field + ".kind");
    if (rule.severity !== "error" && rule.severity !== "warning")
      throw metadataContractError(field + ".severity");
    assertStringValue(rule.message, field + ".message");
  });
}

function assertLifecycle(value: unknown): void {
  const root = "validation_rules.lifecycle";
  for (const [group, entries] of Object.entries(assertRecordShape(value, root))) {
    const prefix = root + "." + group;
    for (const [name, raw] of Object.entries(assertRecordShape(entries, prefix))) {
      const path = prefix + "." + name;
      const info = assertRecordShape(raw, path);
      for (const field of [
        "introduced_since",
        "first_seen",
        "deprecated_since",
        "removed_since",
        "experimental_since",
        "stable_since",
      ]) {
        const date = info[field];
        if (date !== undefined && (typeof date !== "string" || !/^\d+\.\d+(?:-dev)?$/.test(date)))
          throw metadataContractError(path + "." + field);
      }
      assertOptionalStringValue(info.message, path + ".message");
      assertOptionalBooleanValue(info.enterprise_only, path + ".enterprise_only");
      assertOptionalBooleanValue(info.deprecated, path + ".deprecated");
      assertOptionalStringArrayValue(info.required_flags, path + ".required_flags");
      assertOptionalStringArrayValue(info.sections, path + ".sections");
      if (info.replacement !== undefined) {
        const replacement = assertRecordShape(info.replacement, path + ".replacement");
        assertStringValue(replacement.keyword, path + ".replacement.keyword");
        if (
          typeof replacement.preserve_arguments !== "boolean" ||
          !/^[a-zA-Z0-9._-]+(?: [a-zA-Z0-9._-]+)*$/.test(replacement.keyword)
        )
          throw metadataContractError(path + ".replacement");
      }
    }
  }
}

function grammarContractError(path: string, message: string): Error {
  return new Error(`HAProxy schema is missing required generated metadata: ${path}: ${message}`);
}

function isGrammarInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function grammarNullable(node: ArgumentGrammarNode): boolean {
  if (node.type === "optional" || node.type === "condition") return true;
  if (node.type === "repeat") return (node.min ?? 0) === 0 || grammarNullable(node.item!);
  if (node.type === "sequence") return (node.items ?? []).every(grammarNullable);
  if (node.type === "choice") return (node.branches ?? []).some(grammarNullable);
  if (node.type === "unordered") return (node.items ?? []).every(grammarNullable);
  return false;
}

function grammarUnambiguousKey(node: ArgumentGrammarNode): string | undefined {
  if (node.type === "literal" && node.text) return `literal:${node.text}`;
  if (node.type === "sequence" && node.items?.[0]) return grammarUnambiguousKey(node.items[0]);
  return undefined;
}

function assertArgumentGrammarNode(
  value: unknown,
  path: string,
  depth: number,
  counter: { nodes: number },
  allowCondition: boolean,
): asserts value is ArgumentGrammarNode {
  counter.nodes += 1;
  if (depth > ARGUMENT_GRAMMAR_MAX_DEPTH)
    throw grammarContractError(path, "grammar exceeds maximum depth");
  if (counter.nodes > ARGUMENT_GRAMMAR_MAX_NODES)
    throw grammarContractError(path, "grammar exceeds maximum size");
  const node = assertRecordShape(value, path);
  if (typeof node.type !== "string" || !ARGUMENT_GRAMMAR_NODE_TYPES.has(node.type))
    throw grammarContractError(path, `unknown node type ${String(node.type)}`);
  const allowed: Record<string, string[]> = {
    sequence: ["type", "items"],
    choice: ["type", "branches"],
    optional: ["type", "item"],
    repeat: ["type", "item", "min", "max"],
    literal: ["type", "text"],
    value: ["type", "name", "value_kind", "role"],
    unordered: ["type", "items"],
    condition: ["type"],
  };
  const extra = Object.keys(node).filter((key) => !allowed[node.type as string].includes(key));
  if (extra.length) throw grammarContractError(path, `unexpected fields ${extra.sort().join(",")}`);

  assertGrammarNodeBody(node, path, depth, counter, allowCondition);
}

function assertGrammarNodeBody(
  node: Record<string, unknown>,
  path: string,
  depth: number,
  counter: { nodes: number },
  allowCondition: boolean,
): void {
  if (node.type === "sequence")
    return assertGrammarSequence(node, path, depth, counter, allowCondition);
  if (node.type === "choice")
    return assertGrammarChoice(node, path, depth, counter, allowCondition);
  if (node.type === "optional" || node.type === "repeat")
    return assertGrammarRepeatable(node, path, depth, counter, allowCondition);
  if (node.type === "literal") {
    if (typeof node.text !== "string" || !node.text)
      throw grammarContractError(path, "literal requires a non-empty text");
    return;
  }
  if (node.type === "value") return assertGrammarValue(node, path);
  if (node.type === "unordered") {
    if (!Array.isArray(node.items) || node.items.length === 0)
      throw grammarContractError(path, "unordered requires a non-empty items list");
    node.items.forEach((child, index) => {
      assertArgumentGrammarNode(child, `${path}.items[${index}]`, depth + 1, counter, false);
    });
    return;
  }
  if (!allowCondition) throw grammarContractError(path, "condition is not valid in this position");
}

function assertGrammarSequence(
  node: Record<string, unknown>,
  path: string,
  depth: number,
  counter: { nodes: number },
  allowCondition: boolean,
): void {
  if (!Array.isArray(node.items) || node.items.length === 0)
    throw grammarContractError(path, "sequence requires a non-empty items list");
  const items = node.items as ArgumentGrammarNode[];
  items.forEach((child, index) => {
    const childPath = `${path}.items[${index}]`;
    assertArgumentGrammarNode(child, childPath, depth + 1, counter, allowCondition);
    if (child.type === "condition" && index !== items.length - 1)
      throw grammarContractError(childPath, "condition is only valid at a terminal boundary");
  });
}

function assertGrammarChoice(
  node: Record<string, unknown>,
  path: string,
  depth: number,
  counter: { nodes: number },
  allowCondition: boolean,
): void {
  if (!Array.isArray(node.branches) || node.branches.length === 0)
    throw grammarContractError(path, "choice requires a non-empty branches list");
  const seen = new Set<string>();
  node.branches.forEach((child, index) => {
    assertArgumentGrammarNode(
      child,
      `${path}.branches[${index}]`,
      depth + 1,
      counter,
      allowCondition,
    );
    const key = grammarUnambiguousKey(child);
    if (!key) return;
    if (seen.has(key)) throw grammarContractError(path, `duplicate unambiguous alternative ${key}`);
    seen.add(key);
  });
}

function assertGrammarRepeatable(
  node: Record<string, unknown>,
  path: string,
  depth: number,
  counter: { nodes: number },
  allowCondition: boolean,
): void {
  if (node.item === undefined)
    throw grammarContractError(path, `${String(node.type)} requires item`);
  assertArgumentGrammarNode(node.item, `${path}.item`, depth + 1, counter, allowCondition);
  if (node.type !== "repeat") return;
  const minimum = node.min ?? 0;
  if (!isGrammarInt(minimum) || minimum < 0)
    throw grammarContractError(path, "repeat min must be a non-negative integer");
  if (node.max !== undefined && (!isGrammarInt(node.max) || node.max < minimum))
    throw grammarContractError(path, "repeat max must be an integer >= min");
  if (grammarNullable(node.item))
    throw grammarContractError(path, "repeat of a possibly empty operand is not allowed");
}

function assertGrammarValue(node: Record<string, unknown>, path: string): void {
  if (typeof node.name !== "string" || !node.name)
    throw grammarContractError(path, "value requires a name");
  if (!ARGUMENT_VALUE_KINDS.some((kind) => kind === node.value_kind))
    throw grammarContractError(path, `unknown value_kind ${String(node.value_kind)}`);
  if (node.role !== undefined && (typeof node.role !== "string" || !node.role))
    throw grammarContractError(path, "role must be a non-empty string");
}

function assertArgumentGrammars(value: unknown, root = "validation_rules.argument_grammars"): void {
  for (const [directive, grammar] of Object.entries(assertRecordShape(value, root))) {
    assertArgumentGrammarNode(grammar, `${root}.${directive}`, 0, { nodes: 0 }, true);
  }
}

function assertActionArguments(value: unknown): void {
  const root = "validation_rules.action_arguments";
  for (const [name, raw] of Object.entries(assertRecordShape(value, root))) {
    const path = root + "." + name;
    const model = assertRecordShape(raw, path);
    assertArgumentModelContract(model, path);
    assertStringValue(model.signature, path + ".signature");
    const slots = model.slots as Record<string, unknown>[];
    if (
      typeof model.supports_condition !== "boolean" ||
      model.max_args !== slots.length ||
      model.min_args !== slots.filter((slot) => !slot.optional).length ||
      slots.some(
        (slot, i) =>
          (slot.requires_value && !slots[i + 1]?.optional) ||
          (slot.optional && !slots[i + 1]?.optional && i + 1 < slots.length),
      )
    )
      throw metadataContractError(path);
    if (model.parenthesized !== undefined)
      assertArgumentModelContract(
        { min_args: 1, slots: [model.parenthesized] },
        path + ".parenthesized",
      );
  }
}

function assertKeywordArgumentModels(value: unknown): void {
  const keywords = assertRecordShape(value, "keywords");
  for (const [name, value] of Object.entries(keywords)) {
    const path = `keywords.${name}`;
    const keyword = assertRecordShape(value, path);
    assertArgumentModelContract(keyword.argument_model, `${path}.argument_model`);
    if (keyword.variants !== undefined) {
      if (!Array.isArray(keyword.variants)) {
        throw metadataContractError(`${path}.variants`);
      }
      keyword.variants.forEach((value, index) => {
        const variantPath = `${path}.variants.${index}`;
        const variant = assertRecordShape(value, variantPath);
        assertArgumentModelContract(variant.argument_model, `${variantPath}.argument_model`);
      });
    }
  }
}

function assertValidationRuleContracts(rules: Record<string, unknown>): void {
  if (rules.check_dependencies !== undefined) assertCheckDependencies(rules.check_dependencies);
  if (rules.option_constraints !== undefined) assertOptionConstraints(rules.option_constraints);
  if (rules.lifecycle !== undefined) assertLifecycle(rules.lifecycle);
  if (rules.action_arguments !== undefined) assertActionArguments(rules.action_arguments);
  const statuses = rules.http_error_statuses;
  if (
    statuses !== undefined &&
    (!Array.isArray(statuses) ||
      !statuses.length ||
      statuses.some((code) => !Number.isInteger(code) || code < 200 || code > 599))
  )
    throw metadataContractError("validation_rules.http_error_statuses");
  if (rules.action_grammars !== undefined)
    assertArgumentGrammars(rules.action_grammars, "validation_rules.action_grammars");
  if (rules.argument_grammars !== undefined) assertArgumentGrammars(rules.argument_grammars);
}

function assertSchemaContract(value: unknown): asserts value is HaproxySchema {
  const data = assertRecordShape(value, "schema");
  if (!data.version || typeof data.version !== "string") {
    throw new Error("HAProxy schema is missing a version string");
  }
  if (!isRecord(data.sections)) {
    throw new Error("HAProxy schema is missing sections");
  }
  if (!isRecord(data.keywords)) {
    throw new Error("HAProxy schema is missing keywords");
  }
  assertKeywordArgumentModels(data.keywords);
  assertStatementRulesContract(data.statement_rules);
  if (!isRecord(data.address_policies)) {
    throw new Error("HAProxy schema is missing address_policies");
  }
  if (!Array.isArray(data.sample_types)) {
    throw new Error("HAProxy schema is missing sample_types");
  }
  if (!Array.isArray(data.sample_casts)) {
    throw new Error("HAProxy schema is missing sample_casts");
  }
  if (!isRecord(data.symbols)) {
    throw new Error("HAProxy schema is missing symbols");
  }
  if (!isRecord(data.semantic_groups)) {
    throw new Error("HAProxy schema is missing semantic_groups");
  }
  assertOptionalStringArrayValue(
    data.semantic_groups.sample_checkpoints,
    "semantic_groups.sample_checkpoints",
  );
  if (!isRecord(data.validation_rules)) {
    throw new Error("HAProxy schema is missing validation_rules");
  }
  assertValidationRuleContracts(data.validation_rules);
  if (!isRecord(data.keyword_groups)) {
    throw new Error("HAProxy schema is missing keyword_groups");
  }
  if (!isRecord(data.keyword_group_contexts)) {
    throw metadataContractError("keyword_group_contexts");
  }
  if (!isRecord(data.tokens)) {
    throw new Error("HAProxy schema is missing tokens");
  }
  if (!Array.isArray(data.logformat_slots) || data.logformat_slots.length === 0) {
    throw new Error("HAProxy schema is missing required generated metadata: logformat_slots");
  }
  assertAddressPoliciesContract(data.address_policies);
  assertBooleanMatrixValue(data.sample_casts, "sample_casts");
  assertStringArrayRecord(data.keyword_groups, "keyword_groups");
  assertNestedStringArrayRecord(data.keyword_group_contexts, "keyword_group_contexts");
  assertStringArrayRecord(data.tokens, "tokens");
  assertReferencePatternsContract(data.reference_patterns);
  assertSampleFunctionMapContract(data.sample_fetches, "sample_fetches");
  assertSampleFunctionMapContract(data.sample_converters, "sample_converters");
  assertLineLayoutContract(data.line_layout);
}

export function normalizeSchemaData(data: unknown): HaproxySchema {
  const raw = assertRecordShape(restoreArtifact(data, "schema"), "schema");
  if (raw.statement_rules === undefined) {
    raw.statement_rules = [];
  }
  if (raw.reference_patterns === undefined) {
    raw.reference_patterns = [];
  }
  if (raw.sample_fetches === undefined) {
    raw.sample_fetches = {};
  }
  if (raw.sample_converters === undefined) {
    raw.sample_converters = {};
  }
  if (raw.keyword_group_contexts === undefined) {
    raw.keyword_group_contexts = {};
  }
  if (raw.line_layout === undefined) {
    raw.line_layout = {};
  }
  assertSchemaContract(data);
  return data;
}
