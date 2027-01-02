/** Shared structured argument parser. VS Code types stay out of this module. */
import type { ParsedLine } from "../parser";
import { unquoteConfigToken } from "../parser/tokenUtils";
import type { ArgumentGrammarNode, HaproxySchema } from "../schema/types";

export type ArgumentGrammarState = "complete" | "incomplete" | "invalid" | "unsupported" | "budget";

export interface ArgumentGrammarCapture {
  name: string;
  role?: string;
  valueKind?: string;
  token: number;
  startToken: number;
  endToken: number;
  group: string;
  occurrence: number;
  text: string;
}

export interface ArgumentGrammarExpected {
  kind: "literal" | "value";
  text?: string;
  name?: string;
  valueKind?: string;
  role?: string;
}

export interface ArgumentGrammarError {
  reason: "missing" | "unknown" | "invalid" | "extra" | "duplicate-host" | "matcher";
  token: number;
  message: string;
  code: "missing-argument" | "unknown-value" | "extra-argument" | "invalid-value";
}

export interface ArgumentGrammarCursor {
  tokenIndex: number;
  character: number;
  prefix: string;
}

export interface ArgumentGrammarGroup {
  kind: string;
  literal: string;
  parent?: string;
  startToken: number;
  endToken: number;
  occurrence: number;
}

export interface ArgumentGrammarOperandSpan {
  token: number;
  start: number;
  end: number;
  name: string;
  role?: string;
  valueKind?: string;
  group: string;
  occurrence: number;
  text: string;
}

export interface ArgumentGrammarParse {
  key: string;
  start: number;
  end: number;
  captures: ArgumentGrammarCapture[];
  expected: ArgumentGrammarExpected[];
  active?: {
    name?: string;
    role?: string;
    group?: string;
    parent?: string;
    pending: boolean;
    token?: number;
    occurrence?: number;
    parameter?: number;
  };
  errors: ArgumentGrammarError[];
  conditionStart?: number;
  state: ArgumentGrammarState;
  canContinue: boolean;
  groups?: ArgumentGrammarGroup[];
}

export interface ArgumentGrammarLimits {
  maxTransitions?: number;
  maxStates?: number;
  maxDepth?: number;
}

interface CompiledNode {
  id: number;
  node: ArgumentGrammarNode;
  children: CompiledNode[];
  nullable: boolean;
  leading: ArgumentGrammarExpected[];
}

interface MatchResult {
  ok: boolean;
  cursor: TokenCursor;
  captures: ArgumentGrammarCapture[];
  groups: ArgumentGrammarGroup[];
  expected: ArgumentGrammarExpected[];
  errors: ArgumentGrammarError[];
  incomplete: boolean;
  conditionStart?: number;
  budget: boolean;
  started: boolean;
}

interface TokenCursor {
  index: number;
  bangOffset: number;
}

interface ParseBudget {
  transitions: number;
  states: number;
  maxTransitions: number;
  maxStates: number;
  maxDepth: number;
}

interface MatchContext {
  line: ParsedLine;
  stop: number;
  budget: ParseBudget;
  groupCounts: Map<string, number>;
}

const compiledCache = new WeakMap<HaproxySchema, Map<string, CompiledNode>>();
const MATCHERS = new Set([
  "status",
  "rstatus",
  "string",
  "rstring",
  "string-lf",
  "hdr",
  "fhdr",
  "custom",
]);
const INVERTIBLE_MATCHERS = new Set([
  "status",
  "rstatus",
  "string",
  "rstring",
  "string-lf",
  "hdr",
  "fhdr",
]);
const OK_STATUS = new Set(["l7ok", "l7okc", "l6ok", "l4ok"]);
const ERROR_STATUS = new Set(["l7okc", "l7rsp", "l7sts", "l6rsp", "l4con"]);
const TOUT_STATUS = new Set(["l7tout", "l6tout", "l4tout"]);
const HDR_METHODS = new Set(["str", "beg", "end", "sub", "reg"]);
const DEFAULT_LIMITS = { maxTransitions: 65536, maxStates: 64, maxDepth: 48 };
const INT_MAX = 2147483647;

function compile(node: ArgumentGrammarNode, nextId = { value: 1 }): CompiledNode {
  const compiled: CompiledNode = {
    id: nextId.value++,
    node,
    children: [],
    nullable: false,
    leading: [],
  };
  if (node.items) compiled.children = node.items.map((child) => compile(child, nextId));
  else if (node.branches) compiled.children = node.branches.map((child) => compile(child, nextId));
  else if (node.item) compiled.children = [compile(node.item, nextId)];
  compiled.nullable = nodeNullable(compiled);
  compiled.leading = leadingExpected(compiled);
  return compiled;
}

function nodeNullable(compiled: CompiledNode): boolean {
  const { node, children } = compiled;
  if (node.type === "optional" || node.type === "condition") return true;
  if (node.type === "repeat") return (node.min ?? 0) === 0 || Boolean(children[0]?.nullable);
  if (node.type === "sequence") return children.every((child) => child.nullable);
  if (node.type === "choice") return children.some((child) => child.nullable);
  if (node.type === "unordered") return children.every((child) => child.nullable);
  return false;
}

function leadingExpected(compiled: CompiledNode): ArgumentGrammarExpected[] {
  const { node, children } = compiled;
  if (node.type === "literal" && node.text) return [expectedLiteral(node.text)];
  if (node.type === "value") return [expectedValue(node)];
  if (node.type === "sequence") {
    const out: ArgumentGrammarExpected[] = [];
    for (const child of children) {
      out.push(...child.leading);
      if (!child.nullable) break;
    }
    return uniqueExpected(out);
  }
  if (node.type === "choice" || node.type === "unordered")
    return uniqueExpected(children.flatMap((child) => child.leading));
  if ((node.type === "optional" || node.type === "repeat") && children[0])
    return children[0].leading;
  if (node.type === "condition") return [expectedLiteral("if"), expectedLiteral("unless")];
  return [];
}

