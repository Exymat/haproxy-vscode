/** Collects symbol references embedded in sample-fetch argument lists. */
import {
  extractExpressionSpans,
  sampleExpressionBracketAt,
  type ExpressionSpan,
} from "../../language/sampleExpression";
import { commentStartIndex, ParsedLine } from "../../parser";
import { isProxySectionName, unquoteConfigToken } from "../../parser/tokenUtils";
import {
  findClosingSquareBracket,
  findExprEnd,
  isInsideQuotedString,
  skipSpace,
} from "../../parser/expressionParsing";

import { FetchReferenceRule } from "../context";
import { SymbolSite } from "../types";

export interface SampleFetchCall {
  fetch: string;
  converter: boolean;
  args: string;
  argsStart: number;
  argsEnd: number;
  closed: boolean;
}

const FETCH_NAME = /[A-Za-z_][\w.-]*/y;

export function lineTextFromParsed(line: ParsedLine): string {
  const last = line.tokens[line.tokens.length - 1];
  if (!last) {
    return "";
  }
  let text = "";
  let pos = 0;
  for (const token of line.tokens) {
    if (token.start > pos) {
      text += " ".repeat(token.start - pos);
    }
    text += token.text;
    pos = token.end;
  }
  return text;
}

function aclPatternStart(source: string) {
  return /^\s*acl\s+\S+\s+\S+\s+/.exec(source)?.[0].length;
}

function needsExpressionSpan(source: string, index: number, literal: boolean): boolean {
  return (
    (literal && !/\b(?:if|unless)\s/.test(source.slice(0, index))) ||
    isInsideQuotedString(source, index)
  );
}

export function findSampleFetchCalls(lineText: string): SampleFetchCall[] {
  const comment = commentStartIndex(lineText);
  const source = comment < 0 ? lineText : lineText.slice(0, comment);
  const calls: SampleFetchCall[] = [];
  let spans: ExpressionSpan[] | undefined;
  // A format string and header values may contain literal call-like text.
  // ACL patterns after the criterion are data too.
  if (/^\s*description\s/.test(source)) return [];
  const literal =
    /^\s*(?:log-format\S*|unique-id-format|(?:http-request|http-response|http-after-response)\s+(?:set-header|add-header|set-path|set-query|set-uri))\s/.test(
      source,
    );
  const patternStart = aclPatternStart(source);
  let index = 0;
  while (index < source.length) {
    if (source[index] === "%" && source[index + 1] === "%") {
      // A doubled percent introduces literal text, even in an unquoted format.
      const bracket = sampleExpressionBracketAt(source, index + 1);
      const close = bracket < 0 ? -1 : findClosingSquareBracket(source, bracket);
      index = close < 0 ? index + 2 : close + 1;
      continue;
    }
    FETCH_NAME.lastIndex = index;
    const match = FETCH_NAME.exec(source);
    if (!match || match.index !== index) {
      index += 1;
      continue;
    }
    const fetch = match[0];
    const afterName = skipSpace(source, index + fetch.length);
    if (source[afterName] !== "(") {
      index += fetch.length;
      continue;
    }
    if (patternStart !== undefined && index >= patternStart) break;
    if (needsExpressionSpan(source, index, literal)) {
      spans ??= extractExpressionSpans(source, { parseQuoted: true });
      if (!spans.some((span) => index >= span.start && index < span.start + span.text.length)) {
        index += fetch.length;
        continue;
      }
    }
    const close = findExprEnd(source, afterName);
    const closed = close <= source.length && source[close - 1] === ")";
    const argsEnd = closed ? close - 1 : source.length;
    let before = index - 1;
    while (before >= 0 && /\s/.test(source[before])) before--;
    calls.push({
      fetch,
      converter: source[before] === ",",
      args: source.slice(afterName + 1, argsEnd),
      argsStart: afterName + 1,
      argsEnd,
      closed,
    });
    // Parenthesized text inside arguments (regexes, map defaults, etc.)
    // is data, not another call in this converter chain.
    index = close;
  }
  return calls;
}

