/** Quick fixes that delete rejected leftover tokens or unused experimental flags. */

import * as vscode from "vscode";

import { deleteLineRange, haproxyDiagnosticCode, makeQuickFix, replaceRangeEdit } from "../helpers";
import type { CodeActionProvideContext, CodeActionRule } from "../types";
import { tokenizeLine } from "../../../parser";
import { UNUSED_EXPERIMENTAL_FLAG_VERSIONS } from "../../versioned/compatibility";
import { UNUSED_EXPERIMENTAL_FLAG_CODE } from "../../experimentalDiagnostics";
import {
  dynamicServerEnabledRule,
  DYNAMIC_SERVER_ENABLED_CODE,
} from "../../versioned/dynamicServerEnabled";
import { emptyArgumentsRule, EMPTY_ARGUMENT_CODE } from "../../versioned/emptyArguments";

function deleteTokenRange(
  document: vscode.TextDocument,
  lineNo: number,
  start: number,
  end: number,
): vscode.Range {
  const text = document.lineAt(lineNo).text;
  let from = start;
  let to = end;
  if (from > 0 && /\s/.test(text[from - 1] ?? "")) {
    from -= 1;
  } else if (to < text.length && /\s/.test(text[to] ?? "")) {
    to += 1;
  }
  return new vscode.Range(lineNo, from, lineNo, to);
}

export function provideDynamicServerEnabledCodeActions(
  ctx: CodeActionProvideContext,
): vscode.CodeAction[] {
  const actions: vscode.CodeAction[] = [];
  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== DYNAMIC_SERVER_ENABLED_CODE) {
      continue;
    }
    actions.push(
      makeQuickFix(
        "Remove 'enabled' from dynamic server",
        diagnostic,
        replaceRangeEdit(
          ctx.document,
          deleteTokenRange(
            ctx.document,
            diagnostic.range.start.line,
            diagnostic.range.start.character,
            diagnostic.range.end.character,
          ),
          "",
        ),
        true,
      ),
    );
  }
  return actions;
}

export function provideEmptyArgumentCodeActions(
  ctx: CodeActionProvideContext,
): vscode.CodeAction[] {
  const actions: vscode.CodeAction[] = [];
  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== EMPTY_ARGUMENT_CODE) {
      continue;
    }
    actions.push(
      makeQuickFix(
        "Remove empty argument",
        diagnostic,
        replaceRangeEdit(
          ctx.document,
          deleteTokenRange(
            ctx.document,
            diagnostic.range.start.line,
            diagnostic.range.start.character,
            diagnostic.range.end.character,
          ),
          "",
        ),
        true,
      ),
    );
  }
  return actions;
}

export function provideUnusedExperimentalFlagCodeActions(
  ctx: CodeActionProvideContext,
): vscode.CodeAction[] {
  const actions: vscode.CodeAction[] = [];
  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== UNUSED_EXPERIMENTAL_FLAG_CODE) {
      continue;
    }
    const lineNo = diagnostic.range.start.line;
    const tokens = tokenizeLine(ctx.document.lineAt(lineNo).text);
    if (tokens[0]?.text.toLowerCase() !== "expose-experimental-directives") {
      continue;
    }
    actions.push(
      makeQuickFix(
        "Remove unused 'expose-experimental-directives'",
        diagnostic,
        replaceRangeEdit(ctx.document, deleteLineRange(ctx.document, lineNo), ""),
        true,
      ),
    );
  }
  return actions;
}

export const dynamicServerEnabledCodeActionRule: CodeActionRule = {
  id: "dynamic-server-enabled",
  codes: [DYNAMIC_SERVER_ENABLED_CODE],
  appliesTo: dynamicServerEnabledRule.appliesTo,
  needsSchema: false,
  provide: provideDynamicServerEnabledCodeActions,
};

export const emptyArgumentCodeActionRule: CodeActionRule = {
  id: "empty-argument",
  codes: [EMPTY_ARGUMENT_CODE],
  appliesTo: emptyArgumentsRule.appliesTo,
  needsSchema: false,
  provide: provideEmptyArgumentCodeActions,
};

export const unusedExperimentalFlagCodeActionRule: CodeActionRule = {
  id: "unused-experimental-flag",
  codes: [UNUSED_EXPERIMENTAL_FLAG_CODE],
  appliesTo: UNUSED_EXPERIMENTAL_FLAG_VERSIONS,
  needsSchema: false,
  provide: provideUnusedExperimentalFlagCodeActions,
};
