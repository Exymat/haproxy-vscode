/** Validate literal values only where the schema describes a precise type. */
import { actionGrammar } from "../language/actionGrammar";
import * as vscode from "vscode";
import { actionUse } from "../language/actionArguments";
import { resolveSchemaKeyword } from "../language/keywordVariant";
import type { ParsedLine } from "../parser";
import { unquoteConfigToken } from "../parser/tokenUtils";
import type { ArgumentSlot, HaproxySchema } from "../schema/types";
import type { LineDiagnosticMemo } from "./diagnosticContext";
import { emptyArgumentSeverity } from "./versioned/emptyArguments";
import { makeError } from "./diagnosticUtils";

function numberProblem(slot: ArgumentSlot, value: string): string | undefined {
  if (!/^[+-]?\d+$/.test(value)) return "an integer";
  if (slot.minimum !== undefined && Number(value) < slot.minimum)
    return "a value of at least " + slot.minimum;
  if (slot.maximum !== undefined && Number(value) > slot.maximum)
    return "a value of at most " + slot.maximum;
}

function valueProblem(slot: ArgumentSlot, value: string): string | undefined {
  // Environment substitutions and format expressions may resolve to valid values.
  if (!value || value.includes("$") || value.includes("%[")) return;
  switch (slot.value_kind) {
    case "duration":
      if (!/^\d+(?:us|ms|s|m|h|d)?$/.test(value)) return "a duration such as 500ms or 5s";
      break;
    case "size":
      if (!/^\d+[kKmMgG]?$/.test(value))
        return "a size in bytes, optionally suffixed with K, M or G";
      break;
    case "percentage":
    case "integer":
      return numberProblem(slot, value);
    case "port":
      if (!/^\d+$/.test(value) || Number(value) > 65535) return "a port between 0 and 65535";
      break;
    case "enum":
      if (slot.enum?.length && !slot.enum.includes(value)) return "one of " + slot.enum.join(", ");
  }
}

export function literalDiagnostics(
  line: ParsedLine,
  token: number,
  name: string,
  slot: ArgumentSlot,
): vscode.Diagnostic[] {
  const value = unquoteConfigToken(line.tokens[token].text);
  const problem = valueProblem(slot, value);
  if (!problem) return [];
  return [
    makeError(
      line,
      token,
      "'" + name + "' expects " + problem + " (got '" + value + "').",
      slot.value_kind === "enum" ? "unknown-value" : "invalid-value",
    ),
  ];
}

function actionDiagnostics(line: ParsedLine, schema: HaproxySchema): vscode.Diagnostic[] {
  const use = actionUse(line, schema);
  if (use?.model.parenthesized && !/^[^(]+\([^,)\s][^)]*\)$/.test(line.tokens[use.index].text)) {
    return [
      makeError(
        line,
        use.index,
        "Expected " + use.name + "(" + use.model.parenthesized.label + ").",
        "missing-argument",
      ),
    ];
  }
  const parsed = actionGrammar(line, schema);
  if (parsed)
    return parsed.errors
      .filter(
        (error) =>
          unquoteConfigToken(line.tokens[error.token].text) !== "" ||
          emptyArgumentSeverity(schema.version) !== vscode.DiagnosticSeverity.Error,
      )
      .map((error) => makeError(line, error.token, error.message, error.code));
  if (!use) return [];
  const { model, name, index } = use;
  const issues = use.values.flatMap(({ token, slot }) =>
    literalDiagnostics(line, token, name, model.slots[slot]),
  );
  if (use.missing) {
    issues.push(
      makeError(
        line,
        Math.max(index, (use.condition ?? line.tokens.length) - 1),
        "'" + name + "' requires " + model.slots[use.next[0]].label + ".",
        "missing-argument",
      ),
    );
  } else if (use.extra !== undefined) {
    issues.push(
      makeError(
        line,
        use.extra,
        "Unexpected argument for '" + name + "'. Expected " + model.signature + ".",
        "extra-argument",
      ),
    );
  }
  return issues;
}

export function typedArgumentDiagnostics(
  line: ParsedLine,
  schema: HaproxySchema,
  memo: LineDiagnosticMemo,
): vscode.Diagnostic[] {
  if (memo.statementRule?.action_token_index != null && line.tokens[1]?.text !== "inspect-delay")
    return actionDiagnostics(line, schema);
  const { keyword, end, matched } = memo.directiveMatch;
  if (!matched || !line.tokens[end + 1]) return [];
  const model = resolveSchemaKeyword(schema.keywords[keyword], line.section)?.argument_model;
  if (model?.slots.length !== 1 || model.slots[0].value_kind === "enum" || model.slots[0].variadic)
    return [];
  return literalDiagnostics(line, end + 1, keyword, model.slots[0]);
}
