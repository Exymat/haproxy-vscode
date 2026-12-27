/** Extracts and validates HAProxy sample expression spans. */
import { commentStartIndex, ParsedLine } from "../parser";
import { canCast, resolveOutType, SampleDiagnostic, sampleIssue } from "../parser/expressionTypes";
import {
  findClosingSquareBracket,
  isInsideQuotedString,
  parseArgList,
  readIdentifier,
  sampleMaxArgs,
  sampleMinArgs,
  skipSpace,
} from "../parser/expressionParsing";
import { logFormatDirectiveKeywordSet } from "../schema/layout";
import { actionCompletionKindSet } from "../schema/semantic";
import { findStatementRule } from "../schema/statementLayout";
import { sampleExpressionNameSets } from "../schema/tokens";
import { HaproxySchema, SampleFunction } from "../schema/types";
import { validationRecord } from "../schema/validation";

export type { SampleDiagCode, SampleDiagnostic } from "../parser/expressionTypes";

const ACTION_DIRECTIVES = new Set([
  "http-request",
  "http-response",
  "http-after-response",
  "tcp-request",
  "tcp-response",
  "quic-initial",
]);

/** HAProxy unquotes these arguments and then parses `%[…]` sample expressions. */
export function lineParsesQuotedSampleExpressions(
  line: ParsedLine,
  schema: HaproxySchema,
): boolean {
  const keyword = line.tokens[0]?.text.toLowerCase() ?? "";
  if (!keyword) {
    return false;
  }
  if (logFormatDirectiveKeywordSet(schema).has(keyword) || ACTION_DIRECTIVES.has(keyword)) {
    return true;
  }
  const rule = findStatementRule(schema, line);
  return Boolean(rule && actionCompletionKindSet(schema).has(rule.kind));
}

export interface ExpressionSpan {
  text: string;
  /** Column of the first character inside `%[` or `{`. */
  start: number;
}

export interface SampleExpressionOpen {
  percent: number;
  bracket: number;
}

/** Index of `[` for `%[`, `%{flags}[`, or `%(name)[` sample wrappers. */
export function sampleExpressionBracketAt(source: string, percent: number): number {
  if (source[percent] !== "%" || source[percent + 1] === "%") {
    return -1;
  }
  let pos = percent + 1;
  if (source[pos] === "(") {
    const close = source.indexOf(")", pos + 1);
    if (close < 0) {
      return -1;
    }
    pos = close + 1;
  }
  if (source[pos] === "{") {
    const close = source.indexOf("}", pos + 1);
    if (close < 0) {
      return -1;
    }
    pos = close + 1;
  }
  return source[pos] === "[" ? pos : -1;
}

export function findNextSampleExpression(
  source: string,
  from: number,
): SampleExpressionOpen | null {
  let idx = from;
  while (idx < source.length) {
    const percent = source.indexOf("%", idx);
    if (percent < 0) {
      return null;
    }
    if (source[percent + 1] === "%") {
      idx = percent + 2;
      continue;
    }
    const bracket = sampleExpressionBracketAt(source, percent);
    if (bracket >= 0) {
      return { percent, bracket };
    }
    idx = percent + 1;
  }
  return null;
}

export function findLastSampleExpression(
  source: string,
  end = source.length,
): SampleExpressionOpen | null {
  let last: SampleExpressionOpen | null = null;
  let idx = 0;
  while (idx < end) {
    const next = findNextSampleExpression(source, idx);
    if (!next || next.percent >= end) {
      break;
    }
    last = next;
    idx = next.bracket + 1;
  }
  return last;
}

export function extractExpressionSpans(
  lineText: string,
  options: { parseQuoted?: boolean } = {},
): ExpressionSpan[] {
  const spans: ExpressionSpan[] = [];
  const comment = commentStartIndex(lineText);
  const source = comment < 0 ? lineText : lineText.slice(0, comment);
  let idx = 0;
  while (idx < source.length) {
    const open = findNextSampleExpression(source, idx);
    if (!open) {
      break;
    }
    if (!options.parseQuoted && isInsideQuotedString(source, open.percent)) {
      idx = open.bracket + 1;
      continue;
    }
    const start = open.bracket + 1;
    const end = findClosingSquareBracket(source, open.bracket);
    if (end < 0) {
      spans.push({ text: source.slice(start), start });
      break;
    }
    spans.push({ text: source.slice(start, end), start });
    idx = end + 1;
  }

  // ACL conditions use { ... }; only %[ ... ] are sample expressions (see configuration.txt §7).
  return spans;
}

