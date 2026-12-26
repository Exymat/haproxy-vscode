/** Quick fixes that insert expose-experimental-directives or expose-deprecated-directives. */

import * as vscode from "vscode";

import { haproxyDiagnosticCode, makeQuickFix } from "../helpers";
import type { CodeActionProvideContext, CodeActionRule } from "../types";
import { parseDocument } from "../../../parser";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../../../parser/conditionalDirectives";
import { EXPERIMENTAL_CODE } from "../../experimentalDiagnostics";
import { DEPRECATED_PROGRAM_VERSIONS } from "../../versioned/compatibility";
import { PROGRAM_SECTION_CODE } from "../../versioned/programSection";

function globalHeaderLine(document: vscode.TextDocument): number | null {
  const parsed = parseDocument(document, {
    sectionHeaders: new Set(["global", "defaults", "frontend", "backend", "listen"]),
  });
  for (const line of parsed) {
    if (line.isSectionHeader && line.tokens[0]?.text.toLowerCase() === "global") {
      return line.line;
    }
  }
  return null;
}

function documentHasFlag(document: vscode.TextDocument, flag: string): boolean {
  const parsed = parseDocument(document, {
    sectionHeaders: new Set(["global", "defaults", "frontend", "backend", "listen"]),
  });
  const branches = conditionalBranchInfoForDocument(parsed);
  for (const line of parsed) {
    if (isInactiveConditionalBranch(branches[line.line]?.branchState ?? "active")) {
      continue;
    }
    if (line.section === "global" && line.tokens[0]?.text.toLowerCase() === flag) {
      return true;
    }
  }
  return false;
}

function insertFlagEdit(
  document: vscode.TextDocument,
  flag: string,
  beforeLine: number,
): vscode.WorkspaceEdit | null {
  if (documentHasFlag(document, flag)) {
    return null;
  }
  const edit = new vscode.WorkspaceEdit();
  const globalLine = globalHeaderLine(document);
  if (globalLine !== null && globalLine < beforeLine) {
    const text = document.lineAt(globalLine).text;
    edit.insert(document.uri, new vscode.Position(globalLine, text.length), `\n    ${flag}`);
    return edit;
  }
  edit.insert(document.uri, new vscode.Position(0, 0), `global\n    ${flag}\n\n`);
  return edit;
}

function provideFlag(
  ctx: CodeActionProvideContext,
  code: string,
  flag: string,
  title: string,
): vscode.CodeAction[] {
  const actions: vscode.CodeAction[] = [];
  const seen = new Set<string>();
  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== code) {
      continue;
    }
    if (seen.has(flag)) {
      continue;
    }
    const edit = insertFlagEdit(ctx.document, flag, diagnostic.range.start.line);
    if (!edit) {
      continue;
    }
    seen.add(flag);
    actions.push(makeQuickFix(title, diagnostic, edit, true));
  }
  return actions;
}

export function provideExperimentalFlagCodeActions(
  ctx: CodeActionProvideContext,
): vscode.CodeAction[] {
  return provideFlag(
    ctx,
    EXPERIMENTAL_CODE,
    "expose-experimental-directives",
    "Insert 'expose-experimental-directives' in global",
  );
}

export function provideDeprecatedFlagCodeActions(
  ctx: CodeActionProvideContext,
): vscode.CodeAction[] {
  return provideFlag(
    ctx,
    PROGRAM_SECTION_CODE,
    "expose-deprecated-directives",
    "Insert 'expose-deprecated-directives' in global",
  );
}

export const experimentalFlagCodeActionRule: CodeActionRule = {
  id: "expose-experimental-directives",
  codes: [EXPERIMENTAL_CODE],
  appliesTo: {},
  needsSchema: false,
  provide: provideExperimentalFlagCodeActions,
};

export const deprecatedFlagCodeActionRule: CodeActionRule = {
  id: "expose-deprecated-directives",
  codes: [PROGRAM_SECTION_CODE],
  appliesTo: DEPRECATED_PROGRAM_VERSIONS,
  needsSchema: false,
  provide: provideDeprecatedFlagCodeActions,
};
