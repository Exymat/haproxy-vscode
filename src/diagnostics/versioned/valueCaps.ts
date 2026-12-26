/** Enforces HAProxy 3.4 numeric caps that older schemas do not encode. */

import * as vscode from "vscode";

import { makeLineDiagnostic } from "../diagnosticUtils";
import { versionInRange } from "../haproxyVersion";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import type { LineVersionedRule } from "./types";

export const VALUE_CAP_CODE = "invalid-value";

function integerArgument(line: ParsedLine): { value: number; index: number } | null {
  if (line.tokens.length < 2) {
    return null;
  }
  const raw = line.tokens[1].text;
  if (!/^-?\d+$/.test(raw)) {
    return null;
  }
  return { value: Number(raw), index: 1 };
}

export function valueCapDiagnostics(line: ParsedLine, schema: HaproxySchema): vscode.Diagnostic[] {
  if (!versionInRange(schema.version, valueCapsRule.appliesTo) || line.tokens.length === 0) {
    return [];
  }
  const keyword = line.tokens[0].text.toLowerCase();
  const argument = integerArgument(line);
  if (!argument) {
    return [];
  }

  if (keyword === "tune.stick-counters" && (argument.value < 1 || argument.value > 100)) {
    return [
      makeLineDiagnostic(
        line,
        argument.index,
        `'tune.stick-counters' must be between 1 and 100 (was ${argument.value}).`,
        VALUE_CAP_CODE,
        vscode.DiagnosticSeverity.Error,
      ),
    ];
  }

  if (keyword === "tune.maxpollevents" && argument.value > 1000000) {
    return [
      makeLineDiagnostic(
        line,
        argument.index,
        "'tune.maxpollevents' expects an integer value lower than or equal to 1000000.",
        VALUE_CAP_CODE,
        vscode.DiagnosticSeverity.Error,
      ),
    ];
  }

  return [];
}

export const valueCapsRule: LineVersionedRule = {
  id: "value-caps",
  codes: [VALUE_CAP_CODE],
  appliesTo: { from: "3.4" },
  scopes: ["line"],
  run: (ctx, line) => valueCapDiagnostics(line, ctx.schema),
};
