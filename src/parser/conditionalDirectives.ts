/** Lookup helpers and branch tracking for conditional preprocessor directives. */
import { ParsedLine } from "./index";
import { HaproxyLanguageData } from "../language/languageData";
import { HaproxySchema } from "../schema/types";
import { macroTokenSet } from "../schema/tokens";
import type { HaproxyVersion } from "../extension/version";
import { docsVersionSegment } from "../extension/versionId";

export interface ConditionalDirectiveInfo {
  name: string;
  signature: string;
  description: string;
  docsChapter?: string;
}

/** Whether a line's conditional branch is active, inactive, or unknown at edit time. */
export type ConditionalBranchState = "active" | "inactive" | "unknown";

export interface ConditionalLineInfo {
  readonly nestDepth: number;
  readonly branchState: ConditionalBranchState;
  readonly effectiveSection: string | null;
  /** Path of enclosing conditional branches, used to keep exclusive arms apart. */
  readonly branchKey: string;
}

const CONDITIONAL_BLOCK_DIRECTIVES = new Set([".if", ".elif", ".else", ".endif"]);

type PredicateResult = true | false | "unknown";

interface ConditionalFrame {
  currentActive: boolean;
  branchTaken: boolean;
  unknown: boolean;
}

export function lookupConditionalDirective(
  data: HaproxyLanguageData,
  token: string,
): ConditionalDirectiveInfo | undefined {
  const directives = data.conditionalDirectives ?? [];
  return directives.find((entry) => entry.name.toLowerCase() === token.toLowerCase());
}

export function conditionalBlocksDocsUrl(
  data: HaproxyLanguageData,
  version: HaproxyVersion,
): string {
  const chapter = data.conditionalDirectives?.[0]?.docsChapter ?? "2.4";
  return `https://docs.haproxy.org/${docsVersionSegment(version)}/configuration.html#${chapter}`;
}

export function isConditionalOrStatusDirective(
  schema: HaproxySchema,
  token: string | undefined,
): boolean {
  if (!token) {
    return false;
  }
  return macroTokenSet(schema).has(token.toLowerCase());
}

export function isConditionalBlockDirective(token: string | undefined): boolean {
  if (!token) {
    return false;
  }
  return CONDITIONAL_BLOCK_DIRECTIVES.has(token.toLowerCase());
}

export function isInactiveConditionalBranch(state: ConditionalBranchState): boolean {
  return state === "inactive";
}

function predicateTextFromLine(line: ParsedLine): string {
  if (line.tokens.length <= 1) {
    return "";
  }
  return line.tokens
    .slice(1)
    .map((token) => token.text)
    .join(" ")
    .trim();
}

function parseStreqArgs(expr: string): [string, string] | null {
  const open = /^streq\s*\(/i.exec(expr);
  if (!open || !expr.endsWith(")")) {
    return null;
  }
  const inner = expr.slice(open[0].length, -1);
  let squote = false;
  let dquote = false;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (dquote && ch === "\\" && i + 1 < inner.length) {
      i += 1;
      continue;
    }
    if (ch === '"' && !squote) {
      dquote = !dquote;
      continue;
    }
    if (ch === "'" && !dquote) {
      squote = !squote;
      continue;
    }
    if (ch === "," && !squote && !dquote) {
      return [inner.slice(0, i).trim(), inner.slice(i + 1).trim()];
    }
  }
  return null;
}

function stripQuotes(value: string): string {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function isQuotedLiteral(value: string): boolean {
  return (
    (value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))
  );
}

function evaluatePredicate(text: string): PredicateResult {
  const trimmed = text.trim();
  if (!trimmed) {
    return "unknown";
  }

  let negate = false;
  let expr = trimmed;
  if (expr.startsWith("!")) {
    negate = true;
    expr = expr.slice(1).trim();
  }

  let result: PredicateResult;
  const lower = expr.toLowerCase();
  if (/^\d+$/.test(expr)) {
    result = /[1-9]/.test(expr);
  } else if (lower === "true") {
    result = true;
  } else if (lower === "false") {
    result = false;
  } else if (lower.startsWith("defined(")) {
    result = "unknown";
  } else {
    const streqMatch = parseStreqArgs(expr);
    if (streqMatch) {
      const leftRaw = streqMatch[0];
      const rightRaw = streqMatch[1];
      const left = stripQuotes(leftRaw);
      const right = stripQuotes(rightRaw);
      if (left === right) {
        result = true;
      } else if (
        (isQuotedLiteral(leftRaw) && isQuotedLiteral(rightRaw)) ||
        (/^-?\d+$/.test(left) && /^-?\d+$/.test(right))
      ) {
        result = false;
      } else {
        result = "unknown";
      }
    } else {
      result = "unknown";
    }
  }

  if (result === "unknown") {
    return "unknown";
  }
  return negate ? !result : result;
}

