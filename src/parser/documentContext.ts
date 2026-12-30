/** Builds editor completion and hover context for a cursor position in a HAProxy document. */
import * as vscode from "vscode";

import { DocumentAnalysis, getDocumentAnalysis } from "./documentAnalysis";
import { CompletionKind, EDITOR_KINDS } from "../core/editorKinds";
import { HaproxyLanguageData } from "../language/languageData";
import { isConditionalOrStatusDirective } from "./conditionalDirectives";
import { commentStartIndex, ParsedLine, ParsedToken } from "./index";
import { HaproxySchema } from "../schema/types";
import { sortedSectionHeaders } from "../schema/layout";
import { candidateRules, ruleMatchesLine } from "../schema/statementLayout";
import {
  findLastSampleExpression,
  lineParsesQuotedSampleExpressions,
} from "../language/sampleExpression";
import { keywordsForSection } from "../language/languageDataIndexes";
import {
  isSectionHeaderCompletionContext,
  isSectionHeaderFromModifierCompletion,
  sectionHeaderFromProfileTokenIndex,
} from "../language/sectionUtils";
import { resolveTokenIndex } from "./tokenUtils";
import {
  findClosingBrace,
  findClosingSquareBracket,
  findExprEnd,
  isInsideQuotedString,
  readIdentifier,
  skipSpace,
} from "./expressionParsing";

export type { CompletionKind } from "../core/editorKinds";
export { EDITOR_KINDS } from "../core/editorKinds";

export interface DocumentContext {
  line: ParsedLine;
  lineText: string;
  tokenIndex: number;
  token: ParsedToken | null;
  kind: CompletionKind;
  prefix: string;
}

function linePrefixBeforeCursor(lineText: string, character: number): string {
  return lineText.slice(0, character);
}

function classifyByRules(
  schema: HaproxySchema,
  line: ParsedLine,
  tokenIndex: number,
): CompletionKind | null {
  for (const rule of candidateRules(schema, line)) {
    if (!ruleMatchesLine(rule, line.tokens)) {
      continue;
    }
    const minIdx =
      rule.minimum_token_index ??
      rule.value_token_index ??
      rule.action_token_index ??
      rule.nested_start_index ??
      rule.phase_token_index ??
      1;
    if (tokenIndex >= minIdx) {
      if (rule.kind === "directive" && rule.value_token_index !== undefined) {
        return EDITOR_KINDS.directiveArgument;
      }
      return rule.kind;
    }
  }
  return null;
}

function sampleExpressionAllowedAt(
  lineText: string,
  position: number,
  parseQuoted: boolean,
): boolean {
  return parseQuoted || !isInsideQuotedString(lineText, position);
}

function insideUnclosedFetchArgument(
  lineText: string,
  character: number,
  parseQuoted: boolean,
): boolean {
  const before = lineText.slice(0, character);
  const sample = findLastSampleExpression(before);
  const aclStart = before.lastIndexOf("{");
  const sampleOpen =
    sample !== null &&
    sampleExpressionAllowedAt(lineText, sample.percent, parseQuoted) &&
    findClosingSquareBracket(before, sample.bracket) < 0;
  const aclOpen =
    aclStart >= 0 &&
    before[aclStart - 1] !== "%" &&
    !isInsideQuotedString(lineText, aclStart) &&
    findClosingBrace(before, aclStart) < 0;
  if (!sampleOpen && !aclOpen) {
    return false;
  }
  const expression = before.slice(sampleOpen && sample ? sample.bracket + 1 : aclStart + 1);
  const fetch = readIdentifier(expression, 0);
  const end = skipSpace(expression, fetch.end);
  if (expression[end] !== "(") {
    return false;
  }
  const afterArgs = findExprEnd(expression, end);
  return afterArgs >= expression.length && expression[expression.length - 1] !== ")";
}

