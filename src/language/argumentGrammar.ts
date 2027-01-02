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

export interface ArgumentGrammarParse {
  key: string;
  start: number;
  end: number;
  captures: ArgumentGrammarCapture[];
  expected: ArgumentGrammarExpected[];
  active?: { name?: string; role?: string; group?: string; pending: boolean; token?: number };
  errors: ArgumentGrammarError[];
  conditionStart?: number;
  state: ArgumentGrammarState;
  canContinue: boolean;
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
}

interface MatchResult {
  ok: boolean;
  cursor: TokenCursor;
  captures: ArgumentGrammarCapture[];
  expected: ArgumentGrammarExpected[];
  errors: ArgumentGrammarError[];
  incomplete: boolean;
  conditionStart?: number;
  budget: boolean;
}

interface TokenCursor {
  index: number;
  bangConsumed: boolean;
}

interface ParseBudget {
  transitions: number;
  states: number;
  maxTransitions: number;
  maxStates: number;
  maxDepth: number;
}

const compiledCache = new WeakMap<HaproxySchema, Map<string, CompiledNode>>();
const MATCHERS = new Set(["status", "rstatus", "string", "rstring", "string-lf", "hdr", "fhdr"]);
const OK_STATUS = new Set(["l7ok", "l7okc", "l6ok", "l4ok"]);
const ERROR_STATUS = new Set(["l7okc", "l7rsp", "l7sts", "l6rsp", "l4con"]);
const TOUT_STATUS = new Set(["l7tout", "l6tout", "l4tout"]);
const HDR_METHODS = new Set(["str", "beg", "end", "sub", "reg"]);
const DEFAULT_LIMITS = { maxTransitions: 65536, maxStates: 64, maxDepth: 48 };

function compile(node: ArgumentGrammarNode, nextId = { value: 1 }): CompiledNode {
  const compiled: CompiledNode = { id: nextId.value++, node, children: [] };
  if (node.items) compiled.children = node.items.map((child) => compile(child, nextId));
  else if (node.branches) compiled.children = node.branches.map((child) => compile(child, nextId));
  else if (node.item) compiled.children = [compile(node.item, nextId)];
  return compiled;
}

