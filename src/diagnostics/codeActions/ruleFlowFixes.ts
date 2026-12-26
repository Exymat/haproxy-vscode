/** Quick fixes that reorder or delete unreachable and misplaced HAProxy rules. */

import * as vscode from "vscode";

import {
  classifyRuleForFlow,
  MISPLACED_RULE_CODE,
  relatedRuleLine,
  UNREACHABLE_RULE_CODE,
} from "../ruleFlow";
import { parseDocument } from "../../parser";
import {
  conditionalBranchInfoForDocument,
  isConditionalBlockDirective,
  isInactiveConditionalBranch,
} from "../../parser/conditionalDirectives";
import { sectionHeaderSet } from "../../schema/layout";
import type { HaproxySchema } from "../../schema/types";
import type { CodeActionProvideContext } from "./types";
import { deleteLineRange, haproxyDiagnosticCode, makeQuickFix, replaceRangeEdit } from "./helpers";

interface ClassifiedLine {
  line: number;
  keyword: string;
  stage: number;
  dimension: "request" | "response";
}

interface RuleRun {
  start: number;
  end: number;
  lines: ClassifiedLine[];
}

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

function classifiedStage(
  document: vscode.TextDocument,
  line: number,
  schema: HaproxySchema,
  headers: Set<string>,
): ClassifiedLine | null {
  const parsed = parseDocument(document, { sectionHeaders: headers });
  const parsedLine = parsed[line];
  if (!parsedLine) {
    return null;
  }
  const classified = classifyRuleForFlow(parsedLine, schema);
  if (!classified) {
    return null;
  }
  if (classified.requestStage !== null) {
    return {
      line,
      keyword: classified.keyword,
      stage: classified.requestStage,
      dimension: "request",
    };
  }
  if (classified.responseStage !== null) {
    return {
      line,
      keyword: classified.keyword,
      stage: classified.responseStage,
      dimension: "response",
    };
  }
  return null;
}

function isBarrierLine(
  _document: vscode.TextDocument,
  line: number,
  parsed: ReturnType<typeof parseDocument>,
  branches: ReturnType<typeof conditionalBranchInfoForDocument>,
  branchKey: string,
  _schema: HaproxySchema,
): boolean {
  const parsedLine = parsed[line];
  if (!parsedLine) {
    return true;
  }
  if (parsedLine.isSectionHeader) {
    return true;
  }
  const token = parsedLine.tokens[0]?.text;
  if (isConditionalBlockDirective(token)) {
    return true;
  }
  if (isInactiveConditionalBranch(branches[line]?.branchState ?? "active")) {
    return true;
  }
  if ((branches[line]?.branchKey ?? branchKey) !== branchKey) {
    return true;
  }
  return parsedLine.tokens.length === 0;
}

function collectRuns(
  document: vscode.TextDocument,
  lineNo: number,
  schema: HaproxySchema,
  headers: Set<string>,
): RuleRun[] {
  const bounds = sectionBounds(document, lineNo, headers);
  const parsed = parseDocument(document, { sectionHeaders: headers });
  const branches = conditionalBranchInfoForDocument(parsed);
  const runs: RuleRun[] = [];
  let current: ClassifiedLine[] = [];

  const flush = (): void => {
    if (current.length === 0) {
      return;
    }
    runs.push({ start: current[0].line, end: current[current.length - 1].line, lines: current });
    current = [];
  };

  for (let line = bounds.start + 1; line <= bounds.end; line += 1) {
    if (isBarrierLine(document, line, parsed, branches, bounds.branchKey, schema)) {
      flush();
      continue;
    }
    const classified = classifiedStage(document, line, schema, headers);
    if (!classified) {
      flush();
      continue;
    }
    if (current.length > 0 && current[0]?.dimension !== classified.dimension) {
      flush();
    }
    current.push(classified);
  }
  flush();
  return runs;
}

function stableSortRun(run: RuleRun): ClassifiedLine[] {
  return [...run.lines].sort((left, right) => left.stage - right.stage || left.line - right.line);
}

