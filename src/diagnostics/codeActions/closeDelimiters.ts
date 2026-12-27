/** Quick fix that appends missing closing delimiters and quotes. */

import * as vscode from "vscode";

import { haproxyDiagnosticCode, makeQuickFix, replaceRangeEdit } from "./helpers";
import type { CodeActionProvideContext } from "./types";
import { commentStartIndex } from "../../parser";
import { validateLineDelimiters } from "../delimiterDiagnostics";

function missingClosers(lineText: string): string {
  const issues = validateLineDelimiters(lineText).filter(
    (issue) => issue.code === "delimiter-unclosed",
  );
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
  const seen = new Set<number>();

  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== "delimiter-unclosed") {
      continue;
    }
    const lineNo = diagnostic.range.start.line;
    if (seen.has(lineNo)) {
      continue;
    }
    seen.add(lineNo);

    const lineText = ctx.document.lineAt(lineNo).text;
    const closers = missingClosers(lineText);
    if (!closers) {
      continue;
    }
    const commentAt = commentStartIndex(lineText);
    const insertAt = commentAt >= 0 ? commentAt : lineText.length;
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
