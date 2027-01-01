/** Token-preserving fixes for deprecated and removed HAProxy syntax. */

import * as vscode from "vscode";

import { haproxyDiagnosticCode, makeQuickFix, replaceRangeEdit } from "../helpers";
import type { CodeActionProvideContext, CodeActionRule } from "../types";
import { lifecycle, removed } from "../../../language/lifecycle";
import type { HaproxySchema } from "../../../schema/types";
import { parseDocument, tokenizeLine, type ParsedLine } from "../../../parser";
import { sectionHeaderSet } from "../../../schema/layout";
import { findStatementRule } from "../../../schema/statementLayout";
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

function replacementGroup(schema: HaproxySchema, line: ParsedLine, index: number, code: string) {
  if (index === 0) return "keywords";
  const rule = findStatementRule(schema, line);
  if (code === "deprecated-action")
    return rule?.action_token_index === index ? rule.group : undefined;
  return rule?.nested_start_index != null && index >= rule.nested_start_index
    ? rule.group
    : undefined;
}

function safeReplacement(
  ctx: CodeActionProvideContext,
  diagnostic: vscode.Diagnostic,
  code: string,
) {
  const { schema, document } = ctx;
  if (!schema?.validation_rules?.lifecycle)
    return code === REMOVED_KEYWORD_CODE ? replacementForLine(document, diagnostic) : null;
  const { range } = diagnostic;
  const line = parseDocument(document, { sectionHeaders: sectionHeaderSet(schema) })[
    range.start.line
  ];
  const token = line?.tokens.find(
    (t) => t.start === range.start.character && t.end === range.end.character,
  );
  if (!token || range.start.line !== range.end.line) return null;
  const group = replacementGroup(schema, line, line.tokens.indexOf(token), code);
  const info = group ? lifecycle(schema, group, token.text.toLowerCase()) : undefined;
  if (
    !info?.replacement?.preserve_arguments ||
    (info.sections && !info.sections.includes(line.section ?? "")) ||
    !(code === REMOVED_KEYWORD_CODE ? removed(schema, info) : info.deprecated)
  )
    return null;
  const newText = info.replacement.keyword;
  return { range, newText, title: `Replace '${token.text}' with '${newText}'` };
}

const codes = [REMOVED_KEYWORD_CODE, "deprecated-action", "deprecated-keyword"];

export function provideRemovedKeywordCodeActions(
  ctx: CodeActionProvideContext,
): vscode.CodeAction[] {
  const actions: vscode.CodeAction[] = [];
  const seen = new Set<string>();
  for (const diagnostic of ctx.context.diagnostics) {
    const code = haproxyDiagnosticCode(diagnostic);
    if (!code || !codes.includes(code)) {
      continue;
    }
    const replacement = safeReplacement(ctx, diagnostic, code);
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
  codes,
  appliesTo: {},
  needsSchema: false,
  provide: provideRemovedKeywordCodeActions,
};
