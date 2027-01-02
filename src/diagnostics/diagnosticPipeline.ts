/** Runs the ordered per-line diagnostic phases for a config line. */

import * as vscode from "vscode";
import { effectiveGrammarCaptures, type ArgumentGrammarParse } from "../language/argumentGrammar";
import { makeError } from "./diagnosticUtils";
import { normalizedOptionToken } from "../parser/tokenUtils";

import { removedDirective } from "./lifecycle";
import { typedArgumentDiagnostics } from "./typedArguments";
import { argumentModelDiagnostics } from "./argumentDiagnostics";
import { delimiterDiagnostics, validateLineDelimiters } from "./delimiterDiagnostics";
import { DiagnosticContext } from "./diagnosticContext";
import { deprecatedDiagnostics } from "./deprecatedDiagnostics";
import { expressionDiagnostics } from "./expressionDiagnostics";
import { logFormatDiagnostics } from "./logFormatDiagnostics";
import { namedDefaultsDiagnostics } from "./namedDefaultsDiagnostics";
import { REMOVED_KEYWORD_CODE } from "./versioned/leftoverRemovedKeywords";
import { runLineVersionedRules } from "./versionedRules";
import {
  contextDiagnostics,
  topLevelDiagnostics,
  unknownNestedDiagnostics,
} from "./nestedKeywordDiagnostics";
import { aclNameDiagnostics, sectionHeaderDiagnostics } from "./sectionDiagnostics";
import { statementDiagnostics } from "./statementDiagnostics";
import { ParsedLine } from "../parser";
import { isInactiveConditionalBranch as isInactiveConditionalBranchImpl } from "../parser/conditionalDirectives";
import { macroTokenSet } from "../schema/tokens";

const isInactiveConditionalBranch = isInactiveConditionalBranchImpl;

type LineDiagnosticPhase = (
  ctx: DiagnosticContext,
  line: ParsedLine,
  memo: ReturnType<DiagnosticContext["getLineMemo"]>,
) => vscode.Diagnostic[];

function appendDiagnostics(target: vscode.Diagnostic[], produced: vscode.Diagnostic[]): void {
  if (produced.length > 0) {
    target.push(...produced);
  }
}

const CORE_PHASES: LineDiagnosticPhase[] = [
  (ctx, line, memo) => {
    const topDiags = topLevelDiagnostics(ctx, line);
    const removed = runLineVersionedRules("line-early", ctx, line, memo);
    if (topDiags.length > 0) {
      if (
        removed.length > 0 &&
        topDiags.every(
          (diagnostic) =>
            diagnostic.code === "unknown-keyword" || diagnostic.code === "wrong-section",
        ) &&
        removed.some((diagnostic) => diagnostic.code === REMOVED_KEYWORD_CODE)
      ) {
        return removed;
      }
      return removed.length > 0 ? [...topDiags, ...removed] : topDiags;
    }
    const diagnostics: vscode.Diagnostic[] = [];
    appendDiagnostics(
      diagnostics,
      statementDiagnostics(
        line,
        ctx.schema,
        memo.statementRule,
        memo.analyzed.statement.lineOptionStart,
      ),
    );
    appendDiagnostics(diagnostics, contextDiagnostics(ctx, line));
    appendDiagnostics(diagnostics, unknownNestedDiagnostics(ctx, line));
    appendDiagnostics(diagnostics, typedArgumentDiagnostics(line, ctx.schema, memo));
    appendDiagnostics(diagnostics, argumentModelDiagnostics(line, ctx.schema, memo, ctx.noPrefix));
    appendDiagnostics(diagnostics, removed);
    return diagnostics;
  },
];

/** Preserve physical offsets and config-level quoting. A bracket in a
 * literal value must not pair with a delimiter in another operand. */
