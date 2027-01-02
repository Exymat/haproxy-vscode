/** Emits diagnostics for invalid log-format sample expressions. */

import * as vscode from "vscode";

import {
  LogFormatLineMemo,
  validateLogFormatItems,
  validateLogFormatLine,
} from "../language/logFormat";
import { effectiveGrammarCaptures, type ArgumentGrammarParse } from "../language/argumentGrammar";
import { ParsedLine } from "../parser";
import { HaproxySchema } from "../schema/types";

function grammarLogFormatIssues(
  line: ParsedLine,
  lineText: string,
  schema: HaproxySchema,
  parse: ArgumentGrammarParse,
) {
  const issues = [];
  for (const capture of effectiveGrammarCaptures(parse)) {
    if (capture.valueKind !== "log-format") continue;
    const token = line.tokens[capture.token];
    if (!token) continue;
    issues.push(
      ...validateLogFormatItems(lineText.slice(token.start, token.end), token.start, schema),
    );
  }
  return issues;
}

export function logFormatDiagnostics(
  line: ParsedLine,
  lineText: string,
  schema: HaproxySchema,
  memo?: LogFormatLineMemo,
  grammar?: ArgumentGrammarParse,
): vscode.Diagnostic[] {
  const diagnostics: vscode.Diagnostic[] = [];
  const covered = grammar && grammar.state !== "budget" && grammar.state !== "unsupported";
  const found = covered
    ? grammarLogFormatIssues(line, lineText, schema, grammar)
    : validateLogFormatLine(lineText, line.tokens, schema, memo?.regions);
  for (const issue of found) {
    diagnostics.push(
      new vscode.Diagnostic(
        new vscode.Range(line.line, issue.start, line.line, issue.end),
        issue.message,
        vscode.DiagnosticSeverity.Error,
      ),
    );
    const last = diagnostics[diagnostics.length - 1];
    last.source = "haproxy";
    last.code = issue.code;
  }
  return diagnostics;
}
