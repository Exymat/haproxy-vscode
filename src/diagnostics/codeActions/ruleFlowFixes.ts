/** Quick fixes that reorder or delete unreachable and misplaced HAProxy rules. */

import * as vscode from "vscode";

import { MISPLACED_RULE_CODE, relatedRuleLine, UNREACHABLE_RULE_CODE } from "../ruleFlow";
import { parseDocument } from "../../parser";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../../parser/conditionalDirectives";
import { sectionHeaderSet } from "../../schema/layout";
import type { CodeActionProvideContext } from "./types";
import { deleteLineRange, haproxyDiagnosticCode, makeQuickFix, replaceRangeEdit } from "./helpers";

function keywordOf(document: vscode.TextDocument, line: number): string {
  const text = document.lineAt(line).text.trim();
  const first = (text.split(/\s+/)[0] ?? "").toLowerCase();
  if (
    first === "tcp-request" ||
    first === "tcp-response" ||
    first === "stats" ||
    first === "monitor"
  ) {
    return text.split(/\s+/).slice(0, 2).join(" ").toLowerCase();
  }
  return first;
}

function requestStageOf(keyword: string): number | null {
  switch (keyword) {
    case "quic-initial":
      return 1;
    case "tcp-request connection":
      return 2;
    case "tcp-request session":
      return 3;
    case "tcp-request content":
      return 4;
    case "monitor fail":
      return 5;
    case "http-request":
    case "stats http-request":
      return 6;
    case "redirect":
      return 7;
    case "use_backend":
    case "default_backend":
      return 8;
    case "use-server":
    case "force-persist":
    case "ignore-persist":
      return 9;
    default:
      return null;
  }
}

function firstLaterRunningLine(
  document: vscode.TextDocument,
  lineNo: number,
  headers: Set<string>,
): number | null {
  const stage = requestStageOf(keywordOf(document, lineNo));
  if (stage === null) {
    return null;
  }
  const bounds = sectionBounds(document, lineNo, headers);
  const parsed = parseDocument(document, { sectionHeaders: headers });
  const branches = conditionalBranchInfoForDocument(parsed);
  for (let line = bounds.start + 1; line < lineNo; line += 1) {
    const branchState = branches[line]?.branchState;
    if (branchState && isInactiveConditionalBranch(branchState)) {
      continue;
    }
    if ((branches[line]?.branchKey ?? bounds.branchKey) !== bounds.branchKey) {
      continue;
    }
    const other = requestStageOf(keywordOf(document, line));
    if (other !== null && other > stage) {
      return line;
    }
  }
  return null;
}

function sectionBounds(
  document: vscode.TextDocument,
  lineNo: number,
  headers: Set<string>,
): { start: number; end: number; branchKey: string } {
  const parsed = parseDocument(document, { sectionHeaders: headers });
  const branches = conditionalBranchInfoForDocument(parsed);
  let start = 0;
  for (let line = lineNo; line >= 0; line -= 1) {
    if (
      parsed[line]?.isSectionHeader &&
      !isInactiveConditionalBranch(branches[line]?.branchState ?? "active")
    ) {
      start = line;
      break;
    }
  }
  let end = document.lineCount - 1;
  for (let line = lineNo + 1; line < parsed.length; line += 1) {
    if (
      parsed[line]?.isSectionHeader &&
      !isInactiveConditionalBranch(branches[line]?.branchState ?? "active")
    ) {
      end = line - 1;
      break;
    }
  }
  return { start, end, branchKey: branches[lineNo]?.branchKey ?? "" };
}

function lastSameKindLine(
  document: vscode.TextDocument,
  fromLine: number,
  headers: Set<string>,
): number {
  const bounds = sectionBounds(document, fromLine, headers);
  const parsed = parseDocument(document, { sectionHeaders: headers });
  const branches = conditionalBranchInfoForDocument(parsed);
  const kind = keywordOf(document, fromLine);
  let last = fromLine;
  for (let line = fromLine + 1; line <= bounds.end; line += 1) {
    if (isInactiveConditionalBranch(branches[line]?.branchState ?? "active")) {
      continue;
    }
    if ((branches[line]?.branchKey ?? bounds.branchKey) !== bounds.branchKey) {
      continue;
    }
    if (keywordOf(document, line) === kind) {
      last = line;
    }
  }
  return last;
}

function moveLaterRunningRulesToEnd(
  document: vscode.TextDocument,
  lineNo: number,
  headers: Set<string>,
): vscode.WorkspaceEdit | null {
  const later = new Set(["redirect", "use_backend", "use-server", "default_backend"]);
  const bounds = sectionBounds(document, lineNo, headers);
  const parsed = parseDocument(document, { sectionHeaders: headers });
  const branches = conditionalBranchInfoForDocument(parsed);
  const kept: string[] = [];
  const moved: string[] = [];
  for (let line = bounds.start + 1; line <= bounds.end; line += 1) {
    const text = document.lineAt(line).text;
    const sameArm =
      !isInactiveConditionalBranch(branches[line]?.branchState ?? "active") &&
      (branches[line]?.branchKey ?? bounds.branchKey) === bounds.branchKey;
    if (sameArm && later.has(keywordOf(document, line))) {
      moved.push(text);
    } else {
      kept.push(text);
    }
  }
  if (moved.length === 0) {
    return null;
  }
  const next = [...kept, ...moved];
  const current: string[] = [];
  for (let line = bounds.start + 1; line <= bounds.end; line += 1) {
    current.push(document.lineAt(line).text);
  }
  if (next.join("\n") === current.join("\n")) {
    return null;
  }
  return replaceRangeEdit(
    document,
    new vscode.Range(bounds.start + 1, 0, bounds.end, document.lineAt(bounds.end).text.length),
    next.join("\n"),
  );
}