function branchStateFromStack(stack: ConditionalFrame[]): ConditionalBranchState {
  for (const frame of stack) {
    if (!frame.unknown && !frame.currentActive) {
      return "inactive";
    }
  }
  for (const frame of stack) {
    if (frame.unknown) {
      return "unknown";
    }
  }
  return "active";
}

function frameFromPredicate(result: PredicateResult): ConditionalFrame {
  if (result === "unknown") {
    return { currentActive: true, branchTaken: false, unknown: true };
  }
  return { currentActive: result, branchTaken: result, unknown: false };
}

function handleIfDirective(stack: ConditionalFrame[], line: ParsedLine): void {
  stack.push(frameFromPredicate(evaluatePredicate(predicateTextFromLine(line))));
}

function handleElifDirective(stack: ConditionalFrame[], line: ParsedLine): void {
  const frame = stack[stack.length - 1];
  if (!frame) {
    return;
  }
  if (frame.unknown) {
    stack[stack.length - 1] = { currentActive: true, branchTaken: false, unknown: true };
    return;
  }
  if (frame.branchTaken) {
    stack[stack.length - 1] = { ...frame, currentActive: false };
    return;
  }
  const next = frameFromPredicate(evaluatePredicate(predicateTextFromLine(line)));
  stack[stack.length - 1] = next;
}

function handleElseDirective(stack: ConditionalFrame[]): void {
  const frame = stack[stack.length - 1];
  if (!frame) {
    return;
  }
  if (frame.unknown) {
    stack[stack.length - 1] = { currentActive: true, branchTaken: false, unknown: true };
    return;
  }
  stack[stack.length - 1] = {
    currentActive: !frame.branchTaken,
    branchTaken: true,
    unknown: false,
  };
}

const branchInfoCache = new WeakMap<ParsedLine[], ConditionalLineInfo[]>();

function computeConditionalBranchInfo(parsed: ParsedLine[]): ConditionalLineInfo[] {
  const initial: ConditionalLineInfo = {
    nestDepth: 0,
    branchState: "active",
    effectiveSection: null,
    branchKey: "",
  };
  const info = new Array<ConditionalLineInfo>(parsed.length).fill(initial);
  const stack: ConditionalFrame[] = [];
  const branchPath: string[] = [];
  const frameIds: number[] = [];
  const elifCounts: number[] = [];
  let nextFrameId = 0;
  let effectiveSection: string | null = null;
  let state = initial;
  let branchChanged = false;

  for (const line of parsed) {
    if (!line) {
      continue;
    }
    const first = line.tokens[0]?.text;
    if (branchChanged || line.isSectionHeader) {
      const branchState = branchStateFromStack(stack);
      if (line.isSectionHeader && branchState !== "inactive") {
        effectiveSection = first?.toLowerCase() ?? effectiveSection;
      }
      state = {
        nestDepth: stack.length,
        branchState,
        effectiveSection,
        branchKey: branchPath.join("/"),
      };
      branchChanged = false;
    }
    info[line.line] = state;

    if (first?.[0] !== ".") {
      continue;
    }
    const directive = first.toLowerCase();
    branchChanged = isConditionalBlockDirective(directive);
    if (directive === ".if") {
      handleIfDirective(stack, line);
      const id = nextFrameId;
      nextFrameId += 1;
      frameIds.push(id);
      elifCounts.push(0);
      branchPath.push(`${id}:0`);
      continue;
    }
    if (directive === ".elif") {
      handleElifDirective(stack, line);
      const id = frameIds[frameIds.length - 1];
      if (id !== undefined) {
        const countIndex = elifCounts.length - 1;
        elifCounts[countIndex] += 1;
        branchPath[branchPath.length - 1] = `${id}:${elifCounts[countIndex]}`;
      }
      continue;
    }
    if (directive === ".else") {
      handleElseDirective(stack);
      const id = frameIds[frameIds.length - 1];
      if (id !== undefined) {
        branchPath[branchPath.length - 1] = `${id}:else`;
      }
      continue;
    }
    if (directive === ".endif") {
      stack.pop();
      frameIds.pop();
      elifCounts.pop();
      branchPath.pop();
    }
  }

  return info;
}

/** Reuses derived branch state for consumers of the same parsed snapshot. */
export function conditionalBranchInfoForDocument(parsed: ParsedLine[]): ConditionalLineInfo[] {
  let info = branchInfoCache.get(parsed);
  if (!info) {
    info = computeConditionalBranchInfo(parsed);
    branchInfoCache.set(parsed, info);
  }
  return info;
}

export function reuseConditionalBranchInfo(previous: ParsedLine[], parsed: ParsedLine[]): void {
  const info = branchInfoCache.get(previous);
  if (info) {
    branchInfoCache.set(parsed, info);
  }
}
