/** Warns that `bind-process` is deprecated on HAProxy 2.5 and 2.6. */

import * as vscode from "vscode";

import { makeLineDiagnostic } from "../diagnosticUtils";
import { versionInRange } from "../haproxyVersion";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import type { LineVersionedRule } from "./types";

export const DEPRECATED_BIND_PROCESS_CODE = "deprecated-keyword";

export function bindProcessDeprecatedDiagnostics(
  line: ParsedLine,
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  if (line.tokens.length === 0) {
    return [];
  }
  if (
    line.tokens[0].text.toLowerCase() !== "bind-process" ||
    !versionInRange(schema.version, bindProcessDeprecatedRule.appliesTo)
  ) {
    return [];
  }
  const diagnostic = makeLineDiagnostic(
    line,
    0,
    "'bind-process' has no effect, is deprecated, and will be removed in version 2.7.",
    DEPRECATED_BIND_PROCESS_CODE,
    vscode.DiagnosticSeverity.Warning,
  );
  diagnostic.tags = [vscode.DiagnosticTag.Deprecated];
  return [diagnostic];
}

export const bindProcessDeprecatedRule: LineVersionedRule = {
  id: "bind-process-deprecated",
  codes: [DEPRECATED_BIND_PROCESS_CODE],
  appliesTo: { from: "2.5", until: "2.6" },
  scopes: ["line-early"],
  run: (ctx, line) => bindProcessDeprecatedDiagnostics(line, ctx.schema),
};
