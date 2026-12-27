/** Shared helpers for HAProxy quick-fix providers. */

import * as vscode from "vscode";

import { DIAG_SOURCE } from "../diagnosticUtils";
import { diagnosticCodeText } from "../diagnosticSuppressions";

export function haproxyDiagnosticCode(diagnostic: vscode.Diagnostic): string | null {
  if (diagnostic.source && diagnostic.source !== DIAG_SOURCE) {
    return null;
  }
  return diagnosticCodeText(diagnostic.code)?.toLowerCase() ?? null;
}

export function diagnosticRangeText(
  document: vscode.TextDocument,
  diagnostic: vscode.Diagnostic,
): string {
  return document.getText(diagnostic.range);
}

export function makeQuickFix(
  title: string,
  diagnostic: vscode.Diagnostic,
  edit: vscode.WorkspaceEdit,
  preferred = false,
): vscode.CodeAction {
  const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
  action.diagnostics = [diagnostic];
  action.edit = edit;
  action.isPreferred = preferred;
  return action;
}

export function replaceRangeEdit(
  document: vscode.TextDocument,
  range: vscode.Range,
  newText: string,
): vscode.WorkspaceEdit {
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, range, newText);
  return edit;
}

export function clampedLineAt(document: vscode.TextDocument, line: number): vscode.TextLine {
  const last = Math.max(0, document.lineCount - 1);
  return document.lineAt(Math.min(Math.max(line, 0), last));
}

export function deleteLineRange(document: vscode.TextDocument, line: number): vscode.Range {
  if (line < document.lineCount - 1) {
    return new vscode.Range(line, 0, line + 1, 0);
  }
  if (line > 0) {
    const previous = document.lineAt(line - 1);
    return new vscode.Range(
      line - 1,
      previous.text.length,
      line,
      document.lineAt(line).text.length,
    );
  }
  return new vscode.Range(0, 0, 0, document.lineAt(0).text.length);
}

export function leadingIndent(text: string): string {
  const match = /^[ \t]*/.exec(text);
  return match?.[0] ?? "";
}
