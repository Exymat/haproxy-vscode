/** Local checks only. Scrolling must not build document or workspace state. */
import type * as vscode from "vscode";
import { LOCAL_LINE_LIMIT } from "../parser/localContext";
import { delimiterDiagnostics, validateLineDelimiters } from "./delimiterDiagnostics";
import { ignoredDiagnosticCodesForLine } from "./diagnosticSuppressions";

const MAX_VISIBLE_LINES = 200;
const MAX_VISIBLE_CHARS = 65536;
const MAX_DIAGNOSTICS = 100;

export function visibleDiagnostics(
  document: vscode.TextDocument,
  editors: readonly Pick<vscode.TextEditor, "document" | "visibleRanges">[],
): vscode.Diagnostic[] {
  const checked = new Set<number>();
  const diagnostics: vscode.Diagnostic[] = [];
  let remaining = MAX_VISIBLE_CHARS;
  for (const editor of editors) {
    if (editor.document !== document) continue;
    for (const { start, end } of editor.visibleRanges) {
      for (let line = start.line; line <= end.line && line < document.lineCount; line++) {
        if (checked.size >= MAX_VISIBLE_LINES || remaining <= 0) return diagnostics;
        if (checked.has(line)) continue;
        checked.add(line);
        const text = document.lineAt(line).text;
        if (text.length > LOCAL_LINE_LIMIT || text.length > remaining) continue;
        remaining -= text.length;
        if (/^\s*(?:#|\.|$)/.test(text)) continue;
        const issues = validateLineDelimiters(text);
        if (!issues.length) continue;
        const ignored = ignoredDiagnosticCodesForLine(text);
        const shown = issues
          .filter((issue) => !ignored.has(issue.code))
          .slice(0, MAX_DIAGNOSTICS - diagnostics.length);
        diagnostics.push(...delimiterDiagnostics({ line }, shown));
        if (diagnostics.length >= MAX_DIAGNOSTICS) return diagnostics;
      }
    }
  }
  return diagnostics;
}
