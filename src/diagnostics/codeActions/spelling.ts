/** Did-you-mean quick fixes for unknown HAProxy names. */

import * as vscode from "vscode";

import { closestNames } from "./editDistance";
import {
  diagnosticRangeText,
  haproxyDiagnosticCode,
  makeQuickFix,
  replaceRangeEdit,
} from "./helpers";
import type { CodeActionProvideContext } from "./types";
import { parseDocument } from "../../parser";
import { keywordGroupSet, prefixSubcommandSet, sectionKeywordSet } from "../../schema/keywords";
import { sectionHeaderSet } from "../../schema/layout";
import { findStatementRule, ruleActionGroup } from "../../schema/statementLayout";
import { sampleExpressionNameSets } from "../../schema/tokens";
import { HaproxySchema } from "../../schema/types";

const SPELLING_CODES = new Set([
  "unknown-keyword",
  "unknown-action",
  "sample-unknown-fetch",
  "sample-unknown-converter",
  "unknown-service",
]);

function unknownKeywordCandidates(
  document: vscode.TextDocument,
  diagnostic: vscode.Diagnostic,
  schema: HaproxySchema,
): string[] {
  const parsed = parseDocument(document, { sectionHeaders: sectionHeaderSet(schema) });
  const line = parsed[diagnostic.range.start.line];
  const section = line?.section ?? null;
  const message = diagnostic.message;
  const subcommand = /^Unknown (\S+) subcommand /.exec(message);
  if (subcommand?.[1]) {
    return [...prefixSubcommandSet(schema, subcommand[1])];
  }
  const sectionKeywords = [...sectionKeywordSet(schema, section)];
  const names = sectionKeywords.length > 0 ? sectionKeywords : Object.keys(schema.keywords);
  const expanded = new Set(names);
  for (const name of names) {
    const first = name.split(/\s+/)[0];
    if (first) {
      expanded.add(first);
    }
  }
  return [...expanded];
}

function unknownActionCandidates(
  document: vscode.TextDocument,
  diagnostic: vscode.Diagnostic,
  schema: HaproxySchema,
): string[] {
  const parsed = parseDocument(document, { sectionHeaders: sectionHeaderSet(schema) });
  const line = parsed[diagnostic.range.start.line];
  if (!line) {
    return [];
  }
  const group = ruleActionGroup(findStatementRule(schema, line));
  return group ? [...keywordGroupSet(schema, group)] : [];
}

function candidatesFor(
  document: vscode.TextDocument,
  diagnostic: vscode.Diagnostic,
  schema: HaproxySchema,
  code: string,
): string[] {
  if (code === "unknown-keyword") {
    return unknownKeywordCandidates(document, diagnostic, schema);
  }
  if (code === "unknown-action") {
    return unknownActionCandidates(document, diagnostic, schema);
  }
  if (code === "sample-unknown-fetch") {
    return [...sampleExpressionNameSets(schema).fetchNames];
  }
  if (code === "sample-unknown-converter") {
    return [...sampleExpressionNameSets(schema).convNames];
  }
  return [...keywordGroupSet(schema, "services")];
}

export function provideSpellingCodeActions(ctx: CodeActionProvideContext): vscode.CodeAction[] {
  const schema = ctx.schema;
  if (!schema) {
    return [];
  }

  const actions: vscode.CodeAction[] = [];
  const seen = new Set<string>();
  for (const diagnostic of ctx.context.diagnostics) {
    const code = haproxyDiagnosticCode(diagnostic);
    if (!code || !SPELLING_CODES.has(code)) {
      continue;
    }
    const typed = diagnosticRangeText(ctx.document, diagnostic);
    if (!typed) {
      continue;
    }
    const key = `${diagnostic.range.start.line}:${diagnostic.range.start.character}:${code}:${typed}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    const suggestions = closestNames(typed, candidatesFor(ctx.document, diagnostic, schema, code));
    suggestions.forEach((suggestion, index) => {
      actions.push(
        makeQuickFix(
          `Replace '${typed}' with '${suggestion}'`,
          diagnostic,
          replaceRangeEdit(ctx.document, diagnostic.range, suggestion),
          index === 0,
        ),
      );
    });
  }
  return actions;
}
