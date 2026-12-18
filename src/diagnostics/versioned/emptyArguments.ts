/** Reports empty arguments that HAProxy 3.2 warns about and 3.4 rejects. */

import * as vscode from "vscode";

import { makeDiagnostic } from "../diagnosticUtils";
import { parseHaproxyVersion } from "../haproxyVersion";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import type { LineVersionedRule } from "./types";

export const EMPTY_ARGUMENT_CODE = "empty-argument";

function unquotedTokenText(text: string): string {
  if (text.length >= 2) {
    const first = text[0];
    const last = text[text.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return text.slice(1, -1);
    }
  }
  return text;
}

function isEmptyArgumentToken(text: string): boolean {
  return unquotedTokenText(text).length === 0;
}

export function emptyArgumentSeverity(version: string): vscode.DiagnosticSeverity | null {
  const parsed = parseHaproxyVersion(version);
  if (!parsed || parsed.major < 3 || (parsed.major === 3 && parsed.minor < 2)) {
    return null;
  }
  if (parsed.major === 3 && parsed.minor < 3) {
    return vscode.DiagnosticSeverity.Warning;
  }
  return vscode.DiagnosticSeverity.Error;
}

export function emptyArgumentDiagnostics(
  line: ParsedLine,
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  const severity = emptyArgumentSeverity(schema.version);
  if (severity === null || line.tokens.length === 0) {
    return [];
  }

  const diagnostics: vscode.Diagnostic[] = [];
  for (let i = 0; i < line.tokens.length; i += 1) {
    const token = line.tokens[i];
    if (!isEmptyArgumentToken(token.text)) {
      continue;
    }
    const message =
      severity === vscode.DiagnosticSeverity.Error
        ? `Argument number ${i + 1} is empty and marks the end of the argument list. HAProxy 3.3 and later reject this.`
        : `Argument number ${i + 1} is empty and marks the end of the argument list; all subsequent arguments will be ignored.`;
    diagnostics.push(
      makeDiagnostic(
        new vscode.Range(line.line, token.start, line.line, token.end),
        message,
        severity,
        EMPTY_ARGUMENT_CODE,
      ),
    );
    break;
  }
  return diagnostics;
}

export const emptyArgumentsRule: LineVersionedRule = {
  id: "empty-arguments",
  codes: [EMPTY_ARGUMENT_CODE],
  appliesTo: { from: "3.2" },
  scopes: ["line", "section"],
  run: (ctx, line) => emptyArgumentDiagnostics(line, ctx.schema),
};