export function compiledArgumentGrammar(
  schema: HaproxySchema,
  key: string,
): CompiledNode | undefined {
  const rules = schema.validation_rules;
  const grammars =
    rules.action_grammars && Object.hasOwn(rules.action_grammars, key)
      ? rules.action_grammars
      : rules.argument_grammars;
  if (!grammars || !Object.hasOwn(grammars, key) || grammars[key] === undefined) return;
  let byKey = compiledCache.get(schema);
  if (!byKey) {
    byKey = new Map();
    compiledCache.set(schema, byKey);
  }
  let compiled = byKey.get(key);
  if (!compiled) {
    compiled = compile(grammars[key]);
    byKey.set(key, compiled);
  }
  return compiled;
}

export function argumentGrammarKey(schema: HaproxySchema, keyword: string): string | undefined {
  const grammars = schema.validation_rules.argument_grammars;
  if (!grammars) return;
  const key = keyword.toLowerCase();
  return Object.hasOwn(grammars, key) ? key : undefined;
}

function rawToken(line: ParsedLine, index: number): string {
  const text = line.tokens[index]?.text;
  return typeof text === "string" ? text : "";
}

function decoded(line: ParsedLine, index: number): string {
  return unquoteConfigToken(rawToken(line, index));
}

function inversionParts(text: string): { bangs: number; rest: string } {
  let bangs = 0;
  while (bangs < text.length && text[bangs] === "!") bangs += 1;
  return { bangs, rest: text.slice(bangs) };
}

function cursorText(line: ParsedLine, cursor: TokenCursor): string {
  const raw = decoded(line, cursor.index);
  if (!cursor.bangOffset) return raw;
  return raw.slice(cursor.bangOffset);
}

function atEnd(cursor: TokenCursor, stop: number): boolean {
  return cursor.index >= stop;
}

function advance(cursor: TokenCursor): TokenCursor {
  return { index: cursor.index + 1, bangOffset: 0 };
}

function expectedLiteral(text: string): ArgumentGrammarExpected {
  return { kind: "literal", text };
}

function expectedValue(node: ArgumentGrammarNode): ArgumentGrammarExpected {
  return {
    kind: "value",
    name: node.name,
    valueKind: node.value_kind,
    role: node.role,
  };
}

function firstExpected(compiled: CompiledNode): ArgumentGrammarExpected[] {
  return compiled.leading;
}