function runNeedsReorder(run: RuleRun): boolean {
  const sorted = stableSortRun(run);
  return sorted.some((entry, index) => entry.line !== run.lines[index]?.line);
}

function reorderRunEdit(document: vscode.TextDocument, run: RuleRun): vscode.WorkspaceEdit | null {
  if (!runNeedsReorder(run)) {
    return null;
  }
  const sorted = stableSortRun(run);
  const next = sorted.map((entry) => document.lineAt(entry.line).text);
  return replaceRangeEdit(
    document,
    new vscode.Range(run.start, 0, run.end, document.lineAt(run.end).text.length),
    next.join("\n"),
  );
}

function reorderArmEdit(
  document: vscode.TextDocument,
  lineNo: number,
  schema: HaproxySchema,
  headers: Set<string>,
): vscode.WorkspaceEdit | null {
  const runs = collectRuns(document, lineNo, schema, headers).filter(runNeedsReorder);
  if (runs.length === 0) {
    return null;
  }
  const edit = new vscode.WorkspaceEdit();
  for (const run of runs) {
    const sorted = stableSortRun(run);
    edit.replace(
      document.uri,
      new vscode.Range(run.start, 0, run.end, document.lineAt(run.end).text.length),
      sorted.map((entry) => document.lineAt(entry.line).text).join("\n"),
    );
  }
  return edit;
}

function rangeCrossesBoundary(
  document: vscode.TextDocument,
  fromLine: number,
  toLine: number,
  headers: Set<string>,
): boolean {
  const parsed = parseDocument(document, { sectionHeaders: headers });
  const branches = conditionalBranchInfoForDocument(parsed);
  const start = Math.min(fromLine, toLine);
  const end = Math.max(fromLine, toLine);
  const branchKey = branches[fromLine]?.branchKey ?? "";
  for (let line = start; line <= end; line += 1) {
    const token = parsed[line]?.tokens[0]?.text;
    if (isConditionalBlockDirective(token)) {
      return true;
    }
    if (isInactiveConditionalBranch(branches[line]?.branchState ?? "active")) {
      return true;
    }
    if ((branches[line]?.branchKey ?? branchKey) !== branchKey) {
      return true;
    }
  }
  return false;
}

function lastSameKindLine(
  document: vscode.TextDocument,
  fromLine: number,
  schema: HaproxySchema,
  headers: Set<string>,
): number {
  const bounds = sectionBounds(document, fromLine, headers);
  const parsed = parseDocument(document, { sectionHeaders: headers });
  const branches = conditionalBranchInfoForDocument(parsed);
  const kind =
    classifiedStage(document, fromLine, schema, headers)?.keyword ?? keywordOf(document, fromLine);
  let last = fromLine;
  for (let line = fromLine + 1; line <= bounds.end; line += 1) {
    if (isInactiveConditionalBranch(branches[line]?.branchState ?? "active")) {
      continue;
    }
    if ((branches[line]?.branchKey ?? bounds.branchKey) !== bounds.branchKey) {
      continue;
    }
    const other = classifiedStage(document, line, schema, headers);
    if ((other?.keyword ?? keywordOf(document, line)) === kind) {
      last = line;
    }
  }
  return last;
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

    const last = lastSameKindLine(ctx.document, related, schema, headers);
    if (rangeCrossesBoundary(ctx.document, related, last, headers)) {
      continue;
    }
    const move = moveLineAfter(ctx.document, related, last);
    if (move) {
      actions.push(
        makeQuickFix(
          `Move '${keywordOf(ctx.document, related)}' after later rules of the same kind`,
          diagnostic,
          move,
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
    const runs = collectRuns(ctx.document, lineNo, schema, headers);
    const run = runs.find((candidate) => candidate.lines.some((entry) => entry.line === lineNo));
    const moveUp = run ? reorderRunEdit(ctx.document, run) : null;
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
    const moveLater =
      run && runNeedsReorder(run) ? reorderArmEdit(ctx.document, related, schema, headers) : null;
    if (moveLater) {
      actions.push(
        makeQuickFix("Move later-running rules to the end of the section", diagnostic, moveLater),
      );
    }
  }
  return actions;
}