function validateFetchArgs(
  name: string,
  spec: SampleFunction,
  parsed: ReturnType<typeof parseArgList>,
  _spanStart: number,
): SampleDiagnostic | undefined {
  const maxArgs = sampleMaxArgs(spec);

  if (maxArgs === 0 && parsed.hadParens && parsed.args.length > 0) {
    const first = parsed.args[0];
    return sampleIssue(
      first.start,
      first.end,
      `fetch method '${name}' : expected ')' before '${first.text}'`,
      "sample-fetch-args",
    );
  }

  if (parsed.error) {
    return parsed.error;
  }

  if (name === "payload_lv" && parsed.args.length >= 2) {
    const lenArg = parsed.args[1];
    const lenVal = Number.parseInt(lenArg.text.trim(), 10);
    if (!Number.isNaN(lenVal) && lenVal === 0) {
      return sampleIssue(
        lenArg.start,
        lenArg.end,
        `invalid args in fetch method 'payload_lv' : payload length must be > 0`,
        "sample-fetch-args",
      );
    }
  }

  if (parsed.args.length > maxArgs && maxArgs > 0) {
    const extra = parsed.args[maxArgs];
    return sampleIssue(
      extra.start,
      extra.end,
      `fetch method '${name}' : unexpected argument`,
      "sample-fetch-args",
    );
  }

  return undefined;
}

function validateConverterArgs(
  name: string,
  spec: SampleFunction,
  parsed: ReturnType<typeof parseArgList>,
  _nameStart: number,
): SampleDiagnostic | undefined {
  const maxArgs = sampleMaxArgs(spec);

  if (maxArgs === 0 && parsed.hadParens && parsed.args.length > 0) {
    return sampleIssue(
      parsed.args[0].start,
      parsed.args[0].end,
      `converter '${name}' does not support any args`,
      "sample-converter-args",
    );
  }

  if (parsed.error) {
    return parsed.error;
  }

  if (parsed.args.length > maxArgs && maxArgs > 0) {
    const extra = parsed.args[maxArgs];
    return sampleIssue(
      extra.start,
      extra.end,
      `converter '${name}' : unexpected argument`,
      "sample-converter-args",
    );
  }

  return undefined;
}

function lookupSample(
  name: string,
  table: Record<string, SampleFunction>,
): SampleFunction | undefined {
  return table[name] ?? table[name.toLowerCase()];
}

function resolveFetchHead(
  body: string,
  spanStart: number,
  fetches: Record<string, SampleFunction>,
  fetchNames: Set<string>,
):
  | { done: true; issues: SampleDiagnostic[] }
  | { done: false; pos: number; spec: SampleFunction; name: string } {
  const issues: SampleDiagnostic[] = [];
  const id = readIdentifier(body, 0);
  if (!id.name) {
    if (body.trimStart().startsWith("(")) {
      issues.push(
        sampleIssue(spanStart, spanStart + 1, "missing fetch method", "sample-missing-fetch"),
      );
    }
    return { done: true, issues };
  }

  const fetchSpec = lookupSample(id.name, fetches);
  if (!fetchSpec && !fetchNames.has(id.name.toLowerCase())) {
    if (id.name.startsWith("wurfl-")) {
      return { done: true, issues };
    }
    issues.push(
      sampleIssue(
        spanStart,
        spanStart + id.name.length,
        `unknown fetch method '${id.name}'`,
        "sample-unknown-fetch",
      ),
    );
    return { done: true, issues };
  }

  return {
    done: false,
    pos: id.end,
    spec: fetchSpec ?? { name: id.name, args: [], out_type: "any" },
    name: id.name,
  };
}

function converterSyntaxIssue(
  body: string,
  spanStart: number,
  pos: number,
  lastConv: string,
): SampleDiagnostic {
  return sampleIssue(
    spanStart + pos,
    spanStart + pos + 1,
    lastConv ? `missing comma after converter '${lastConv}'` : "missing comma after fetch keyword",
    "sample-syntax",
  );
}