function expressionKindAt(
  lineText: string,
  character: number,
  parseQuoted: boolean,
): CompletionKind | null {
  const before = lineText.slice(0, character);
  const sample = findLastSampleExpression(before);
  const aclStart = before.lastIndexOf("{");
  const sampleOpen =
    sample !== null &&
    sampleExpressionAllowedAt(lineText, sample.percent, parseQuoted) &&
    findClosingSquareBracket(before, sample.bracket) < 0;
  const aclOpen =
    aclStart >= 0 &&
    before[aclStart - 1] !== "%" &&
    !isInsideQuotedString(lineText, aclStart) &&
    findClosingBrace(before, aclStart) < 0;
  if (!sampleOpen && !aclOpen) {
    return null;
  }
  const expression = before.slice(sampleOpen && sample ? sample.bracket + 1 : aclStart + 1);
  const fetch = readIdentifier(expression, 0);
  let end = skipSpace(expression, fetch.end);
  if (expression[end] === "(") {
    end = findExprEnd(expression, end);
  }
  return expression[skipSpace(expression, end)] === ","
    ? EDITOR_KINDS.expressionConverter
    : EDITOR_KINDS.expressionFetch;
}

export function getDocumentContext(
  document: vscode.TextDocument,
  position: vscode.Position,
  schema: HaproxySchema,
  analysis: DocumentAnalysis = getDocumentAnalysis(document, schema),
): DocumentContext | null {
  return contextForLine(document, position, schema, analysis.parsed[position.line]);
}

export function contextForLine(
  document: vscode.TextDocument,
  position: vscode.Position,
  schema: HaproxySchema,
  line: ParsedLine | undefined,
): DocumentContext | null {
  if (!line) {
    return null;
  }

  const lineText = document.lineAt(position.line).text;
  const comment = commentStartIndex(lineText);
  if (comment >= 0 && position.character >= comment) {
    return null;
  }
  const resolved = resolveTokenIndex(line, position.character);
  const tokenIndex = resolved.index;
  const token = resolved.token;
  const prefix = linePrefixBeforeCursor(lineText, position.character);
  const parseQuoted = lineParsesQuotedSampleExpressions(line, schema);
  if (insideUnclosedFetchArgument(lineText, position.character, parseQuoted)) {
    return { line, lineText, tokenIndex, token, kind: EDITOR_KINDS.directiveArgument, prefix };
  }

  if (line.isSectionHeader && tokenIndex > 0) {
    if (isSectionHeaderFromModifierCompletion(line, tokenIndex, schema)) {
      return {
        line,
        lineText,
        tokenIndex,
        token,
        kind: EDITOR_KINDS.sectionHeaderModifier,
        prefix,
      };
    }
    const profileIndex = sectionHeaderFromProfileTokenIndex(line, schema);
    const fromToken = profileIndex > 0 ? line.tokens[profileIndex - 1] : undefined;
    const afterFrom = fromToken !== undefined && position.character > fromToken.end;
    if (profileIndex < 0 || (tokenIndex < profileIndex && !afterFrom)) {
      return null;
    }
    return {
      line,
      lineText,
      tokenIndex,
      token,
      kind: EDITOR_KINDS.directiveArgument,
      prefix,
    };
  }

  const firstToken = line.tokens[0]?.text;
  if (isConditionalOrStatusDirective(schema, firstToken)) {
    return null;
  }

  const exprKind = expressionKindAt(lineText, position.character, parseQuoted);
  if (exprKind) {
    return { line, lineText, tokenIndex, token, kind: exprKind, prefix };
  }

  if (isSectionHeaderCompletionContext(line, tokenIndex, lineText, position.character)) {
    return { line, lineText, tokenIndex, token, kind: EDITOR_KINDS.section, prefix };
  }

  const fromRules = classifyByRules(schema, line, tokenIndex);
  if (fromRules) {
    return { line, lineText, tokenIndex, token, kind: fromRules, prefix };
  }

  if (tokenIndex > 0) {
    return { line, lineText, tokenIndex, token, kind: EDITOR_KINDS.directiveArgument, prefix };
  }

  return { line, lineText, tokenIndex, token, kind: EDITOR_KINDS.directive, prefix };
}

export { groupItems, keywordsForSection } from "../language/languageDataIndexes";

export function sectionKeywordNames(data: HaproxyLanguageData, section: string | null): string[] {
  return keywordsForSection(data, section).map((kw) => kw.name);
}

export function getSectionKeywords(schema: HaproxySchema): string[] {
  return sortedSectionHeaders(schema);
}
