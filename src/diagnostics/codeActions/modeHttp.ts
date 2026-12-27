/** Quick fix that sets mode http when an HTTP-only directive is used in TCP mode. */

import * as vscode from "vscode";

import { haproxyDiagnosticCode, leadingIndent, makeQuickFix } from "./helpers";
import type { CodeActionProvideContext } from "./types";
import { wrongContextFacts } from "../diagnosticFacts";
import { parseDocument, tokenizeLine } from "../../parser";
import { sectionHeaderSet } from "../../schema/layout";
import { HaproxySchema } from "../../schema/types";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../../parser/conditionalDirectives";

function allowsHttp(diagnostic: vscode.Diagnostic): boolean {
  const facts = wrongContextFacts(diagnostic);
  if (facts) {
    return (
      facts.mode === "tcp" &&
      facts.allowed.length === 1 &&
      facts.allowed[0].toLowerCase() === "http"
    );
  }
  const match = /allowed in: ([^)]+)\)/.exec(diagnostic.message);
  if (!match?.[1]) {
    return false;
  }
  return match[1].trim().toLowerCase() === "http" && /mode 'tcp'/i.test(diagnostic.message);
}

function sectionHeaderLine(
  document: vscode.TextDocument,
  lineNo: number,
  schema: HaproxySchema,
): number | null {
  const parsed = parseDocument(document, { sectionHeaders: sectionHeaderSet(schema) });
  const branches = conditionalBranchInfoForDocument(parsed);
  for (let line = Math.min(lineNo, parsed.length - 1); line >= 0; line -= 1) {
    if (
      parsed[line]?.isSectionHeader &&
      !isInactiveConditionalBranch(branches[line]?.branchState ?? "active")
    ) {
      return line;
    }
  }
  return null;
}

function sectionModeLine(
  document: vscode.TextDocument,
  headerLine: number,
  schema: HaproxySchema,
): number | null {
  const parsed = parseDocument(document, { sectionHeaders: sectionHeaderSet(schema) });
  const branches = conditionalBranchInfoForDocument(parsed);
  for (let line = headerLine + 1; line < parsed.length; line += 1) {
    if (isInactiveConditionalBranch(branches[line]?.branchState ?? "active")) {
      continue;
    }
    if (parsed[line]?.isSectionHeader) {
      return null;
    }
    const tokens = tokenizeLine(document.lineAt(line).text);
    if (tokens[0]?.text.toLowerCase() === "mode") {
      return line;
    }
  }
  return null;
}

export function provideModeHttpCodeActions(ctx: CodeActionProvideContext): vscode.CodeAction[] {
  const schema = ctx.schema;
  if (!schema) {
    return [];
  }

  const actions: vscode.CodeAction[] = [];
  const seen = new Set<number>();
  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== "wrong-context" || !allowsHttp(diagnostic)) {
      continue;
    }
    const headerLine = sectionHeaderLine(ctx.document, diagnostic.range.start.line, schema);
    if (headerLine === null || seen.has(headerLine)) {
      continue;
    }
    seen.add(headerLine);

    const modeLine = sectionModeLine(ctx.document, headerLine, schema);
    const edit = new vscode.WorkspaceEdit();
    if (modeLine !== null) {
      const tokens = tokenizeLine(ctx.document.lineAt(modeLine).text);
      if (tokens[1]?.text.toLowerCase() === "http") {
        continue;
      }
      if (!tokens[1]) {
        edit.insert(
          ctx.document.uri,
          new vscode.Position(modeLine, tokens[0].end),
          " http",
        );
        actions.push(makeQuickFix("Change mode to http", diagnostic, edit));
        continue;
      }
      edit.replace(
        ctx.document.uri,
        new vscode.Range(modeLine, tokens[1].start, modeLine, tokens[1].end),
        "http",
      );
      actions.push(makeQuickFix("Change mode to http", diagnostic, edit));
      continue;
    }

    const indent = leadingIndent(ctx.document.lineAt(diagnostic.range.start.line).text) || "    ";
    const headerText = ctx.document.lineAt(headerLine).text;
    edit.insert(
      ctx.document.uri,
      new vscode.Position(headerLine, headerText.length),
      `\n${indent}mode http`,
    );
    actions.push(makeQuickFix("Insert 'mode http'", diagnostic, edit));
  }
  return actions;
}