function moveLineAfter(
  document: vscode.TextDocument,
  fromLine: number,
  afterLine: number,
): vscode.WorkspaceEdit | null {
  if (fromLine === afterLine || afterLine < 0) {
    return null;
  }
  const start = Math.min(fromLine, afterLine);
  const end = Math.max(fromLine, afterLine);
  const texts: string[] = [];
  for (let line = start; line <= end; line += 1) {
    texts.push(document.lineAt(line).text);
  }
  const fromIdx = fromLine - start;
  const [moved] = texts.splice(fromIdx, 1);
  const insertAt = fromLine < afterLine ? afterLine - start : afterLine - start + 1;
  texts.splice(insertAt, 0, moved);
  return replaceRangeEdit(
    document,
    new vscode.Range(start, 0, end, document.lineAt(end).text.length),
    texts.join("\n"),
  );
}

function moveLineBefore(
  document: vscode.TextDocument,
  fromLine: number,
  beforeLine: number,
): vscode.WorkspaceEdit | null {
  if (fromLine === beforeLine || beforeLine < 0) {
    return null;
  }
  if (beforeLine === 0) {
    const start = 0;
    const end = fromLine;
    const texts: string[] = [];
    for (let line = start; line <= end; line += 1) {
      texts.push(document.lineAt(line).text);
    }
    const [moved] = texts.splice(fromLine, 1);
    texts.unshift(moved);
    return replaceRangeEdit(
      document,
      new vscode.Range(start, 0, end, document.lineAt(end).text.length),
      texts.join("\n"),
    );
  }
  return moveLineAfter(document, fromLine, beforeLine - 1);
}

function deleteLineEdit(document: vscode.TextDocument, line: number): vscode.WorkspaceEdit {
  return replaceRangeEdit(document, deleteLineRange(document, line), "");
}

export function provideUnreachableRuleCodeActions(
  ctx: CodeActionProvideContext,
): vscode.CodeAction[] {
  const schema = ctx.schema;
  if (!schema) {
    return [];
  }
  const headers = sectionHeaderSet(schema);
  const actions: vscode.CodeAction[] = [];

  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== UNREACHABLE_RULE_CODE) {
      continue;
    }
    const lineNo = diagnostic.range.start.line;
    const related = relatedRuleLine(diagnostic);
    const keyword = keywordOf(ctx.document, lineNo);
    const message = diagnostic.message;

    if (message.includes("later 'default_backend'")) {
      actions.push(
        makeQuickFix(
          "Delete overwritten default_backend",
          diagnostic,
          deleteLineEdit(ctx.document, lineNo),
          true,
        ),
      );
      continue;
    }

    actions.push(
      makeQuickFix("Delete unreachable line", diagnostic, deleteLineEdit(ctx.document, lineNo)),
    );

    if (related === null) {
      continue;
    }

    if (keyword === "default_backend" || keyword === "server" || keyword === "server-template") {
      continue;
    }

    const last = lastSameKindLine(ctx.document, related, headers);
    const move = moveLineAfter(ctx.document, related, last);
    if (move) {
      actions.push(
        makeQuickFix(
          `Move '${keywordOf(ctx.document, related)}' after later rules of the same kind`,
          diagnostic,
          move,
          true,
        ),
      );
    }
  }
  return actions;
}

export function provideMisplacedRuleCodeActions(
  ctx: CodeActionProvideContext,
): vscode.CodeAction[] {
  const schema = ctx.schema;
  if (!schema) {
    return [];
  }
  const headers = sectionHeaderSet(schema);
  const actions: vscode.CodeAction[] = [];

  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== MISPLACED_RULE_CODE) {
      continue;
    }
    const lineNo = diagnostic.range.start.line;
    const related = relatedRuleLine(diagnostic);
    if (related === null) {
      continue;
    }
    const firstLater = firstLaterRunningLine(ctx.document, lineNo, headers) ?? related;
    const moveUp = moveLineBefore(ctx.document, lineNo, firstLater);
    if (moveUp) {
      actions.push(
        makeQuickFix(
          `Move '${keywordOf(ctx.document, lineNo)}' above '${keywordOf(ctx.document, related)}'`,
          diagnostic,
          moveUp,
          true,
        ),
      );
    }
    const moveLater = moveLaterRunningRulesToEnd(ctx.document, related, headers);
    if (moveLater) {
      actions.push(
        makeQuickFix("Move later-running rules to the end of the section", diagnostic, moveLater),
      );
    }
  }
  return actions;
}