function validateConverterStep(
  body: string,
  spanStart: number,
  convId: { name: string; end: number },
  pos: number,
  converters: Record<string, SampleFunction>,
  convNames: Set<string>,
  sampleType: string,
  schema: HaproxySchema,
):
  | { done: true; issue: SampleDiagnostic }
  | { done: false; pos: number; sampleType: string; lastConv: string } {
  const convSpec = lookupSample(convId.name, converters);
  if (!convSpec && !convNames.has(convId.name.toLowerCase())) {
    return {
      done: true,
      issue: sampleIssue(
        spanStart + (convId.end - convId.name.length),
        spanStart + convId.end,
        `unknown converter '${convId.name}'`,
        "sample-unknown-converter",
      ),
    };
  }

  const cspec = convSpec ?? { name: convId.name, args: [], in_type: "any", out_type: "any" };
  const inType = cspec.in_type || "any";
  if (!canCast(sampleType, inType, schema)) {
    return {
      done: true,
      issue: sampleIssue(
        spanStart + (convId.end - convId.name.length),
        spanStart + convId.end,
        `converter '${convId.name}' cannot be applied`,
        "sample-converter-cast",
      ),
    };
  }

  const parsedConv = parseArgList(
    body,
    pos,
    spanStart,
    cspec.args,
    Number(
      validationRecord(schema, "converter_min_args")[convId.name] ??
        validationRecord(schema, "converter_min_args")[convId.name.toLowerCase()],
    ) || 0,
    "sample-converter-args",
  );
  const convArgIssue = validateConverterArgs(convId.name, cspec, parsedConv, spanStart);
  if (convArgIssue) {
    return { done: true, issue: convArgIssue };
  }
  return {
    done: false,
    pos: parsedConv.end,
    sampleType: resolveOutType(sampleType, cspec, schema),
    lastConv: convId.name,
  };
}

function validateConverterChain(
  body: string,
  spanStart: number,
  startPos: number,
  sampleType: string,
  converters: Record<string, SampleFunction>,
  convNames: Set<string>,
  schema: HaproxySchema,
): SampleDiagnostic[] {
  const issues: SampleDiagnostic[] = [];
  let pos = startPos;
  let lastConv = "";
  let currentType = sampleType;

  while (true) {
    pos = skipSpace(body, pos);
    if (pos >= body.length) {
      break;
    }
    if (body[pos] === ")") {
      issues.push(converterSyntaxIssue(body, spanStart, pos, lastConv));
      return issues;
    }
    if (body[pos] !== ",") {
      break;
    }
    pos++;
    pos = skipSpace(body, pos);
    const convId = readIdentifier(body, pos);
    if (!convId.name) {
      break;
    }
    pos = convId.end;

    const step = validateConverterStep(
      body,
      spanStart,
      convId,
      pos,
      converters,
      convNames,
      currentType,
      schema,
    );
    if (step.done) {
      issues.push(step.issue);
      return issues;
    }
    pos = step.pos;
    currentType = step.sampleType;
    lastConv = step.lastConv;
  }

  pos = skipSpace(body, pos);
  if (pos < body.length) {
    issues.push(
      sampleIssue(
        spanStart + pos,
        spanStart + Math.min(pos + 8, body.length),
        `unexpected token '${body.slice(pos, pos + 8)}'`,
        "sample-syntax",
      ),
    );
  }
  return issues;
}

export function validateExpressionBody(
  body: string,
  spanStart: number,
  fetches: Record<string, SampleFunction>,
  converters: Record<string, SampleFunction>,
  fetchNames: Set<string>,
  convNames: Set<string>,
  schema: HaproxySchema,
): SampleDiagnostic[] {
  const head = resolveFetchHead(body, spanStart, fetches, fetchNames);
  if (head.done) {
    return head.issues;
  }

  const parsedFetch = parseArgList(
    body,
    head.pos,
    spanStart,
    head.spec.args,
    Number(validationRecord(schema, "fetch_min_args")[head.name]) ||
      sampleMinArgs(head.spec, head.name, 0),
  );
  const fetchArgIssue = validateFetchArgs(head.name, head.spec, parsedFetch, spanStart);
  if (fetchArgIssue) {
    return [fetchArgIssue];
  }

  return validateConverterChain(
    body,
    spanStart,
    parsedFetch.end,
    head.spec.out_type || "any",
    converters,
    convNames,
    schema,
  );
}

export function validateSampleExpressions(
  lineText: string,
  schema: HaproxySchema,
  options: { parseQuoted?: boolean } = {},
): SampleDiagnostic[] {
  const fetches = schema.sample_fetches ?? {};
  const converters = schema.sample_converters ?? {};
  const { fetchNames, convNames } = sampleExpressionNameSets(schema);

  const issues: SampleDiagnostic[] = [];
  for (const span of extractExpressionSpans(lineText, options)) {
    issues.push(
      ...validateExpressionBody(
        span.text,
        span.start,
        fetches,
        converters,
        fetchNames,
        convNames,
        schema,
      ),
    );
  }
  return issues;
}
