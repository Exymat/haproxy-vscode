/** Validates sample-fetch subexpressions inside ACL condition braces. */

import { HaproxySchema } from "../schema/types";
import { keywordGroupSet } from "../schema/keywords";
import { sampleExpressionNameSets } from "../schema/tokens";
import { commentStartIndex } from "../parser";
import {
  findClosingBrace,
  findExprEnd,
  isInsideQuotedString,
  readIdentifier,
  skipSpace,
} from "../parser/expressionParsing";
import {
  ExpressionSpan,
  SampleDiagnostic,
  validateExpressionBody,
} from "../language/sampleExpression";
import { sampleIssue } from "../parser/expressionTypes";

function isAclOnlyCriterion(
  name: string,
  aclCriteria: Set<string>,
  fetchNames: Set<string>,
  fetches: Record<string, import("../schema").SampleFunction>,
): boolean {
  const lower = name.toLowerCase();
  if (!aclCriteria.has(lower)) {
    return false;
  }
  if (fetchNames.has(lower) || fetches[name] || fetches[lower]) {
    return false;
  }
  return true;
}

export function extractAclConditionSpans(lineText: string): ExpressionSpan[] {
  const spans: ExpressionSpan[] = [];
  const comment = commentStartIndex(lineText);
  const source = comment < 0 ? lineText : lineText.slice(0, comment);
  let idx = 0;
  while (idx < source.length) {
    const open = source.indexOf("{", idx);
    if (open < 0) {
      break;
    }
    if ((open > 0 && source[open - 1] === "%") || isInsideQuotedString(source, open)) {
      idx = open + 1;
      continue;
    }
    const close = findClosingBrace(source, open);
    const start = open + 1;
    if (close < 0) {
      spans.push({ text: source.slice(start), start });
      break;
    }
    spans.push({ text: source.slice(start, close), start });
    idx = close + 1;
  }
  return spans;
}

function validateBareAclFetch(
  body: string,
  spanStart: number,
  id: { name: string; end: number },
  idStart: number,
  leading: boolean,
  aclOnly: boolean,
  schema: HaproxySchema,
  fetches: Record<string, import("../schema").SampleFunction>,
  converters: Record<string, import("../schema").SampleFunction>,
  fetchNames: Set<string>,
  convNames: Set<string>,
): { issues: SampleDiagnostic[]; done: boolean } {
  const issues: SampleDiagnostic[] = [];
  const knownFetch =
    fetchNames.has(id.name.toLowerCase()) ||
    Boolean(fetches[id.name] || fetches[id.name.toLowerCase()]);
  if (leading && !aclOnly && !knownFetch && !id.name.startsWith("wurfl-")) {
    issues.push(
      sampleIssue(
        spanStart + idStart,
        spanStart + id.end,
        `unknown fetch method '${id.name}'`,
        "sample-unknown-fetch",
      ),
    );
  }
  const tail = skipSpace(body, id.end);
  if (knownFetch && (tail >= body.length || body[tail] === ",")) {
    issues.push(
      ...validateExpressionBody(
        body.slice(idStart),
        spanStart + idStart,
        fetches,
        converters,
        fetchNames,
        convNames,
        schema,
      ),
    );
    return { issues, done: true };
  }
  return { issues, done: false };
}

/** Validate only sample-fetch subexpressions inside an ACL condition (not -m / eq / predefined ACLs). */
export function validateAclConditions(lineText: string, schema: HaproxySchema): SampleDiagnostic[] {
  const fetches = schema.sample_fetches ?? {};
  const converters = schema.sample_converters ?? {};
  const { fetchNames, convNames } = sampleExpressionNameSets(schema);
  const aclCriteria = keywordGroupSet(schema, "acl_criteria");

  const issues: SampleDiagnostic[] = [];
  for (const span of extractAclConditionSpans(lineText)) {
    const body = span.text;
    let pos = 0;
    let leading = true;
    while (pos < body.length) {
      pos = skipSpace(body, pos);
      if (pos >= body.length) {
        break;
      }
      if (body[pos] === "(" && !isInsideQuotedString(body, pos)) {
        const end = findExprEnd(body, pos);
        if (end === body.length && body[end - 1] !== ")") {
          issues.push(
            sampleIssue(
              span.start + pos,
              span.start + pos + 1,
              "missing closing ')'",
              "sample-syntax",
            ),
          );
        }
        issues.push(
          ...validateExpressionBody(
            body.slice(pos, end),
            span.start + pos,
            fetches,
            converters,
            fetchNames,
            convNames,
            schema,
          ),
        );
        pos = end;
        leading = false;
        continue;
      }
      const idStart = skipSpace(body, pos);
      const id = readIdentifier(body, pos);
      if (!id.name) {
        pos += 1;
        continue;
      }
      const aclOnly = isAclOnlyCriterion(id.name, aclCriteria, fetchNames, fetches);
      const after = skipSpace(body, id.end);
      if (after < body.length && body[after] === "(") {
        const end = findExprEnd(body, after);
        if (end >= body.length && !body.slice(after, end).includes(")")) {
          issues.push(
            sampleIssue(
              span.start + after,
              span.start + after + 1,
              "missing closing ')'",
              "sample-syntax",
            ),
          );
        }
        if (!aclOnly) {
          issues.push(
            ...validateExpressionBody(
              body.slice(pos, end),
              span.start + pos,
              fetches,
              converters,
              fetchNames,
              convNames,
              schema,
            ),
          );
        }
        pos = end;
        leading = false;
        continue;
      }
      const bare = validateBareAclFetch(
        body,
        span.start,
        id,
        idStart,
        leading,
        aclOnly,
        schema,
        fetches,
        converters,
        fetchNames,
        convNames,
      );
      issues.push(...bare.issues);
      if (bare.done) {
        break;
      }
      pos = id.end;
      leading = false;
    }
  }
  return issues;
}