function delimiterText(text: string, line: ParsedLine, parse?: ArgumentGrammarParse): string {
  if (!parse || !/[()[\]{}]/.test(text)) return text;
  const expressions = new Set(
    effectiveGrammarCaptures(parse)
      .filter((c) => c.valueKind === "sample-expression" || c.valueKind === "log-format")
      .map((c) => c.token),
  );
  const parts: string[] = [];
  let start = 0;
  for (const capture of parse.captures) {
    if (expressions.has(capture.token)) continue;
    const token = line.tokens[capture.token];
    parts.push(
      text.slice(start, token.start),
      text.slice(token.start, token.end).replace(/[()[\]{}]/g, "x"),
    );
    start = token.end;
  }
  return parts.join("") + text.slice(start);
}

const TRAILING_PHASES: LineDiagnosticPhase[] = [
  (_ctx, line) => aclNameDiagnostics(line),
  (ctx, line, memo) => {
    const lineText = ctx.lineText(line);
    const delimiterIssues = validateLineDelimiters(
      delimiterText(lineText, line, memo.argumentGrammar),
    );
    const diagnostics: vscode.Diagnostic[] = [];
    appendDiagnostics(diagnostics, delimiterDiagnostics(line, delimiterIssues));
    appendDiagnostics(
      diagnostics,
      expressionDiagnostics(line, lineText, ctx.schema, delimiterIssues, {
        softUnknownSamples: ctx.hasLuaLoad,
        grammar: memo.argumentGrammar,
      }),
    );
    appendDiagnostics(
      diagnostics,
      logFormatDiagnostics(
        line,
        lineText,
        ctx.schema,
        ctx.getLogFormatMemo(line),
        memo.argumentGrammar,
      ),
    );
    return diagnostics;
  },
  (ctx, line, memo) =>
    ctx.deprecatedIndex
      ? deprecatedDiagnostics(ctx, line, memo, ctx.deprecatedIndex, ctx.suppressDeprecated)
      : [],
  (ctx, line) => namedDefaultsDiagnostics(line, ctx.schema),
  (ctx, line, memo) => runLineVersionedRules("line", ctx, line, memo),
];

function invalidCheckModifier(ctx: DiagnosticContext, line: ParsedLine) {
  const [modifier, keyword, option] = line.tokens;
  const policy = ctx.schema.validation_rules.check_dependencies;
  if (
    !policy ||
    !option ||
    keyword.text !== "option" ||
    !(policy.forbidden_modifiers ?? ["no"]).includes(modifier.text) ||
    !policy.selectors.includes(normalizedOptionToken(option.text)) ||
    ctx.branchStateForLine(line) !== "active"
  )
    return;
  return makeError(
    line,
    0,
    "HAProxy does not support '" + modifier.text + " option " + option.text + "'.",
    "invalid-modifier",
  );
}

export function runLineDiagnosticPipeline(
  ctx: DiagnosticContext,
  line: ParsedLine,
): vscode.Diagnostic[] {
  if (line.tokens.length === 0) {
    return [];
  }
  if (macroTokenSet(ctx.schema).has(line.tokens[0].text.toLowerCase())) {
    return [];
  }
  if (isInactiveConditionalBranch(ctx.branchStateForLine(line))) {
    return [];
  }

  const effectiveLine = ctx.effectiveLine(line);
  if (effectiveLine.isSectionHeader) {
    return [
      ...sectionHeaderDiagnostics(effectiveLine, ctx),
      ...runLineVersionedRules("section", ctx, effectiveLine, undefined),
    ];
  }

  const modifier = invalidCheckModifier(ctx, effectiveLine);
  if (modifier) return [modifier];
  const removed = removedDirective(effectiveLine, ctx.schema);
  if (removed) return [removed];
  const memo = ctx.getLineMemo(effectiveLine);
  const diagnostics: vscode.Diagnostic[] = [];
  for (const phase of CORE_PHASES) {
    appendDiagnostics(diagnostics, phase(ctx, effectiveLine, memo));
  }
  for (const phase of TRAILING_PHASES) {
    appendDiagnostics(diagnostics, phase(ctx, effectiveLine, memo));
  }
  return diagnostics;
}
