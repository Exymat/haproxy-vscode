/** Warns or rejects `enabled` on dynamic servers depending on HAProxy version. */

import * as vscode from "vscode";

import { makeLineDiagnostic } from "../diagnosticUtils";
import { parseHaproxyVersion } from "../haproxyVersion";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import type { LineVersionedRule } from "./types";

export const DYNAMIC_SERVER_ENABLED_CODE = "dynamic-server-enabled";

function enabledTokenIndex(line: ParsedLine): number {
  const keyword = line.tokens[0]?.text.toLowerCase();
  const start = keyword === "server-template" ? 4 : 3;
  for (let i = start; i < line.tokens.length; i += 1) {
    if (line.tokens[i].text.toLowerCase() === "enabled") {
      return i;
    }
  }
  return -1;
}

export function dynamicServerEnabledDiagnostics(
  line: ParsedLine,
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  if (line.tokens[0]?.text.toLowerCase() !== "server-template") {
    return [];
  }
  const enabledIndex = enabledTokenIndex(line);
  if (enabledIndex < 0) {
    return [];
  }

  const parsed = parseHaproxyVersion(schema.version);
  if (!parsed) {
    return [];
  }
  if (parsed.major < 2 || (parsed.major === 2 && parsed.minor < 8)) {
    return [];
  }
  if (parsed.major === 2 && parsed.minor === 8) {
    return [
      makeLineDiagnostic(
        line,
        enabledIndex,
        "Keyword 'enabled' is ignored for dynamic servers. It will be rejected from 3.0 onward.",
        DYNAMIC_SERVER_ENABLED_CODE,
        vscode.DiagnosticSeverity.Warning,
      ),
    ];
  }
  return [
    makeLineDiagnostic(
      line,
      enabledIndex,
      "'enabled' option is not accepted for dynamic server",
      DYNAMIC_SERVER_ENABLED_CODE,
      vscode.DiagnosticSeverity.Error,
    ),
  ];
}

export const dynamicServerEnabledRule: LineVersionedRule = {
  id: "dynamic-server-enabled",
  codes: [DYNAMIC_SERVER_ENABLED_CODE],
  appliesTo: { from: "2.8" },
  scopes: ["line"],
  run: (ctx, line) => dynamicServerEnabledDiagnostics(line, ctx.schema),
};
