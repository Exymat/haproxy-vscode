/** Quick fixes that rewrite removed HAProxy keywords to the replacement named by the diagnostic. */

import * as vscode from "vscode";

import { haproxyDiagnosticCode, makeQuickFix, replaceRangeEdit } from "../helpers";
import type { CodeActionProvideContext, CodeActionRule } from "../types";
import { tokenizeLine } from "../../../parser";
import { REMOVED_KEYWORD_CODE } from "../../versioned/leftoverRemovedKeywords";

const TIMEOUT_REPLACEMENTS: Record<string, string> = {
  clitimeout: "timeout client",
  contimeout: "timeout connect",
  srvtimeout: "timeout server",
};

function replacementForLine(
  document: vscode.TextDocument,
  diagnostic: vscode.Diagnostic,
): { range: vscode.Range; newText: string; title: string } | null {
  const lineNo = diagnostic.range.start.line;
  const tokens = tokenizeLine(document.lineAt(lineNo).text);
  const keyword = tokens[0]?.text.toLowerCase();
  if (!keyword || !tokens[0]) {
    return null;
  }

  const timeout = TIMEOUT_REPLACEMENTS[keyword];
  if (timeout) {
    return {
      range: new vscode.Range(lineNo, tokens[0].start, lineNo, tokens[0].end),
      newText: timeout,
      title: `Replace '${tokens[0].text}' with '${timeout}'`,
    };
  }

  if (keyword === "tune.chksize") {
    return {
      range: new vscode.Range(lineNo, tokens[0].start, lineNo, tokens[0].end),
      newText: "tune.bufsize",
      title: "Replace 'tune.chksize' with 'tune.bufsize'",
    };
  }

  if (keyword === "bind") {
    const process = tokens.find((token) => token.text.toLowerCase() === "process");
    if (!process) {
      return null;
    }
    return {
      range: new vscode.Range(lineNo, process.start, lineNo, process.end),
      newText: "thread",
      title: "Replace 'process' with 'thread'",
    };
  }

  return null;
}

export function provideRemovedKeywordCodeActions(
  ctx: CodeActionProvideContext,
): vscode.CodeAction[] {
  const actions: vscode.CodeAction[] = [];
  const seen = new Set<string>();
  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== REMOVED_KEYWORD_CODE) {
      continue;
    }
    const replacement = replacementForLine(ctx.document, diagnostic);
    if (!replacement) {
      continue;
    }
    const key = `${diagnostic.range.start.line}:${replacement.title}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    actions.push(
      makeQuickFix(
        replacement.title,
        diagnostic,
        replaceRangeEdit(ctx.document, replacement.range, replacement.newText),
        true,
      ),
    );
  }
  return actions;
}

export const removedKeywordCodeActionRule: CodeActionRule = {
  id: "removed-keyword-replacements",
  codes: [REMOVED_KEYWORD_CODE],
  appliesTo: {},
  needsSchema: false,
  provide: provideRemovedKeywordCodeActions,
};
