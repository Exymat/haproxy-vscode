/** Quick fixes that stub a missing ACL or delete an unused ACL line. */

import * as vscode from "vscode";

import {
  deleteLineRange,
  haproxyDiagnosticCode,
  leadingIndent,
  makeQuickFix,
  replaceRangeEdit,
} from "./helpers";
import type { CodeActionProvideContext } from "./types";
import { missingReferenceFacts } from "../diagnosticFacts";
import { parseDocument } from "../../parser";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../../parser/conditionalDirectives";
import { sectionHeaderSet } from "../../schema/layout";

const MISSING_ACL = /^Acl '([^']+)' is referenced but not defined /;

function aclNameFromMissing(diagnostic: vscode.Diagnostic): string | null {
  const facts = missingReferenceFacts(diagnostic);
  if (facts?.symbolKind === "acl") {
    return facts.name;
  }
  return MISSING_ACL.exec(diagnostic.message)?.[1] ?? null;
}

function sectionEndLine(
  document: vscode.TextDocument,
  lineNo: number,
  schemaHeaders: Set<string>,
): number {
  const parsed = parseDocument(document, { sectionHeaders: schemaHeaders });
  const branches = conditionalBranchInfoForDocument(parsed);
  for (let line = lineNo + 1; line < parsed.length; line += 1) {
    if (
      parsed[line]?.isSectionHeader &&
      !isInactiveConditionalBranch(branches[line]?.branchState ?? "active")
    ) {
      return line - 1;
    }
  }
  return Math.max(0, document.lineCount - 1);
}

export function provideMissingAclStubCodeActions(
  ctx: CodeActionProvideContext,
): vscode.CodeAction[] {
  const schema = ctx.schema;
  if (!schema) {
    return [];
  }
  const headers = sectionHeaderSet(schema);
  const actions: vscode.CodeAction[] = [];
  const seen = new Set<string>();

  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== "missing-reference") {
      continue;
    }
    const name = aclNameFromMissing(diagnostic);
    const lineNo = diagnostic.range.start.line;
    const parsedForSection = parseDocument(ctx.document, { sectionHeaders: headers });
    const sectionLine = parsedForSection[lineNo]?.section ?? "";
    const dedupeKey = `${sectionLine}:${name?.toLowerCase() ?? ""}`;
    if (!name || seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    const endLine = sectionEndLine(ctx.document, lineNo, headers);
    const indent = leadingIndent(ctx.document.lineAt(lineNo).text) || "    ";
    const endText = ctx.document.lineAt(endLine).text;
    const edit = new vscode.WorkspaceEdit();
    edit.insert(
      ctx.document.uri,
      new vscode.Position(endLine, endText.length),
      `\n${indent}acl ${name} always_true`,
    );
    actions.push(makeQuickFix(`Create ACL '${name}' stub`, diagnostic, edit));
  }
  return actions;
}

export function provideUnusedAclCodeActions(ctx: CodeActionProvideContext): vscode.CodeAction[] {
  const actions: vscode.CodeAction[] = [];
  const seen = new Set<number>();
  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== "unused-acl") {
      continue;
    }
    const lineNo = diagnostic.range.start.line;
    if (seen.has(lineNo)) {
      continue;
    }
    seen.add(lineNo);
    actions.push(
      makeQuickFix(
        "Delete unused ACL",
        diagnostic,
        replaceRangeEdit(ctx.document, deleteLineRange(ctx.document, lineNo), ""),
      ),
    );
  }
  return actions;
}
