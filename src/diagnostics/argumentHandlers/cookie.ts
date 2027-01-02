/** Special-case argument validation for the cookie directive. */

import * as vscode from "vscode";

import { argumentTokenIndices } from "../../language/directiveUtils";
import { cookieModifiers } from "../../language/optionConstraints";
import { optionConstraintDiagnostics } from "../optionConstraints";
import { makeLineDiagnostic } from "../diagnosticUtils";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import { validationRecord } from "../../schema/validation";
import { isLikelyValue } from "../../parser/tokenUtils";

export function cookieArgumentDiagnostics(
  line: ParsedLine,
  match: { end: number },
  conditionals: Set<string>,
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  const diagnostics: vscode.Diagnostic[] = [];
  const policy = schema.validation_rules.option_constraints?.cookie;
  // Cookie names and modifier values can be literal "if" or "unless".
  const argIndices = policy ? [] : argumentTokenIndices(line, match.end);
  if (policy ? line.tokens.length <= match.end + 1 : !argIndices.length) {
    diagnostics.push(
      makeLineDiagnostic(
        line,
        match.end,
        "'cookie' expects a cookie name",
        "missing-argument",
        vscode.DiagnosticSeverity.Error,
      ),
    );
    return diagnostics;
  }

  const specialRules = validationRecord(schema, "special_argument_rules");
  const cookieRule =
    specialRules.cookie && typeof specialRules.cookie === "object"
      ? (specialRules.cookie as Record<string, unknown>)
      : undefined;
  if (!cookieRule || !Array.isArray(cookieRule.modes)) {
    throw new Error(
      "HAProxy schema is missing required generated metadata: validation_rules.special_argument_rules.cookie.modes",
    );
  }
  const modes = new Set(
    cookieRule.modes.filter((mode): mode is string => typeof mode === "string"),
  );

  const uses = policy
    ? cookieModifiers(line.tokens, policy)
    : argIndices
        .slice(1)
        .map((index) => ({ index, name: line.tokens[index].text.toLowerCase(), value: undefined }));
  for (const { index: tokenIdx, name: value, value: argument } of uses) {
    if (policy?.value_options?.includes(value) && argument === undefined) {
      diagnostics.push(
        makeLineDiagnostic(
          line,
          tokenIdx,
          "Cookie modifier '" + value + "' expects a value",
          "missing-argument",
          vscode.DiagnosticSeverity.Error,
        ),
      );
    }
    if (!modes.has(value) && !isLikelyValue(value, conditionals)) {
      diagnostics.push(
        makeLineDiagnostic(
          line,
          tokenIdx,
          `Unknown cookie modifier '${line.tokens[tokenIdx].text}'`,
          "unknown-value",
        ),
      );
    }
  }
  if (policy) diagnostics.push(...optionConstraintDiagnostics(line, policy, uses));
  return diagnostics;
}