export interface SampleTarget {
  ownerKind?: "proxy-section" | "peers";
  kind: SymbolSite["kind"];
  name: string;
  start: number;
  end: number;
  scopeKey: string | null;
  proxyCapabilities?: SymbolSite["proxyCapabilities"];
}

function sampleArgument(call: SampleFetchCall, index: number) {
  // All arguments preceding a typed reference are scalar. Skip delimiters
  // inside quoted values, including escaped quotes.
  let from = 0;
  let quote = "";
  let part = 0;
  let to = 0;
  for (; to < call.args.length; to++) {
    const ch = call.args[to];
    if (ch === "\\" && quote !== "'") {
      to++;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === "'" || ch === '"') quote = ch;
    else if (ch === ",") {
      if (part === index) break;
      part++;
      from = to + 1;
    }
  }
  if (part !== index) return;
  const raw = call.args.slice(from, to);
  const name = unquoteConfigToken(raw.trim());
  const start = call.argsStart + from + (name ? raw.indexOf(name) : raw.length);
  const end = start + name.length;
  return { name, start, end };
}

export function qualifiedTargets(
  name: string,
  start: number,
  kind: SymbolSite["kind"],
  server: boolean,
  completing = false,
): SampleTarget[] {
  const slash = name.indexOf("/");
  const end = start + name.length;
  const owner = name.slice(0, slash);
  const child = name.slice(slash + 1);
  if (!isProxySectionName(owner) || !(isProxySectionName(child) || (completing && !child)))
    return [];
  return [
    {
      kind: server ? "proxy-section" : "peers",
      name: owner,
      start,
      end: start + slash,
      scopeKey: null,
      proxyCapabilities: server ? ["backend"] : undefined,
    },
    {
      kind,
      name: child,
      start: start + slash + 1,
      end,
      scopeKey: (server ? "backend:" : "peers:") + owner,
    },
  ];
}

/** Shared by completion and indexing. Only literal argument segments are editable. */
export function sampleTargets(
  call: SampleFetchCall,
  rules: Record<string, FetchReferenceRule>,
  scopeKey: string | null,
  completing = false,
): SampleTarget[] {
  const rule = rules[(call.converter ? "," : "") + call.fetch.toLowerCase()];
  if (!rule || (!call.closed && !completing)) return [];
  const index = rule.argument_index ?? 0;
  const argument = sampleArgument(call, index);
  if (!argument) return [];
  const { name, start, end } = argument;
  const server = rule.qualification === "backend/server";
  const table = rule.qualification === "peers/table";
  const slash = name.indexOf("/");
  if ((server || table) && slash > 0) {
    return qualifiedTargets(name, start, rule.reference_kind, server, completing);
  }
  if (!isProxySectionName(name) && !(completing && !name)) return [];
  return [
    {
      ownerKind: completing && server ? "proxy-section" : completing && table ? "peers" : undefined,
      kind: table ? "proxy-section" : rule.reference_kind,
      name,
      start,
      end,
      scopeKey: rule.scope === "section" ? scopeKey : null,
      proxyCapabilities: rule.proxyCapabilities,
    },
  ];
}

export function collectSampleFetchReferences(
  line: ParsedLine,
  scopeKey: string | null,
  references: SymbolSite[],
  rules: Record<string, FetchReferenceRule>,
): void {
  if (!line.tokens.some((token) => token?.text.includes("("))) return;
  for (const call of findSampleFetchCalls(lineTextFromParsed(line))) {
    for (const target of sampleTargets(call, rules, scopeKey)) {
      const site: SymbolSite = { ...target, line: line.line, role: "reference" };
      if (target.kind === "proxy-section")
        site.sampleProxy = target.proxyCapabilities ? "proxy" : "table";
      references.push(site);
    }
  }
}