function uniqueExpected(items: ArgumentGrammarExpected[]): ArgumentGrammarExpected[] {
  const seen = new Set<string>();
  const out: ArgumentGrammarExpected[] = [];
  for (const item of items) {
    const key = `${item.kind}:${item.text ?? ""}:${item.name ?? ""}:${item.role ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

interface MatchFrame {
  captures: number;
  groups: number;
  counts: Map<string, number>;
}

function checkpoint(
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
  counts: Map<string, number>,
): MatchFrame {
  return { captures: captures.length, groups: groups.length, counts: new Map(counts) };
}

function rollback(
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
  ctx: MatchContext,
  frame: MatchFrame,
): void {
  captures.length = frame.captures;
  groups.length = frame.groups;
  ctx.groupCounts = new Map(frame.counts);
}

function snapshot(result: MatchResult, frame: MatchFrame): MatchResult {
  return {
    ...result,
    captures: result.captures.slice(frame.captures),
    groups: result.groups.slice(frame.groups),
    errors: result.errors.slice(),
    expected: result.expected.slice(),
  };
}

function commitDelta(
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
  delta: MatchResult,
): MatchResult {
  captures.push(...delta.captures);
  groups.push(...delta.groups);
  return { ...delta, captures, groups };
}

function failBudget(
  cursor: TokenCursor,
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
): MatchResult {
  return {
    ok: false,
    cursor,
    captures,
    groups,
    expected: [],
    errors: [],
    incomplete: false,
    budget: true,
    started: false,
  };
}

function emptyFail(
  cursor: TokenCursor,
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
  expected: ArgumentGrammarExpected[],
  incomplete: boolean,
  started = false,
): MatchResult {
  return {
    ok: false,
    cursor,
    captures,
    groups,
    expected,
    errors: [],
    incomplete,
    budget: false,
    started,
  };
}

function literalEquals(actual: string, wanted: string): boolean {
  return actual === wanted;
}

function matchLiteral(
  node: ArgumentGrammarNode,
  ctx: MatchContext,
  cursor: TokenCursor,
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
): MatchResult {
  const wanted = node.text ?? "";
  if (atEnd(cursor, ctx.stop)) {
    return emptyFail(cursor, captures, groups, [expectedLiteral(wanted)], true);
  }
  const text = cursorText(ctx.line, cursor);
  if (wanted === "!" && !cursor.bangOffset && text.startsWith("!")) {
    // HAProxy rescans after each standalone inversion token. Keep an attached
    // prefix on its physical token so ranges still refer to the original word.
    let next = cursor;
    while (!atEnd(next, ctx.stop) && /^!+$/.test(decoded(ctx.line, next.index))) {
      next = advance(next);
    }
    const parts = inversionParts(atEnd(next, ctx.stop) ? "" : decoded(ctx.line, next.index));
    if (parts.rest === "custom" || (parts.bangs && !INVERTIBLE_MATCHERS.has(parts.rest)))
      return emptyFail(next, captures, groups, [], false, true);
    return {
      ok: true,
      cursor: { index: next.index, bangOffset: parts.bangs },
      captures,
      groups,
      expected: [],
      errors: [],
      incomplete: false,
      budget: false,
      started: true,
    };
  }
  if (literalEquals(text, wanted)) {
    return {
      ok: true,
      cursor: advance(cursor),
      captures,
      groups,
      expected: [],
      errors: [],
      incomplete: false,
      budget: false,
      started: true,
    };
  }
  return emptyFail(cursor, captures, groups, [expectedLiteral(wanted)], false);
}

function matchValue(
  node: ArgumentGrammarNode,
  ctx: MatchContext,
  cursor: TokenCursor,
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
  group: string,
  occurrence: number,
): MatchResult {
  if (atEnd(cursor, ctx.stop) || cursor.bangOffset) {
    return emptyFail(cursor, captures, groups, [expectedValue(node)], true, true);
  }
  const text = decoded(ctx.line, cursor.index);
  captures.push({
    name: node.name ?? "value",
    role: node.role,
    valueKind: node.value_kind,
    token: cursor.index,
    startToken: cursor.index,
    endToken: cursor.index + 1,
    group,
    occurrence,
    text,
  });
  const problem = typedValueProblem(node, text, group);
  const unknownMethod = node.role === "hdr-match" && !HDR_METHODS.has(text);
  const enumRole =
    node.role === "ok-status" || node.role === "error-status" || node.role === "tout-status";
  return {
    ok: true,
    cursor: advance(cursor),
    captures,
    groups,
    expected: [],
    errors: problem
      ? [
          {
            reason: "invalid",
            token: cursor.index,
            message:
              "Expected " +
              problem +
              " for '" +
              (node.role === "hdr-match" ? "-m" : group || node.name) +
              "'.",
            code: unknownMethod || enumRole ? "unknown-value" : "invalid-value",
          },
        ]
      : [],
    incomplete: false,
    budget: false,
    started: true,
  };
}

function matchNode(
  compiled: CompiledNode,
  ctx: MatchContext,
  cursor: TokenCursor,
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
  depth: number,
  group: string,
  occurrence: number,
): MatchResult {
  ctx.budget.transitions += 1;
  if (
    ctx.budget.transitions > ctx.budget.maxTransitions ||
    ctx.budget.states > ctx.budget.maxStates ||
    depth > ctx.budget.maxDepth
  ) {
    return failBudget(cursor, captures, groups);
  }
  const { node, children } = compiled;
  if (node.type === "literal") return matchLiteral(node, ctx, cursor, captures, groups);
  if (node.type === "value")
    return matchValue(node, ctx, cursor, captures, groups, group, occurrence);
  if (node.type === "condition") {
    if (!atEnd(cursor, ctx.stop) && /^(if|unless)$/.test(cursorText(ctx.line, cursor))) {
      return {
        ok: true,
        cursor,
        captures,
        groups,
        expected: [],
        errors: [],
        incomplete: false,
        conditionStart: cursor.index,
        budget: false,
        started: false,
      };
    }
    return {
      ok: true,
      cursor,
      captures,
      groups,
      expected: [],
      errors: [],
      incomplete: false,
      budget: false,
      started: false,
    };
  }

  if (node.type === "optional") {
    const matched = matchNode(
      children[0],
      ctx,
      cursor,
      captures,
      groups,
      depth + 1,
      group,
      occurrence,
    );
    if (matched.budget) return matched;
    if (matched.ok) return matched;
    if (matched.started || matched.cursor.index > cursor.index || matched.cursor.bangOffset) {
      return matched;
    }
    return {
      ok: true,
      cursor,
      captures,
      groups,
      expected: matched.expected,
      errors: [],
      incomplete: false,
      budget: false,
      started: false,
    };
  }

  if (node.type === "sequence")
    return matchSequence(compiled, ctx, cursor, captures, groups, depth, group, occurrence);
  if (node.type === "choice")
    return matchChoice(compiled, ctx, cursor, captures, groups, depth, group, occurrence);
  if (node.type === "repeat")
    return matchRepeat(compiled, ctx, cursor, captures, groups, depth, group, occurrence);
  if (node.type === "unordered")
    return matchUnordered(compiled, ctx, cursor, captures, groups, depth, group, occurrence);

  return emptyFail(cursor, captures, groups, [], false);
}

function sequenceGroup(
  compiled: CompiledNode,
  fallback: string,
): { group: string; occurrenceDelta: boolean } {
  const first = compiled.children[0];
  if (
    first?.node.type === "literal" &&
    first.node.text &&
    first.node.text !== "-m" &&
    first.node.text !== "!"
  ) {
    return { group: first.node.text, occurrenceDelta: true };
  }
  return { group: fallback, occurrenceDelta: false };
}

function matchSequence(
  compiled: CompiledNode,
  ctx: MatchContext,
  cursor: TokenCursor,
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
  depth: number,
  group: string,
  occurrence: number,
): MatchResult {
  const identified = sequenceGroup(compiled, group);
  const currentGroup = identified.group;
  let currentOccurrence = occurrence;
  let recorded: ArgumentGrammarGroup | undefined;
  if (identified.occurrenceDelta) {
    currentOccurrence = ctx.groupCounts.get(currentGroup) ?? 0;
  }
  let currentCursor = cursor;
  let currentCaptures = captures;
  const errors: ArgumentGrammarError[] = [];
  const skippedExpected: ArgumentGrammarExpected[] = [];
  let childExpected: ArgumentGrammarExpected[] = [];
  let conditionStart: number | undefined;
  let started = false;
  for (const child of compiled.children) {
    const matched = matchNode(
      child,
      ctx,
      currentCursor,
      currentCaptures,
      groups,
      depth + 1,
      currentGroup,
      currentOccurrence,
    );
    if (matched.budget) return matched;
    if (!matched.ok) {
      return sequenceFailure(
        compiled,
        cursor,
        currentCursor,
        currentGroup,
        group,
        matched,
        skippedExpected,
        started,
      );
    }
    if (skippedAtEnd(matched, currentCursor, ctx.stop)) skippedExpected.push(...matched.expected);
    else if (child.node.type !== "condition") childExpected = matched.expected;
    if (matched.started && identified.occurrenceDelta && !recorded) {
      currentOccurrence = ctx.groupCounts.get(currentGroup) ?? 0;
      ctx.groupCounts.set(currentGroup, currentOccurrence + 1);
      recorded = {
        kind: currentGroup,
        literal: currentGroup,
        parent: group || undefined,
        startToken: cursor.index,
        endToken: matched.cursor.index,
        occurrence: currentOccurrence,
      };
      groups.push(recorded);
    }
    currentCursor = matched.cursor;
    currentCaptures = matched.captures;
    errors.push(...matched.errors);
    started = started || matched.started;
    if (matched.conditionStart !== undefined) conditionStart = matched.conditionStart;
  }
  if (recorded) recorded.endToken = currentCursor.index;
  return {
    ok: true,
    cursor: currentCursor,
    captures: currentCaptures,
    groups,
    expected: uniqueExpected([...skippedExpected, ...childExpected]),
    errors,
    incomplete: false,
    conditionStart,
    budget: false,
    started,
  };
}

function skippedAtEnd(matched: MatchResult, currentCursor: TokenCursor, stop: number): boolean {
  return (
    !matched.started &&
    matched.expected.length > 0 &&
    matched.cursor.index === currentCursor.index &&
    matched.cursor.bangOffset === currentCursor.bangOffset &&
    atEnd(currentCursor, stop)
  );
}

function sequenceFailure(
  compiled: CompiledNode,
  cursor: TokenCursor,
  currentCursor: TokenCursor,
  currentGroup: string,
  group: string,
  matched: MatchResult,
  skippedExpected: ArgumentGrammarExpected[],
  started: boolean,
): MatchResult {
  const introducer =
    compiled.children[0]?.node.type === "literal" && compiled.children[0].node.text
      ? compiled.children[0].node.text
      : group || "argument";
  const lastToken = Math.max(
    cursor.index,
    matched.cursor.index - (matched.cursor.bangOffset ? 0 : 1),
    0,
  );
  return {
    ok: false,
    cursor: matched.started ? matched.cursor : currentCursor,
    captures: matched.captures,
    groups: matched.groups,
    expected: uniqueExpected([...skippedExpected, ...matched.expected]),
    errors:
      matched.incomplete && !matched.errors.length
        ? [
            {
              reason: "missing",
              token: lastToken,
              message: missingMessage(introducer, currentGroup, matched.expected),
              code: "missing-argument",
            },
          ]
        : matched.errors,
    incomplete: matched.incomplete,
    budget: false,
    started: started || matched.started,
  };
}

function requiredFirstLiteral(compiled: CompiledNode): string | undefined {
  const { node, children } = compiled;
  if (node.type === "literal") return node.text ?? "";
  if (node.type === "sequence" && children[0] && children[0].node.type !== "optional")
    return requiredFirstLiteral(children[0]);
  return undefined;
}

function selectableBranches(
  children: CompiledNode[],
  ctx: MatchContext,
  cursor: TokenCursor,
): CompiledNode[] {
  if (atEnd(cursor, ctx.stop)) return children;
  const text = cursorText(ctx.line, cursor);
  const inverted = !cursor.bangOffset && inversionParts(decoded(ctx.line, cursor.index)).bangs > 0;
  const selected = children.filter((child) => {
    const first = requiredFirstLiteral(child);
    if (first === undefined) return true;
    if (first === text) return true;
    if (inverted && first === "!") return true;
    if (
      inverted &&
      MATCHERS.has(first) &&
      inversionParts(decoded(ctx.line, cursor.index)).rest === first
    )
      return true;
    return false;
  });
  return selected.length ? selected : children;
}

function betterPartial(left: MatchResult, right: MatchResult): MatchResult {
  if (right.cursor.index !== left.cursor.index) {
    return right.cursor.index > left.cursor.index ? right : left;
  }
  return left;
}

function matchChoice(
  compiled: CompiledNode,
  ctx: MatchContext,
  cursor: TokenCursor,
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
  depth: number,
  group: string,
  occurrence: number,
): MatchResult {
  const children = selectableBranches(compiled.children, ctx, cursor);
  ctx.budget.states += children.length;
  if (ctx.budget.states > ctx.budget.maxStates) {
    ctx.budget.states -= children.length;
    return failBudget(cursor, captures, groups);
  }
  const frame = checkpoint(captures, groups, ctx.groupCounts);
  try {
    const viable: MatchResult[] = [];
    const expected: ArgumentGrammarExpected[] = [];
    const startedPartials: MatchResult[] = [];
    let bestPartial: MatchResult | undefined;
    let incomplete = atEnd(cursor, ctx.stop);
    for (const child of children) {
      rollback(captures, groups, ctx, frame);
      const matched = matchNode(child, ctx, cursor, captures, groups, depth + 1, group, occurrence);
      if (matched.budget) {
        rollback(captures, groups, ctx, frame);
        return matched;
      }
      expected.push(...matched.expected);
      if (!matched.started) expected.push(...child.leading);
      if (matched.incomplete) incomplete = true;
      if (matched.ok) viable.push(snapshot(matched, frame));
      else if (matched.started || matched.incomplete) {
        const candidate = snapshot(matched, frame);
        if (matched.started) startedPartials.push(candidate);
        bestPartial = bestPartial ? betterPartial(bestPartial, candidate) : candidate;
      }
    }
    rollback(captures, groups, ctx, frame);
    if (viable.length === 1) {
      ctx.groupCounts = restoreCounts(viable[0].groups, frame.counts);
      return commitDelta(captures, groups, viable[0]);
    }
    if (viable.length > 1) {
      viable.sort((left, right) => {
        const leftClean = left.errors.length === 0 ? 1 : 0;
        const rightClean = right.errors.length === 0 ? 1 : 0;
        if (leftClean !== rightClean) return rightClean - leftClean;
        return right.cursor.index - left.cursor.index;
      });
      ctx.groupCounts = restoreCounts(viable[0].groups, frame.counts);
      return commitDelta(captures, groups, viable[0]);
    }
    if (bestPartial) {
      ctx.groupCounts = restoreCounts(bestPartial.groups, frame.counts);
      return commitDelta(captures, groups, {
        ...bestPartial,
        expected: uniqueExpected(
          startedPartials.length
            ? startedPartials.flatMap((item) => item.expected)
            : [...expected, ...bestPartial.expected],
        ),
        incomplete: bestPartial.incomplete || incomplete,
      });
    }
    return emptyFail(cursor, captures, groups, uniqueExpected(expected), incomplete);
  } finally {
    ctx.budget.states -= children.length;
  }
}

function restoreCounts(
  groups: ArgumentGrammarGroup[],
  fallback: Map<string, number>,
): Map<string, number> {
  const counts = new Map(fallback);
  for (const group of groups) {
    counts.set(group.literal, Math.max(counts.get(group.literal) ?? 0, group.occurrence + 1));
  }
  return counts;
}

function matchRepeat(
  compiled: CompiledNode,
  ctx: MatchContext,
  cursor: TokenCursor,
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
  depth: number,
  group: string,
  occurrence: number,
): MatchResult {
  const minimum = compiled.node.min ?? 0;
  const maximum = compiled.node.max;
  let currentCursor = cursor;
  let currentCaptures = captures;
  let currentGroups = groups;
  const errors: ArgumentGrammarError[] = [];
  let count = 0;
  let expected: ArgumentGrammarExpected[] = firstExpected(compiled.children[0]);
  let started = false;
  while (maximum === undefined || count < maximum) {
    if (atEnd(currentCursor, ctx.stop)) break;
    const before = currentCursor;
    const matched = matchNode(
      compiled.children[0],
      ctx,
      currentCursor,
      currentCaptures,
      currentGroups,
      depth + 1,
      group,
      occurrence,
    );
    if (matched.budget) return matched;
    if (!matched.ok) {
      if (matched.started || (matched.incomplete && count >= minimum)) {
        return {
          ok: false,
          cursor: matched.cursor,
          captures: matched.captures,
          groups: matched.groups,
          expected: matched.expected,
          errors: [...errors, ...matched.errors],
          incomplete: matched.incomplete,
          budget: false,
          started: true,
        };
      }
      expected = matched.expected.length ? matched.expected : expected;
      break;
    }
    if (matched.cursor.index === before.index && matched.cursor.bangOffset === before.bangOffset)
      break;
    currentCursor = matched.cursor;
    currentCaptures = matched.captures;
    currentGroups = matched.groups;
    errors.push(...matched.errors);
    started = true;
    count += 1;
  }
  if (count < minimum) {
    return {
      ok: false,
      cursor: currentCursor,
      captures: currentCaptures,
      groups: currentGroups,
      expected,
      errors,
      incomplete: atEnd(currentCursor, ctx.stop),
      budget: false,
      started,
    };
  }
  return {
    ok: true,
    cursor: currentCursor,
    captures: currentCaptures,
    groups: currentGroups,
    expected: count === maximum ? [] : expected,
    errors,
    incomplete: false,
    budget: false,
    started,
  };
}

function slotLimit(child: CompiledNode): { min: number; max: number } {
  if (child.node.type === "repeat") {
    return { min: child.node.min ?? 0, max: child.node.max ?? Number.POSITIVE_INFINITY };
  }
  if (child.node.type === "optional") return { min: 0, max: 1 };
  return { min: 1, max: 1 };
}

function unorderedExpected(
  remaining: Array<{ child: CompiledNode; used: number; min: number; max: number }>,
): ArgumentGrammarExpected[] {
  const missingRequired = remaining.filter((slot) => slot.used < slot.min);
  const eligible = remaining.filter((slot) => slot.used < slot.max);
  const source = missingRequired.length ? [...missingRequired, ...eligible] : eligible;
  return uniqueExpected(source.flatMap((slot) => firstExpected(slot.child)));
}

function matchUnordered(
  compiled: CompiledNode,
  ctx: MatchContext,
  cursor: TokenCursor,
  captures: ArgumentGrammarCapture[],
  groups: ArgumentGrammarGroup[],
  depth: number,
  group: string,
  occurrence: number,
): MatchResult {
  const remaining = compiled.children.map((child) => ({
    child,
    used: 0,
    ...slotLimit(child),
  }));
  let currentCursor = cursor;
  let currentCaptures = captures;
  let currentGroups = groups;
  const errors: ArgumentGrammarError[] = [];
  let continuation: ArgumentGrammarExpected[] = [];
  let started = false;
  while (!atEnd(currentCursor, ctx.stop)) {
    let progressed = false;
    for (const slot of remaining) {
      if (slot.used >= slot.max) continue;
      const before = currentCursor;
      // Each unordered visit consumes one occurrence. Re-entering a
      // repeat must neither restart its minimum nor reset its maximum.
      const matched = matchNode(
        slot.child.node.type === "repeat" ? slot.child.children[0] : slot.child,
        ctx,
        currentCursor,
        currentCaptures,
        currentGroups,
        depth + 1,
        group,
        occurrence,
      );
      if (matched.budget) return matched;
      if (matched.started && (matched.incomplete || !matched.ok)) {
        return {
          ok: false,
          cursor: matched.cursor,
          captures: matched.captures,
          groups: matched.groups,
          expected: matched.expected,
          errors: [...errors, ...matched.errors],
          incomplete: matched.incomplete,
          budget: false,
          started: true,
        };
      }
      if (
        matched.ok &&
        (matched.cursor.index > before.index || matched.cursor.bangOffset !== before.bangOffset)
      ) {
        currentCursor = matched.cursor;
        currentCaptures = matched.captures;
        currentGroups = matched.groups;
        errors.push(...matched.errors);
        continuation = matched.expected;
        slot.used += 1;
        started = true;
        progressed = true;
        break;
      }
    }
    if (!progressed) break;
  }
  const missingRequired = remaining.filter((slot) => slot.used < slot.min);
  if (missingRequired.length) {
    return {
      ok: false,
      cursor: currentCursor,
      captures: currentCaptures,
      groups: currentGroups,
      expected: uniqueExpected([...unorderedExpected(remaining), ...continuation]),
      errors,
      incomplete: atEnd(currentCursor, ctx.stop),
      budget: false,
      started,
    };
  }
  return {
    ok: true,
    cursor: currentCursor,
    captures: currentCaptures,
    groups: currentGroups,
    expected: uniqueExpected([...unorderedExpected(remaining), ...continuation]),
    errors,
    incomplete: false,
    budget: false,
    started,
  };
}

function signedDecimal(text: string): string | undefined {
  if (!/^[+-]?\d+$/.test(text)) return;
  return text;
}

function compareMagnitude(digits: string, limitDigits: string): number {
  if (digits.length !== limitDigits.length) return digits.length > limitDigits.length ? 1 : -1;
  if (digits === limitDigits) return 0;
  return digits > limitDigits ? 1 : -1;
}

function compareDecimal(text: string, limit: number): number {
  const negative = text.startsWith("-");
  const digits = text.replace(/^[+-]/, "").replace(/^0+(?=\d)/, "");
  if (negative && limit >= 0) return digits === "0" ? 0 : -1;
  if (!negative && limit < 0) return 1;
  const magnitude = compareMagnitude(digits, String(Math.abs(limit)));
  return negative ? -magnitude : magnitude;
}

function minRecvProblem(text: string): string | undefined {
  const decimal = signedDecimal(text);
  if (!decimal) return "an integer of -1 or greater";
  if (compareDecimal(decimal, -1) < 0 || compareDecimal(decimal, INT_MAX) > 0)
    return "an integer from -1 to 2147483647";
  return;
}

function roleValueProblem(role: string | undefined, text: string): string | undefined {
  if (role === "status-list") return statusListProblem(text);
  if (role === "min-recv") return minRecvProblem(text);
  if (role === "ok-status" && !OK_STATUS.has(text.toLowerCase()))
    return "one of L4OK, L6OK, L7OK, L7OKC";
  if (role === "error-status" && !ERROR_STATUS.has(text.toLowerCase()))
    return "one of L4CON, L6RSP, L7OKC, L7RSP, L7STS";
  if (role === "tout-status" && !TOUT_STATUS.has(text.toLowerCase()))
    return "one of L4TOUT, L6TOUT, L7TOUT";
  if (role === "hdr-match" && !HDR_METHODS.has(text)) return "one of str, beg, end, sub, reg";
  return;
}

function typedValueProblem(
  node: ArgumentGrammarNode,
  text: string,
  group: string,
): string | undefined {
  if (!text) return "a non-empty value";
  // These C actions use atoi/atol, which read a decimal prefix. Other
  // integer operands still require a complete number.
  const number = Number.parseInt(text, 10);
  if (node.role === "redirect-code")
    return [301, 302, 303, 307, 308].includes(number)
      ? undefined
      : "one of 301, 302, 303, 307 or 308";
  if (node.role === "reply-status")
    return number >= 200 && number <= 599 ? undefined : "a status from 200 to 599";
  if (node.role === "capture-length") return number > 0 ? undefined : "a positive capture length";
  const roleProblem = roleValueProblem(node.role, text);
  if (roleProblem) return roleProblem;
  if (node.value_kind === "integer" && !/^[+-]?\d+$/.test(text)) return "an integer";
  if (node.role === "hdr-match" && text === "reg" && (group === "name-lf" || group === "value-lf"))
    return "a non-regex method (str, beg, end or sub) for the " + group + " pattern";
  return;
}

export function statusListProblem(value: string): string | undefined {
  if (!value) return "a status code or range";
  for (const part of value.split(",")) {
    if (part === "") continue;
    const range = part.split("-");
    if (range.length === 1) {
      if (!/^\d+$/.test(range[0])) return "a list of status codes or ranges";
      continue;
    }
    if (range.length !== 2 || !/^\d+$/.test(range[0]) || !/^\d+$/.test(range[1]))
      return "a list of status codes or ranges";
    if (compareDecimal(range[0], Number(range[1])) > 0) return "an inclusive status range";
  }
  return;
}

function missingMessage(
  introducer: string,
  group: string,
  expected: ArgumentGrammarExpected[],
): string {
  if (
    introducer === "expect" ||
    (introducer === "argument" && expected.some((item) => item.text && MATCHERS.has(item.text)))
  )
    return "'http-check expect' requires a matcher.";
  if (introducer === "-m") return "Expected a matching method after '-m' for '" + group + "'.";
  if (introducer === "hdr" || introducer === "fhdr") {
    const operand = expected.find((item) => item.kind === "value");
    if (!operand) return "Expected 'name' or 'name-lf' after '" + introducer + "'.";
    return operand.name === "name"
      ? "Expected a header name after 'hdr' in 'http-check send'."
      : "Expected a header value after the header name in 'http-check send'.";
  }
  const value = expected.find((item) => item.kind === "value");
  if (introducer === "argument") return "Missing a required argument.";
  const operandNames: Record<string, string> = {
    name: "a header name pattern",
    "name-lf": "a header name pattern",
    value: "a header value pattern",
    "value-lf": "a header value pattern",
    "status-code": "a sample expression",
    "min-recv": "a byte count",
    "uri-lf": "a URI log format",
    uri: "a URI",
    comment: "a comment",
    "body-lf": "a body log format",
    "on-success": "a log format",
    "on-error": "a log format",
  };
  return (
    "Expected " +
    (operandNames[introducer] ?? "a " + (value?.name ?? "value")) +
    " after '" +
    introducer +
    "'."
  );
}

function applySemanticChecks(key: string, parse: ArgumentGrammarParse): void {
  if (key === "http-check send") {
    const hosts = parse.captures.filter(
      (capture) =>
        capture.group === "hdr" && capture.name === "name" && capture.text.toLowerCase() === "host",
    );
    if (hosts.length > 1) {
      parse.errors.push({
        reason: "duplicate-host",
        token: hosts[1].token,
        message: "'Host' header already defined.",
        code: "invalid-value",
      });
      parse.state = "invalid";
    }
  }
  if (key === "http-check expect") {
    const matchers = (parse.groups ?? []).filter((group) => MATCHERS.has(group.literal));
    if (matchers.length > 1) {
      parse.errors = parse.errors.filter((error) => error.code !== "unknown-value");
      parse.errors.push({
        reason: "matcher",
        token: matchers[1].startToken,
        message: "'http-check expect' accepts only one matcher.",
        code: "extra-argument",
      });
      parse.state = "invalid";
    }
    if (matchers.length === 0) {
      if (
        !parse.errors.some(
          (error) => error.code === "missing-argument" || error.code === "unknown-value",
        )
      ) {
        parse.errors.push({
          reason: "matcher",
          token: Math.max(parse.start - 1, 0),
          message: "'http-check expect' requires a matcher.",
          code: "missing-argument",
        });
      }
      if (parse.state === "complete") parse.state = "incomplete";
    }
  }
}

function projectCursor(parse: ArgumentGrammarParse, prefix: string): ArgumentGrammarParse {
  if (!prefix) return parse;
  const { bangs, rest } = inversionParts(prefix);
  if (bangs) {
    // Only the matcher slot accepts inversion. In particular, never
    // manufacture !status-code, !comment or an inverted send option.
    const canInvert =
      parse.key === "http-check expect" &&
      parse.expected.some(
        (item) => item.text === "!" || (item.text && INVERTIBLE_MATCHERS.has(item.text)),
      );
    return {
      ...parse,
      expected: canInvert
        ? parse.expected.filter(
            (item) =>
              item.text &&
              INVERTIBLE_MATCHERS.has(item.text) &&
              item.text.startsWith(rest.toLowerCase()),
          )
        : [],
    };
  }
  return {
    ...parse,
    expected: parse.expected.filter((item) =>
      item.kind === "literal"
        ? (item.text ?? "").toLowerCase().startsWith(rest.toLowerCase())
        : true,
    ),
  };
}

function activeFromParse(
  parse: ArgumentGrammarParse,
  stop: number,
): ArgumentGrammarParse["active"] {
  const pendingValue = parse.expected.find((item) => item.kind === "value");
  const lastGroup = parse.groups?.[parse.groups.length - 1];
  const lastCapture = parse.captures[parse.captures.length - 1];
  if (pendingValue) {
    return {
      name: pendingValue.name,
      role: pendingValue.role,
      group: lastGroup?.literal ?? lastCapture?.group,
      parent: lastGroup?.parent,
      pending: true,
      token: lastCapture?.token,
      occurrence: lastGroup?.occurrence ?? lastCapture?.occurrence,
      parameter: lastGroup
        ? parse.captures.filter(
            (capture) =>
              capture.group === lastGroup.literal && capture.occurrence === lastGroup.occurrence,
          ).length
        : 0,
    };
  }
  if (parse.state === "complete") {
    return { pending: true };
  }
  if (lastCapture) {
    const owner = parse.groups?.find(
      (group) => group.literal === lastCapture.group && group.occurrence === lastCapture.occurrence,
    );
    return {
      name: lastCapture.name,
      role: lastCapture.role,
      group: lastCapture.group,
      parent: owner?.parent,
      pending: parse.state === "incomplete",
      token: lastCapture.token,
      occurrence: lastCapture.occurrence,
    };
  }
  return stop > parse.start
    ? { pending: false, group: lastGroup?.literal, parent: lastGroup?.parent }
    : { pending: true };
}

function finishParse(
  key: string,
  compiled: CompiledNode,
  line: ParsedLine,
  start: number,
  stop: number,
  matched: MatchResult,
): ArgumentGrammarParse {
  const parse: ArgumentGrammarParse = {
    key,
    start,
    end: matched.cursor.index,
    captures: matched.captures,
    expected: uniqueExpected(matched.expected),
    errors: [...matched.errors],
    conditionStart: matched.conditionStart,
    state: "complete",
    canContinue: matched.cursor.index >= stop && !matched.cursor.bangOffset,
    groups: matched.groups,
  };
  applyMatchOutcome(parse, compiled, line, start, stop, matched);
  if (parse.state === "budget" || parse.conditionStart !== undefined) return parse;
  if (parse.errors.some((error) => error.reason === "missing")) parse.state = "incomplete";
  applySemanticChecks(key, parse);
  parse.active = activeFromParse(parse, stop);
  return parse;
}

function applyMatchOutcome(
  parse: ArgumentGrammarParse,
  compiled: CompiledNode,
  line: ParsedLine,
  start: number,
  stop: number,
  matched: MatchResult,
): void {
  if (matched.budget) {
    parse.state = "budget";
    parse.errors = [];
    return;
  }
  if (matched.conditionStart !== undefined) {
    parse.end = matched.conditionStart;
    parse.state = matched.errors.length ? "invalid" : "complete";
    parse.canContinue = false;
    return;
  }
  if (!matched.ok && matched.incomplete) {
    parse.state = "incomplete";
    if (parse.errors.length === 0) {
      parse.errors.push({
        reason: "missing",
        token: Math.max(start - 1, Math.min(stop, line.tokens.length) - 1, 0),
        message: `'${parse.key}' is missing a required argument.`,
        code: "missing-argument",
      });
    }
    return;
  }
  if (!matched.ok) {
    parse.state = "invalid";
    if (parse.errors.length === 0) {
      const token = Math.min(matched.cursor.index, Math.max(start, stop - 1));
      parse.errors.push({
        reason: "unknown",
        token: Math.max(0, token),
        message: `Unexpected argument '${rawToken(line, token)}' for '${parse.key}'.`,
        code: "unknown-value",
      });
    }
    return;
  }
  if (matched.cursor.index < stop || matched.cursor.bangOffset) {
    parse.state = "invalid";
    const token = Math.min(matched.cursor.index, Math.max(0, stop - 1));
    const actual = decoded(line, token);
    const rest = inversionParts(actual).rest;
    const known = firstExpected(compiled).some(
      (item) => item.kind === "literal" && (item.text === actual || item.text === rest),
    );
    parse.errors.push({
      reason: known ? "extra" : "unknown",
      token,
      message: `Unexpected argument '${rawToken(line, token)}' for '${parse.key}'.`,
      code: known ? "extra-argument" : "unknown-value",
    });
    return;
  }
  if (matched.errors.length) parse.state = "invalid";
}

function runParse(
  compiled: CompiledNode,
  line: ParsedLine,
  start: number,
  stop: number,
  limits?: ArgumentGrammarLimits,
): MatchResult {
  const budget: ParseBudget = {
    transitions: 0,
    states: 0,
    maxTransitions: limits?.maxTransitions ?? DEFAULT_LIMITS.maxTransitions,
    maxStates: limits?.maxStates ?? DEFAULT_LIMITS.maxStates,
    maxDepth: limits?.maxDepth ?? DEFAULT_LIMITS.maxDepth,
  };
  return matchNode(
    compiled,
    { line, stop, budget, groupCounts: new Map() },
    { index: start, bangOffset: 0 },
    [],
    [],
    0,
    "",
    0,
  );
}

let parseInvocations = 0;

export function argumentGrammarParseInvocations(): number {
  return parseInvocations;
}

export function resetArgumentGrammarParseInvocations(): void {
  parseInvocations = 0;
}

export function parseArgumentGrammar(
  line: ParsedLine,
  schema: HaproxySchema,
  keyword: string,
  directiveEnd: number,
  cursor?: ArgumentGrammarCursor,
  limits?: ArgumentGrammarLimits,
  cached?: ArgumentGrammarParse,
): ArgumentGrammarParse | undefined {
  const actions = schema.validation_rules.action_grammars;
  const key =
    actions && Object.hasOwn(actions, keyword) ? keyword : argumentGrammarKey(schema, keyword);
  if (!key) return;
  const compiled = compiledArgumentGrammar(schema, key);
  if (!compiled) return;
  const start = directiveEnd + 1;
  const full =
    cached && cached.key === key && cached.start === start
      ? cached
      : (() => {
          parseInvocations += 1;
          return finishParse(
            key,
            compiled,
            line,
            start,
            line.tokens.length,
            runParse(compiled, line, start, line.tokens.length, limits),
          );
        })();
  if (!cursor) return full;

  const token = line.tokens[cursor.tokenIndex];
  const insideToken =
    token !== undefined && cursor.character >= token.start && cursor.character <= token.end;
  if (insideToken && cursor.tokenIndex >= start) {
    const prefixStop = cursor.tokenIndex;
    parseInvocations += 1;
    const prefixParse = finishParse(
      key,
      compiled,
      line,
      start,
      prefixStop,
      runParse(compiled, line, start, prefixStop, limits),
    );
    const prefix =
      cursor.prefix ||
      unquoteConfigToken(rawToken(line, cursor.tokenIndex)).slice(
        0,
        cursor.character - token.start,
      );
    const projected = projectCursor(prefixParse, prefix);
    return {
      ...full,
      expected: projected.expected,
      active: prefixParse.active ?? full.active,
    };
  }
  const boundary = cursor.tokenIndex >= start ? cursor.tokenIndex : start;
  parseInvocations += 1;
  const boundaryParse = finishParse(
    key,
    compiled,
    line,
    start,
    Math.min(boundary, line.tokens.length),
    runParse(compiled, line, start, Math.min(boundary, line.tokens.length), limits),
  );
  return {
    ...full,
    expected: projectCursor(boundaryParse, cursor.prefix).expected,
    active: boundaryParse.active,
  };
}

export function grammarExpectedLiterals(parse: ArgumentGrammarParse): string[] {
  return parse.expected
    .filter((item) => item.kind === "literal" && item.text && item.text !== "custom")
    .map((item) => item.text!);
}

export function grammarActiveValue(
  parse: ArgumentGrammarParse,
): ArgumentGrammarExpected | undefined {
  return parse.expected.find((item) => item.kind === "value");
}

/** HAProxy compiles the final URI and body after parsing all send options.
 * Keep earlier captures for hover and signatures, but treat their text as data. */
export function effectiveGrammarCaptures(parse: ArgumentGrammarParse): ArgumentGrammarCapture[] {
  const { captures } = parse;
  if (parse.key.endsWith(" return")) {
    // HAProxy ignores these headers before compiling their values.
    return captures.filter(
      (item, i) =>
        item.group !== "hdr" ||
        item.name !== "fmt" ||
        !["content-type", "transfer-encoding", "content-length"].includes(
          captures[i - 1]?.text.toLowerCase() ?? "",
        ),
    );
  }
  if (parse.key.endsWith(" redirect")) {
    const target = captures.findLast((c) => c.role === "redirect-target");
    const cookie = captures.findLast((c) => c.name === "cookie");
    return captures.filter(
      (c) =>
        (c.role !== "redirect-target" || c === target) && (c.name !== "cookie" || c === cookie),
    );
  }
  if (parse.key !== "http-check send") return captures;
  const uri = captures.findLast((c) => c.group === "uri" || c.group === "uri-lf");
  const body = captures.findLast((c) => c.group === "body" || c.group === "body-lf");
  return captures.filter(
    (c) => (c.group !== "uri-lf" || c === uri) && (c.group !== "body-lf" || c === body),
  );
}

export function grammarOperandSpans(
  line: ParsedLine,
  parse: ArgumentGrammarParse,
): ArgumentGrammarOperandSpan[] {
  return parse.captures.map((capture) => {
    const token = line.tokens[capture.token];
    return {
      token: capture.token,
      start: token?.start ?? 0,
      end: token?.end ?? 0,
      name: capture.name,
      role: capture.role,
      valueKind: capture.valueKind,
      group: capture.group,
      occurrence: capture.occurrence,
      text: capture.text,
    };
  });
}
