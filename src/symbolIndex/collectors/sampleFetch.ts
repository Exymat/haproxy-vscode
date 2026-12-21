/** Collects symbol references embedded in sample-fetch argument lists. */
import { commentStartIndex, ParsedLine } from "../../parser";
import { findExprEnd, isInsideQuotedString, skipSpace } from "../../parser/expressionParsing";

import { FetchReferenceRule } from "../context";
import { pushReferenceRange } from "../referenceHelpers";
import { SymbolSite } from "../types";

export interface SampleFetchCall {
  fetch: string;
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
  const chars = Array.from({ length: last.end }, () => " ");
  for (const token of line.tokens) {
    for (let offset = 0; offset < token.text.length; offset += 1) {
      chars[token.start + offset] = token.text[offset];
    }
  }
  return chars.join("");
}

function quotedSampleExpression(lineText: string, pos: number): boolean {
  if (!isInsideQuotedString(lineText, pos)) {
    return true;
  }
  let start = pos;
  while (start > 0 && lineText[start] !== '"' && lineText[start] !== "'") {
    start -= 1;
  }
  const quote = lineText[start];
  let end = pos;
  while (end < lineText.length && lineText[end] !== quote) {
    end += lineText[end] === "\\" && quote === '"' ? 2 : 1;
  }
  return lineText.slice(start, end).includes("%[");
}

export function findSampleFetchCalls(lineText: string): SampleFetchCall[] {
  const comment = commentStartIndex(lineText);
  const source = comment < 0 ? lineText : lineText.slice(0, comment);
  const calls: SampleFetchCall[] = [];
  let index = 0;
  while (index < source.length) {
    FETCH_NAME.lastIndex = index;
    const match = FETCH_NAME.exec(source);
    if (!match || match.index !== index) {
      index += 1;
      continue;
    }
    const fetch = match[0];
    const afterName = skipSpace(source, index + fetch.length);
    if (source[afterName] !== "(" || !quotedSampleExpression(source, index)) {
      index += fetch.length;
      continue;
    }
    const close = findExprEnd(source, afterName);
    const closed = close <= source.length && source[close - 1] === ")";
    const argsEnd = closed ? close - 1 : source.length;
    calls.push({
      fetch,
      args: source.slice(afterName + 1, argsEnd),
      argsStart: afterName + 1,
      argsEnd,
      closed,
    });
    index = afterName + 1;
  }
  return calls;
}

function firstFetchArgument(
  call: SampleFetchCall,
  argumentIndex: number,
): { name: string; start: number; end: number } | null {
  const parts = call.args.split(",");
  const raw = parts[argumentIndex] ?? "";
  const name = raw.trim();
  if (!name) {
    return null;
  }
  let rawStart = 0;
  for (let partIndex = 0; partIndex < argumentIndex; partIndex += 1) {
    rawStart += parts[partIndex].length + 1;
  }
  const start = call.argsStart + rawStart + raw.indexOf(name);
  return { name, start, end: start + name.length };
}

export function collectSampleFetchReferences(
  line: ParsedLine,
  scopeKey: string | null,
  references: SymbolSite[],
  rules: Record<string, FetchReferenceRule>,
): void {
  if (!line.tokens.some((token) => token?.text.includes("("))) {
    return;
  }
  const lineText = lineTextFromParsed(line);
  for (const call of findSampleFetchCalls(lineText)) {
    const rule = rules[call.fetch.toLowerCase()];
    if (!rule || !call.closed) {
      continue;
    }
    const argument = firstFetchArgument(call, rule.argument_index ?? 0);
    if (!argument) {
      continue;
    }
    pushReferenceRange(
      references,
      rule.reference_kind,
      argument.name,
      line,
      argument.start,
      argument.end,
      rule.scope === "section" ? scopeKey : null,
      rule.proxyCapabilities,
    );
  }
}
