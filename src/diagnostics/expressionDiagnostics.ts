/** Converts sample-expression and ACL condition issues into VS Code diagnostics. */

import * as vscode from "vscode";

import { availabilityHint } from "../language/lifecycle";
import { ParsedLine } from "../parser";
import { HaproxySchema } from "../schema/types";
import {
  DelimiterDiagnostic,
  filterExpressionIssuesAgainstDelimiters,
} from "./delimiterDiagnostics";
import { validateAclConditions } from "./aclCondition";
import {
  lineParsesQuotedSampleExpressions,
  validateExpressionBody,
  validateSampleExpressions,
} from "../language/sampleExpression";
import { sampleExpressionNameSets } from "../schema/tokens";
import { effectiveGrammarCaptures, type ArgumentGrammarParse } from "../language/argumentGrammar";
import { unquoteConfigToken } from "../parser/tokenUtils";

function mightContainExpressionSyntax(lineText: string): boolean {
  return lineText.includes("%[") || lineText.includes("%(") || lineText.includes("{");
}

function grammarUsable(parse: ArgumentGrammarParse | undefined): parse is ArgumentGrammarParse {
  return Boolean(parse && parse.state !== "budget" && parse.state !== "unsupported");
}

function tokenBody(line: ParsedLine, tokenIndex: number): { text: string; start: number } {
  const token = line.tokens[tokenIndex];
  if (!token) return { text: "", start: 0 };
  const raw = token.text;
  if (
    raw.length >= 2 &&
    ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'")))
  ) {
    return { text: raw.slice(1, -1), start: token.start + 1 };
  }
  if (raw.startsWith('"') || raw.startsWith("'")) {
    return { text: raw.slice(1), start: token.start + 1 };
  }
  return { text: unquoteConfigToken(raw), start: token.start };
}

function grammarExpressionIssues(
  line: ParsedLine,
  schema: HaproxySchema,
  parse: ArgumentGrammarParse,
) {
  const fetches = schema.sample_fetches ?? {};
  const converters = schema.sample_converters ?? {};
  const { fetchNames, convNames } = sampleExpressionNameSets(schema);
  const issues = [];
  for (const capture of effectiveGrammarCaptures(parse)) {
    const body = tokenBody(line, capture.token);
    if (capture.valueKind === "sample-expression") {
      issues.push(
        ...validateExpressionBody(
          body.text,
          body.start,
          fetches,
          converters,
          fetchNames,
          convNames,
          schema,
        ),
      );
      continue;
    }
    if (capture.valueKind === "log-format") {
      issues.push(
        ...validateSampleExpressions(body.text, schema, { parseQuoted: true }).map((issue) => ({
          ...issue,
          start: issue.start + body.start,
          end: issue.end + body.start,
        })),
      );
    }
  }
  return issues;
}

function conditionIssues(
  line: ParsedLine,
  text: string,
  schema: HaproxySchema,
  grammar: ArgumentGrammarParse,
) {
  if (grammar.conditionStart === undefined) return [];
  const start = line.tokens[grammar.conditionStart].start;
  return validateAclConditions(" ".repeat(start) + text.slice(start), schema);
}

export function expressionDiagnostics(
  line: ParsedLine,
  lineText: string,
  schema: HaproxySchema,
  delimiterIssues: DelimiterDiagnostic[] = [],
  options: { softUnknownSamples?: boolean; grammar?: ArgumentGrammarParse } = {},
): vscode.Diagnostic[] {
  const grammar = grammarUsable(options.grammar) ? options.grammar : undefined;
  if (!grammar && !mightContainExpressionSyntax(lineText)) {
    return [];
  }
  const diagnostics: vscode.Diagnostic[] = [];
  const expressionIssues = filterExpressionIssuesAgainstDelimiters(
    grammar
      ? [
          ...grammarExpressionIssues(line, schema, grammar),
          ...conditionIssues(line, lineText, schema, grammar),
        ]
      : [
          ...validateSampleExpressions(lineText, schema, {
            parseQuoted: lineParsesQuotedSampleExpressions(line, schema),
          }),
          ...validateAclConditions(lineText, schema),
        ],
    delimiterIssues,
  );
  for (const issue of expressionIssues) {
    const softUnknown =
      options.softUnknownSamples === true &&
      (issue.code === "sample-unknown-fetch" || issue.code === "sample-unknown-converter");
    diagnostics.push(
      new vscode.Diagnostic(
        new vscode.Range(line.line, issue.start, line.line, issue.end),
        issue.message,
        softUnknown ? vscode.DiagnosticSeverity.Hint : vscode.DiagnosticSeverity.Error,
      ),
    );
    const last = diagnostics[diagnostics.length - 1];
    if (issue.code === "sample-unknown-fetch" || issue.code === "sample-unknown-converter") {
      last.message = availabilityHint(
        schema,
        issue.code === "sample-unknown-fetch" ? "sample_fetches" : "sample_converters",
        lineText.slice(issue.start, issue.end),
        issue.message,
      );
    }
    last.source = issue.source;
    last.code = issue.code;
  }
  return diagnostics;
}