export function compiledArgumentGrammar(
  schema: HaproxySchema,
  key: string,
): CompiledNode | undefined {
  const grammars = schema.validation_rules.argument_grammars;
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

function decoded(line: ParsedLine, index: number): string {
  return unquoteConfigToken(line.tokens[index]?.text ?? "");
}

function inversionParts(text: string): { inverted: boolean; rest: string } {
  if (text.startsWith("!") && text.length > 1) return { inverted: true, rest: text.slice(1) };
  return { inverted: false, rest: text };
}

function cursorText(line: ParsedLine, cursor: TokenCursor): string {
  const raw = decoded(line, cursor.index);
  if (!cursor.bangConsumed) return raw;
  return inversionParts(raw).rest;
}

function atEnd(cursor: TokenCursor, stop: number): boolean {
  return cursor.index >= stop;
}

function advance(cursor: TokenCursor): TokenCursor {
  return { index: cursor.index + 1, bangConsumed: false };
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
  const { node, children } = compiled;
  if (node.type === "literal" && node.text) return [expectedLiteral(node.text)];
  if (node.type === "value") return [expectedValue(node)];
  if (node.type === "sequence" && children[0]) return firstExpected(children[0]);
  if (node.type === "choice" || node.type === "unordered")
    return children.flatMap((child) => firstExpected(child));
  if ((node.type === "optional" || node.type === "repeat") && children[0])
    return firstExpected(children[0]);
  if (node.type === "condition") return [expectedLiteral("if"), expectedLiteral("unless")];
  return [];
}

function cloneCaptures(captures: ArgumentGrammarCapture[]): ArgumentGrammarCapture[] {
  return captures.map((capture) => ({ ...capture }));
}

function occurrenceOf(captures: ArgumentGrammarCapture[], group: string): number {
  return captures.filter((capture) => capture.group === group).length;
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

function failBudget(cursor: TokenCursor, captures: ArgumentGrammarCapture[]): MatchResult {
  return {
    ok: false,
    cursor,
    captures,
    expected: [],
    errors: [],
    incomplete: false,
    budget: true,
  };
}

function matchLiteral(
  node: ArgumentGrammarNode,
  line: ParsedLine,
  cursor: TokenCursor,
  stop: number,
  captures: ArgumentGrammarCapture[],
): MatchResult {
  if (atEnd(cursor, stop)) {
    return {
      ok: false,
      cursor,
      captures,
      expected: [expectedLiteral(node.text ?? "")],
      errors: [],
      incomplete: true,
      budget: false,
    };
  }
  const text = cursorText(line, cursor);
  const wanted = (node.text ?? "").toLowerCase();
  if (wanted === "!" && !cursor.bangConsumed) {
    const parts = inversionParts(decoded(line, cursor.index));
    if (text === "!") {
      return {
        ok: true,
        cursor: advance(cursor),
        captures,
        expected: [],
        errors: [],
        incomplete: false,
        budget: false,
      };
    }
    if (parts.inverted && MATCHERS.has(parts.rest.toLowerCase())) {
      return {
        ok: true,
        cursor: { index: cursor.index, bangConsumed: true },
        captures,
        expected: [],
        errors: [],
        incomplete: false,
        budget: false,
      };
    }
  }
  if (text.toLowerCase() === wanted) {
    return {
      ok: true,
      cursor: advance(cursor),
      captures,
      expected: [],
      errors: [],
      incomplete: false,
      budget: false,
    };
  }
  return {
    ok: false,
    cursor,
    captures,
    expected: [expectedLiteral(node.text ?? "")],
    errors: [],
    incomplete: false,
    budget: false,
  };
}

function matchValue(
  node: ArgumentGrammarNode,
  line: ParsedLine,
  cursor: TokenCursor,
  stop: number,
  captures: ArgumentGrammarCapture[],
  group: string,
): MatchResult {
  if (atEnd(cursor, stop) || cursor.bangConsumed) {
    return {
      ok: false,
      cursor,
      captures,
      expected: [expectedValue(node)],
      errors: [],
      incomplete: true,
      budget: false,
    };
  }
  const text = decoded(line, cursor.index);
  const nextCaptures = cloneCaptures(captures);
  nextCaptures.push({
    name: node.name ?? "value",
    role: node.role,
    valueKind: node.value_kind,
    token: cursor.index,
    startToken: cursor.index,
    endToken: cursor.index + 1,
    group,
    occurrence: occurrenceOf(captures, group),
    text,
  });
  const problem = typedValueProblem(node, text, nextCaptures);
  const enumRole =
    node.role === "ok-status" ||
    node.role === "error-status" ||
    node.role === "tout-status" ||
    node.role === "hdr-match";
  return {
    ok: true,
    cursor: advance(cursor),
    captures: nextCaptures,
    expected: [],
    errors: problem
      ? [
          {
            reason: "invalid",
            token: cursor.index,
            message: problem,
            code: enumRole ? "unknown-value" : "invalid-value",
          },
        ]
      : [],
    incomplete: false,
    budget: false,
  };
}

function matchNode(
  compiled: CompiledNode,
  line: ParsedLine,
  cursor: TokenCursor,
  stop: number,
  captures: ArgumentGrammarCapture[],
  budget: ParseBudget,
  depth: number,
  group: string,
): MatchResult {
  budget.transitions += 1;
  if (
    budget.transitions > budget.maxTransitions ||
    budget.states > budget.maxStates ||
    depth > budget.maxDepth
  ) {
    return failBudget(cursor, captures);
  }
  const { node, children } = compiled;
  if (node.type === "literal") return matchLiteral(node, line, cursor, stop, captures);
  if (node.type === "value") return matchValue(node, line, cursor, stop, captures, group);
  if (node.type === "condition") {
    if (!atEnd(cursor, stop) && /^(if|unless)$/i.test(cursorText(line, cursor))) {
      return {
        ok: true,
        cursor,
        captures,
        expected: [],
        errors: [],
        incomplete: false,
        conditionStart: cursor.index,
        budget: false,
      };
    }
    return {
      ok: true,
      cursor,
      captures,
      expected: [],
      errors: [],
      incomplete: false,
      budget: false,
    };
  }

  if (node.type === "optional") {
    const skipped = matchNode(children[0], line, cursor, stop, captures, budget, depth + 1, group);
    if (skipped.budget) return skipped;
    if (skipped.ok) return skipped;
    if (
      skipped.incomplete &&
      (skipped.cursor.index > cursor.index || skipped.cursor.bangConsumed !== cursor.bangConsumed)
    )
      return skipped;
    return {
      ok: true,
      cursor,
      captures,
      expected: skipped.expected,
      errors: [],
      incomplete: false,
      budget: false,
    };
  }

  if (node.type === "sequence")
    return matchSequence(compiled, line, cursor, stop, captures, budget, depth, group);
  if (node.type === "choice")
    return matchChoice(compiled, line, cursor, stop, captures, budget, depth, group);
  if (node.type === "repeat")
    return matchRepeat(compiled, line, cursor, stop, captures, budget, depth, group);
  if (node.type === "unordered")
    return matchUnordered(compiled, line, cursor, stop, captures, budget, depth, group);

  return {
    ok: false,
    cursor,
    captures,
    expected: [],
    errors: [],
    incomplete: false,
    budget: false,
  };
}

function matchSequence(
  compiled: CompiledNode,
  line: ParsedLine,
  cursor: TokenCursor,
  stop: number,
  captures: ArgumentGrammarCapture[],
  budget: ParseBudget,
  depth: number,
  group: string,
): MatchResult {
  const { children } = compiled;
  let currentCursor = cursor;
  let current = captures;
  let currentGroup = group;
  if (
    children[0]?.node.type === "literal" &&
    children[0].node.text &&
    children[0].node.text !== "-m" &&
    children[0].node.text !== "!"
  )
    currentGroup = children[0].node.text;
  const errors: ArgumentGrammarError[] = [];
  let conditionStart: number | undefined;
  for (const child of children) {
    const matched = matchNode(
      child,
      line,
      currentCursor,
      stop,
      current,
      budget,
      depth + 1,
      currentGroup,
    );
    if (matched.budget) return matched;
    if (!matched.ok) {
      const introducer =
        children[0]?.node.type === "literal" && children[0].node.text
          ? children[0].node.text
          : group || "argument";
      return {
        ok: false,
        cursor: currentCursor,
        captures: current,
        expected: matched.expected,
        errors: matched.incomplete
          ? [
              {
                reason: "missing",
                token: Math.max(
                  cursor.index,
                  currentCursor.index - (currentCursor.bangConsumed ? 0 : 1),
                  0,
                ),
                message: `'${introducer}' is missing a required value.`,
                code: "missing-argument",
              },
            ]
          : matched.errors,
        incomplete: matched.incomplete,
        budget: false,
      };
    }
    currentCursor = matched.cursor;
    current = matched.captures;
    errors.push(...matched.errors);
    if (matched.conditionStart !== undefined) conditionStart = matched.conditionStart;
  }
  return {
    ok: true,
    cursor: currentCursor,
    captures: current,
    expected: [],
    errors,
    incomplete: false,
    conditionStart,
    budget: false,
  };
}

function requiredFirstLiteral(compiled: CompiledNode): string | undefined {
  const { node, children } = compiled;
  if (node.type === "literal") return (node.text ?? "").toLowerCase();
  if (node.type === "sequence" && children[0] && children[0].node.type !== "optional")
    return requiredFirstLiteral(children[0]);
  return undefined;
}

function selectableBranches(
  children: CompiledNode[],
  line: ParsedLine,
  cursor: TokenCursor,
  stop: number,
): CompiledNode[] {
  if (atEnd(cursor, stop)) return children;
  const text = cursorText(line, cursor).toLowerCase();
  const inverted = !cursor.bangConsumed && inversionParts(decoded(line, cursor.index)).inverted;
  const selected = children.filter((child) => {
    const first = requiredFirstLiteral(child);
    return first === undefined || first === text || (inverted && first === "!");
  });
  return selected.length ? selected : children;
}

function matchChoice(
  compiled: CompiledNode,
  line: ParsedLine,
  cursor: TokenCursor,
  stop: number,
  captures: ArgumentGrammarCapture[],
  budget: ParseBudget,
  depth: number,
  group: string,
): MatchResult {
  const children = selectableBranches(compiled.children, line, cursor, stop);
  budget.states += children.length;
  if (budget.states > budget.maxStates) {
    budget.states -= children.length;
    return failBudget(cursor, captures);
  }
  try {
    const viable: MatchResult[] = [];
    const expected: ArgumentGrammarExpected[] = [];
    const incompleteExpected: ArgumentGrammarExpected[] = [];
    let incomplete = atEnd(cursor, stop);
    for (const child of children) {
      const matched = matchNode(child, line, cursor, stop, captures, budget, depth + 1, group);
      if (matched.budget) return matched;
      expected.push(...matched.expected, ...firstExpected(child));
      if (matched.incomplete) {
        incomplete = true;
        incompleteExpected.push(...matched.expected);
      }
      if (matched.ok) viable.push(matched);
    }
    if (viable.length === 1) return viable[0];
    if (viable.length > 1) {
      viable.sort((left, right) => right.cursor.index - left.cursor.index);
      return viable[0];
    }
    return {
      ok: false,
      cursor,
      captures,
      expected: uniqueExpected(incompleteExpected.length ? incompleteExpected : expected),
      errors: [],
      incomplete,
      budget: false,
    };
  } finally {
    budget.states -= children.length;
  }
}

function matchRepeat(
  compiled: CompiledNode,
  line: ParsedLine,
  cursor: TokenCursor,
  stop: number,
  captures: ArgumentGrammarCapture[],
  budget: ParseBudget,
  depth: number,
  group: string,
): MatchResult {
  const { node, children } = compiled;
  const minimum = node.min ?? 0;
  const maximum = node.max;
  let currentCursor = cursor;
  let current = captures;
  const errors: ArgumentGrammarError[] = [];
  let count = 0;
  let expected: ArgumentGrammarExpected[] = firstExpected(children[0]);
  while (maximum === undefined || count < maximum) {
    if (atEnd(currentCursor, stop)) break;
    const before = currentCursor;
    const matched = matchNode(
      children[0],
      line,
      currentCursor,
      stop,
      current,
      budget,
      depth + 1,
      group,
    );
    if (matched.budget) return matched;
    if (!matched.ok) {
      if (matched.incomplete && count >= minimum) {
        return {
          ok: false,
          cursor: currentCursor,
          captures: current,
          expected: matched.expected,
          errors: [...errors, ...matched.errors],
          incomplete: true,
          budget: false,
        };
      }
      expected = matched.expected.length ? matched.expected : expected;
      break;
    }
    if (
      matched.cursor.index === before.index &&
      matched.cursor.bangConsumed === before.bangConsumed
    )
      break;
    currentCursor = matched.cursor;
    current = matched.captures;
    errors.push(...matched.errors);
    count += 1;
  }
  if (count < minimum) {
    return {
      ok: false,
      cursor: currentCursor,
      captures: current,
      expected,
      errors,
      incomplete: atEnd(currentCursor, stop),
      budget: false,
    };
  }
  return {
    ok: true,
    cursor: currentCursor,
    captures: current,
    expected,
    errors,
    incomplete: false,
    budget: false,
  };
}

function matchUnordered(
  compiled: CompiledNode,
  line: ParsedLine,
  cursor: TokenCursor,
  stop: number,
  captures: ArgumentGrammarCapture[],
  budget: ParseBudget,
  depth: number,
  group: string,
): MatchResult {
  const remaining = compiled.children.map((child) => ({ child, used: 0 }));
  let currentCursor = cursor;
  let current = captures;
  const errors: ArgumentGrammarError[] = [];
  while (!atEnd(currentCursor, stop)) {
    let progressed = false;
    for (const slot of remaining) {
      const repeatable = slot.child.node.type === "repeat" || slot.child.node.type === "optional";
      if (!repeatable && slot.used > 0) continue;
      const before = currentCursor;
      const matched = matchNode(
        slot.child,
        line,
        currentCursor,
        stop,
        current,
        budget,
        depth + 1,
        group,
      );
      if (matched.budget) return matched;
      if (matched.incomplete) {
        return {
          ok: false,
          cursor: currentCursor,
          captures: current,
          expected: matched.expected,
          errors: [...errors, ...matched.errors],
          incomplete: true,
          budget: false,
        };
      }
      if (
        matched.ok &&
        (matched.cursor.index > before.index || matched.cursor.bangConsumed !== before.bangConsumed)
      ) {
        currentCursor = matched.cursor;
        current = matched.captures;
        errors.push(...matched.errors);
        slot.used += 1;
        progressed = true;
        break;
      }
    }
    if (!progressed) break;
  }
  const missingRequired = remaining.filter(
    (slot) =>
      slot.child.node.type !== "repeat" && slot.child.node.type !== "optional" && slot.used === 0,
  );
  if (missingRequired.length) {
    return {
      ok: false,
      cursor: currentCursor,
      captures: current,
      expected: missingRequired.flatMap((slot) => firstExpected(slot.child)),
      errors,
      incomplete: atEnd(currentCursor, stop),
      budget: false,
    };
  }
  return {
    ok: true,
    cursor: currentCursor,
    captures: current,
    expected: remaining.flatMap((slot) => firstExpected(slot.child)),
    errors,
    incomplete: false,
    budget: false,
  };
}

function roleValueProblem(role: string | undefined, text: string): string | undefined {
  if (role === "status-list") return statusListProblem(text);
  if (role === "min-recv" && (!/^-?\d+$/.test(text) || Number(text) < -1))
    return "an integer of -1 or greater";
  if (role === "ok-status" && !OK_STATUS.has(text.toLowerCase()))
    return "one of L4OK, L6OK, L7OK, L7OKC";
  if (role === "error-status" && !ERROR_STATUS.has(text.toLowerCase()))
    return "one of L4CON, L6RSP, L7OKC, L7RSP, L7STS";
  if (role === "tout-status" && !TOUT_STATUS.has(text.toLowerCase()))
    return "one of L4TOUT, L6TOUT, L7TOUT";
  if (role === "hdr-match" && !HDR_METHODS.has(text.toLowerCase()))
    return "one of str, beg, end, sub, reg";
  return;
}

function typedValueProblem(
  node: ArgumentGrammarNode,
  text: string,
  captures: ArgumentGrammarCapture[],
): string | undefined {
  if (!text) return "a non-empty value";
  if (text.includes("$") || text.includes("%[")) return;
  const roleProblem = roleValueProblem(node.role, text);
  if (roleProblem) return roleProblem;
  if (node.value_kind === "integer" && !/^[+-]?\d+$/.test(text)) return "an integer";
  if (node.role === "hdr-match" && text.toLowerCase() === "reg") {
    const logFormatName = captures.some(
      (capture) => capture.group === "name-lf" || capture.group === "value-lf",
    );
    if (logFormatName) return "a non-regex match method for a log-format pattern";
  }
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
    if (Number(range[0]) > Number(range[1])) return "an inclusive status range";
  }
  return;
}

function applySemanticChecks(key: string, line: ParsedLine, parse: ArgumentGrammarParse): void {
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
    const matcherGroups = parse.captures
      .filter((capture) => MATCHERS.has(capture.group))
      .map((capture) => capture.group);
    const matcherStarts = line.tokens
      .map((token, index) => ({ text: unquoteConfigToken(token.text), index }))
      .filter(({ text, index }) => {
        if (index < parse.start) return false;
        const rest = inversionParts(text).rest.toLowerCase();
        return MATCHERS.has(text.toLowerCase()) || MATCHERS.has(rest);
      });
    if (matcherStarts.length > 1) {
      parse.errors.push({
        reason: "matcher",
        token: matcherStarts[1].index,
        message: "'http-check expect' accepts only one matcher.",
        code: "extra-argument",
      });
      parse.state = "invalid";
    }
    const regexOnLogFormat = parse.captures.some(
      (capture) =>
        capture.role === "hdr-match" &&
        capture.text.toLowerCase() === "reg" &&
        parse.captures.some((item) => item.group === "name-lf" || item.group === "value-lf"),
    );
    if (regexOnLogFormat) {
      const token = parse.captures.find(
        (capture) => capture.role === "hdr-match" && capture.text.toLowerCase() === "reg",
      )?.token;
      parse.errors.push({
        reason: "invalid",
        token: token ?? parse.start,
        message: "Log-format header matches cannot use the reg method.",
        code: "invalid-value",
      });
      parse.state = "invalid";
    }
    if (matcherGroups.length === 0 && matcherStarts.length === 0) {
      if (!parse.errors.some((error) => error.code === "missing-argument")) {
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
  const lower = prefix.toLowerCase();
  return {
    ...parse,
    expected: parse.expected.filter((item) =>
      item.kind === "literal" ? (item.text ?? "").toLowerCase().startsWith(lower) : true,
    ),
  };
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
    expected: uniqueExpected(matched.expected.length ? matched.expected : firstExpected(compiled)),
    errors: [...matched.errors],
    conditionStart: matched.conditionStart,
    state: "complete",
    canContinue: matched.cursor.index >= stop && !matched.cursor.bangConsumed,
  };
  applyMatchOutcome(parse, compiled, line, start, stop, matched);
  if (parse.state === "budget" || parse.conditionStart !== undefined) return parse;
  if (parse.errors.some((error) => error.reason === "missing")) parse.state = "incomplete";
  applySemanticChecks(key, line, parse);
  const last = parse.captures[parse.captures.length - 1];
  parse.active =
    stop > start
      ? last
        ? {
            name: last.name,
            role: last.role,
            group: last.group,
            pending: parse.state === "incomplete",
            token: last.token,
          }
        : { pending: parse.state === "incomplete" }
      : { pending: true };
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
    parse.state = "complete";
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
        message: `Unexpected argument '${line.tokens[token]?.text ?? ""}' for '${parse.key}'.`,
        code: "unknown-value",
      });
    }
    return;
  }
  if (matched.cursor.index < stop || matched.cursor.bangConsumed) {
    parse.state = "invalid";
    const token = Math.min(matched.cursor.index, Math.max(0, stop - 1));
    const actual = decoded(line, token).toLowerCase();
    const known = firstExpected(compiled).some(
      (item) => item.kind === "literal" && (item.text ?? "").toLowerCase() === actual,
    );
    parse.errors.push({
      reason: known ? "extra" : "unknown",
      token,
      message: `Unexpected argument '${line.tokens[token]?.text ?? ""}' for '${parse.key}'.`,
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
  return matchNode(compiled, line, { index: start, bangConsumed: false }, stop, [], budget, 0, "");
}

export function parseArgumentGrammar(
  line: ParsedLine,
  schema: HaproxySchema,
  keyword: string,
  directiveEnd: number,
  cursor?: ArgumentGrammarCursor,
  limits?: ArgumentGrammarLimits,
): ArgumentGrammarParse | undefined {
  const key = argumentGrammarKey(schema, keyword);
  if (!key) return;
  const compiled = compiledArgumentGrammar(schema, key);
  if (!compiled) return;
  const start = directiveEnd + 1;
  const full = finishParse(
    key,
    compiled,
    line,
    start,
    line.tokens.length,
    runParse(compiled, line, start, line.tokens.length, limits),
  );
  if (!cursor) return full;

  const token = line.tokens[cursor.tokenIndex];
  const insideToken =
    token !== undefined && cursor.character >= token.start && cursor.character <= token.end;
  if (insideToken && cursor.tokenIndex >= start) {
    const prefixStop = cursor.tokenIndex;
    const prefixParse = finishParse(
      key,
      compiled,
      line,
      start,
      prefixStop,
      runParse(compiled, line, start, prefixStop, limits),
    );
    const prefix =
      cursor.prefix || unquoteConfigToken(token.text).slice(0, cursor.character - token.start);
    return {
      ...full,
      expected: projectCursor(prefixParse, prefix).expected,
      active: prefixParse.active ?? full.active,
    };
  }
  const boundary = cursor.tokenIndex >= start ? cursor.tokenIndex : start;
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
    active: boundaryParse.active ?? full.active,
  };
}

export function grammarExpectedLiterals(parse: ArgumentGrammarParse): string[] {
  return parse.expected
    .filter((item) => item.kind === "literal" && item.text)
    .map((item) => item.text!);
}

export function grammarActiveValue(
  parse: ArgumentGrammarParse,
): ArgumentGrammarExpected | undefined {
  return parse.expected.find((item) => item.kind === "value");
}
