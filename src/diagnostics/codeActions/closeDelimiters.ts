/** Insert missing closing delimiters and quotes at their expression boundaries. */

import * as vscode from "vscode";

import { haproxyDiagnosticCode, makeQuickFix, replaceRangeEdit } from "./helpers";
import type { CodeActionProvideContext } from "./types";
import { commentStartIndex, tokenizeLine } from "../../parser";
import { type DelimiterDiagnostic, validateLineDelimiters } from "../delimiterDiagnostics";

function missingClosers(issues: DelimiterDiagnostic[]): string {
  const quoteClosers: string[] = [];
  const delimiterClosers: string[] = [];
  for (const issue of issues) {
    const match = /^missing closing '(.)'$/.exec(issue.message);
    if (!match?.[1]) {
      continue;
    }
    if (match[1] === '"' || match[1] === "'") {
      quoteClosers.push(match[1]);
    } else {
      delimiterClosers.push(match[1]);
    }
  }
  return [...quoteClosers, ...delimiterClosers.reverse()].join("");
}

export function provideCloseDelimiterCodeActions(
  ctx: CodeActionProvideContext,
): vscode.CodeAction[] {
  const actions: vscode.CodeAction[] = [];
  const seen = new Set<string>();
  const byLine = new Map<number, DelimiterDiagnostic[]>();

  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== "delimiter-unclosed") {
      continue;
    }
    const { line: lineNo, character } = diagnostic.range.start;
    const lineText = ctx.document.lineAt(lineNo).text;
    let issues = byLine.get(lineNo);
    if (!issues) {
      issues = validateLineDelimiters(lineText).filter(
        (issue) => issue.code === "delimiter-unclosed",
      );
      byLine.set(lineNo, issues);
    }
    const inner = issues.find(
      (issue) => issue.start === character && issue.outerClose !== undefined,
    );
    const commentAt = commentStartIndex(lineText);
    let insertAt = commentAt >= 0 ? commentAt : lineText.length;
    if (inner) {
      // Keep match flags, patterns and the existing brace outside the fetch.
      const token = tokenizeLine(lineText).find((t) => t.start <= character && t.end > character)!;
      insertAt = Math.min(token.end, inner.outerClose!);
    }
    const key = lineNo + ":" + insertAt;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const closers = missingClosers(
      inner ? [inner] : issues.filter((issue) => issue.outerClose === undefined),
    );
    if (!closers) {
      continue;
    }
    actions.push(
      makeQuickFix(
        `Insert missing '${closers}'`,
        diagnostic,
        replaceRangeEdit(
          ctx.document,
          new vscode.Range(lineNo, insertAt, lineNo, insertAt),
          closers,
        ),
        true,
      ),
    );
  }
  return actions;
}
