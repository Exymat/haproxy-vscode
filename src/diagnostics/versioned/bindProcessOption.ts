/** Rejects `bind … process` from HAProxy 2.8 onward. */

import * as vscode from "vscode";

import { makeLineDiagnostic } from "../diagnosticUtils";
import { versionInRange } from "../haproxyVersion";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import type { LineVersionedRule } from "./types";
import { REMOVED_KEYWORD_CODE } from "./leftoverRemovedKeywords";

function bindProcessOptionIndex(line: ParsedLine): number {
  if (line.tokens[0]?.text.toLowerCase() !== "bind") {
    return -1;
  }
  for (let i = 2; i < line.tokens.length; i += 1) {
    if (line.tokens[i].text.toLowerCase() === "process") {
      return i;
    }
  }
  return -1;
}

export function bindProcessOptionDiagnostics(
  line: ParsedLine,
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  if (
    line.tokens.length === 0 ||
    !versionInRange(schema.version, bindProcessOptionRule.appliesTo)
  ) {
    return [];
  }
  const processIndex = bindProcessOptionIndex(line);
  if (processIndex < 0) {
    return [];
  }
  return [
    makeLineDiagnostic(
      line,
      processIndex,
      `'process ${line.tokens[processIndex + 1]?.text ?? ""}' on 'bind' lines is not supported anymore, please use 'thread' instead.`,
      REMOVED_KEYWORD_CODE,
      vscode.DiagnosticSeverity.Error,
    ),
  ];
}

export const bindProcessOptionRule: LineVersionedRule = {
  id: "bind-process-option",
  codes: [REMOVED_KEYWORD_CODE],
  appliesTo: { from: "2.8" },
  scopes: ["line-early"],
  run: (ctx, line) => bindProcessOptionDiagnostics(line, ctx.schema),
};
