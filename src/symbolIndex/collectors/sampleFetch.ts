/** Collects symbol references embedded in sample-fetch argument lists. */
import {
  extractExpressionSpans,
  sampleExpressionBracketAt,
  type ExpressionSpan,
} from "../../language/sampleExpression";
import { commentStartIndex, ParsedLine } from "../../parser";
import { unquoteConfigToken } from "../../parser/tokenUtils";
import {
  findClosingSquareBracket,
  findExprEnd,
  isInsideQuotedString,
  skipSpace,
} from "../../parser/expressionParsing";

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

export function findSampleFetchCalls(lineText: string): SampleFetchCall[] {
  const comment = commentStartIndex(lineText);
  const source = comment < 0 ? lineText : lineText.slice(0, comment);
  const calls: SampleFetchCall[] = [];
  let spans: ExpressionSpan[] | undefined;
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
    if (isInsideQuotedString(source, index)) {
      spans ??= extractExpressionSpans(source, { parseQuoted: true });
      if (!spans.some((span) => index >= span.start && index < span.start + span.text.length)) {
        index += fetch.length;
        continue;
      }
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

function fetchArgument(
  call: SampleFetchCall,
  argumentIndex: number,
): { name: string; start: number; end: number } | null {
  const parts = call.args.split(",");
  const raw = parts[argumentIndex] ?? "";
  const name = unquoteConfigToken(raw.trim());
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
    const argument = fetchArgument(call, rule.argument_index ?? 0);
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
