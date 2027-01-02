/** Quick fixes that insert missing timeouts, check options, logs, or defaults references. */

import * as vscode from "vscode";

import { normalizedOptionToken } from "../../parser/tokenUtils";
import { CHECK_SELECTOR } from "../../language/sectionDependencies";
import { workspaceUriKey } from "../../core/uriKey";
import { conditionalBranchInfoForDocument } from "../../parser/conditionalDirectives";
import { getDocumentAnalysis, type DocumentAnalysis } from "../../parser/documentAnalysis";
import {
  resolvedSettingsForSection,
  type ResolvedSectionSettings,
} from "../../parser/inheritedSettings";
import { getWorkspaceSymbolIndex } from "../../symbolIndex";
import {
  LOG_FORMAT_NO_LOG_CODE,
  MISSING_HTTP_REQUEST_TIMEOUT_CODE,
  MISSING_TIMEOUT_CODE,
  MIXED_DEFAULTS_CODE,
  UNUSED_HTTP_CHECK_CODE,
  UNUSED_TCP_CHECK_CODE,
  missingTimeoutsForSection,
  needsHttpRequestTimeout,
  sectionBodies,
  hasServers,
} from "../completenessDiagnostics";
import { haproxyDiagnosticCode, leadingIndent, makeQuickFix } from "./helpers";
import type { CodeActionProvideContext } from "./types";

const DEFAULT_TIMEOUTS: Record<string, string> = {
  "timeout connect": "5000ms",
  "timeout client": "50000ms",
  "timeout server": "50000ms",
  "timeout http-request": "5s",
};

function sectionIndent(document: vscode.TextDocument, headerLine: number): string {
  for (let line = headerLine + 1; line < document.lineCount; line += 1) {
    const text = document.lineAt(line).text;
    if (!text.trim()) {
      continue;
    }
    if (!/^[ \t]/.test(text)) {
      break;
    }
    return leadingIndent(text);
  }
  return "    ";
}

function insertAfterHeader(
  document: vscode.TextDocument,
  uri: vscode.Uri,
  headerLine: number,
  lines: string[],
): vscode.WorkspaceEdit {
  const indent = sectionIndent(document, headerLine);
  const headerText = document.lineAt(headerLine).text;
  const edit = new vscode.WorkspaceEdit();
  edit.insert(
    uri,
    new vscode.Position(headerLine, headerText.length),
    lines.map((line) => `\n${indent}${line}`).join(""),
  );
  return edit;
}

export function timeoutLines(timeouts: string[]): string[] {
  return timeouts.map((keyword) => `${keyword} ${DEFAULT_TIMEOUTS[keyword]}`);
}

function timeoutEdit(
  document: vscode.TextDocument,
  analysis: DocumentAnalysis,
  target: ResolvedSectionSettings,
  missing: string[],
) {
  const absent = missing.filter((keyword) => !target.local.has(keyword));
  const edit = absent.length
    ? insertAfterHeader(document, document.uri, target.headerLine, timeoutLines(absent))
    : new vscode.WorkspaceEdit();
  for (const keyword of missing) {
    const existing = target.local.get(keyword);
    if (!existing) continue;
    const token = analysis.parsed[existing.line].tokens[2];
    edit.replace(
      document.uri,
      new vscode.Range(existing.line, token.start, existing.line, token.end),
      DEFAULT_TIMEOUTS[keyword],
    );
  }
  return edit;
}

function provideTimeoutFixes(ctx: CodeActionProvideContext): vscode.CodeAction[] {
  const schema = ctx.schema;
  if (!schema) {
    return [];
  }
  const analysis = getDocumentAnalysis(ctx.document, schema);
  const workspaceIndex = getWorkspaceSymbolIndex(ctx.document);
  const actions: vscode.CodeAction[] = [];

  for (const diagnostic of ctx.context.diagnostics) {
    const code = haproxyDiagnosticCode(diagnostic);
    if (code !== MISSING_TIMEOUT_CODE && code !== MISSING_HTTP_REQUEST_TIMEOUT_CODE) {
      continue;
    }
    const headerLine = diagnostic.range.start.line;
    const settings = resolvedSettingsForSection(
      ctx.document.uri,
      analysis,
      headerLine,
      workspaceIndex,
    );
    const body = sectionBodies(analysis).find((entry) => entry.headerLine === headerLine);
    if (!settings || !body) {
      continue;
    }
    const missing =
      code === MISSING_HTTP_REQUEST_TIMEOUT_CODE
        ? needsHttpRequestTimeout(settings)
          ? ["timeout http-request"]
          : []
        : missingTimeoutsForSection(settings, hasServers(body));
    if (missing.length === 0) {
      continue;
    }
    const overridden = missing.some((keyword) => settings.local.has(keyword));
    if (
      !overridden &&
      settings.parent &&
      workspaceUriKey(settings.parent.uri) === workspaceUriKey(ctx.document.uri)
    ) {
      const parent = resolvedSettingsForSection(
        ctx.document.uri,
        analysis,
        settings.parent.headerLine,
        workspaceIndex,
      )!;
      actions.push(
        makeQuickFix(
          `Add missing timeouts to defaults${parent.header.name ? ` ${parent.header.name}` : ""}`,
          diagnostic,
          timeoutEdit(ctx.document, analysis, parent, missing),
          true,
        ),
      );
    } else if (!overridden && !settings.parent) {
      const block = ["defaults", ...timeoutLines(missing).map((line) => `    ${line}`), ""].join(
        "\n",
      );
      const edit = new vscode.WorkspaceEdit();
      edit.insert(ctx.document.uri, new vscode.Position(headerLine, 0), block);
      actions.push(makeQuickFix("Create defaults with timeouts", diagnostic, edit, true));
    }
    actions.push(
      makeQuickFix(
        overridden
          ? "Set missing or zero timeouts in this section"
          : "Add missing timeouts to this section",
        diagnostic,
        timeoutEdit(ctx.document, analysis, settings, missing),
        overridden,
      ),
    );
  }
  return actions;
}

function sectionAt(analysis: DocumentAnalysis, line: number) {
  return sectionBodies(analysis).findLast((body) => body.headerLine <= line);
}

function canInsertCheck(
  settings: ResolvedSectionSettings | null,
  body: ReturnType<typeof sectionBodies>[number],
  selectors: string[],
  rule: string,
  lineNumber: number,
): boolean {
  if (!settings?.resolved || settings.dependencyDefaults.has(CHECK_SELECTOR)) return false;
  if (!body.lines.some((line) => line.line === lineNumber && line.tokens[0].text === rule))
    return false;
  return !body.lines.some(({ tokens }) => {
    const name = tokens[0].text;
    if ((name === "tcp-check" || name === "http-check") && name !== rule) return true;
    const index = name === "option" ? 1 : 2;
    return (
      tokens[index - 1]?.text === "option" &&
      selectors.includes(normalizedOptionToken(tokens[index]?.text ?? ""))
    );
  });
}

function provideOptionFixes(ctx: CodeActionProvideContext): vscode.CodeAction[] {
  const schema = ctx.schema;
  if (!schema) {
    return [];
  }
  const analysis = getDocumentAnalysis(ctx.document, schema);
  const workspaceIndex = getWorkspaceSymbolIndex(ctx.document);
  const actions: vscode.CodeAction[] = [];
  for (const diagnostic of ctx.context.diagnostics) {
    const code = haproxyDiagnosticCode(diagnostic);
    if (code !== UNUSED_HTTP_CHECK_CODE && code !== UNUSED_TCP_CHECK_CODE) {
      continue;
    }
    const [ruleKeyword, option] =
      code === UNUSED_HTTP_CHECK_CODE
        ? ["http-check", "option httpchk"]
        : ["tcp-check", "option tcp-check"];
    const body = sectionAt(analysis, diagnostic.range.start.line);
    if (!body) continue;
    const headerLine = body.headerLine;
    const settings = resolvedSettingsForSection(
      ctx.document.uri,
      analysis,
      headerLine,
      workspaceIndex,
    );
    const policy = schema.validation_rules.check_dependencies;
    if (policy) {
      // A competing selector can change behaviour for every server in the section.
      const selector = policy.requires[ruleKeyword];
      if (
        !canInsertCheck(settings, body, policy.selectors, ruleKeyword, diagnostic.range.start.line)
      )
        continue;
      const directive = "option " + selector;
      actions.push(
        makeQuickFix(
          "Insert '" + directive + "'",
          diagnostic,
          insertAfterHeader(ctx.document, ctx.document.uri, headerLine, [directive]),
          false,
        ),
      );
      continue;
    }
    const disabled = settings?.local.get(option);
    if (disabled?.value === "off") {
      const tokens = analysis.parsed[disabled.line].tokens;
      const edit = new vscode.WorkspaceEdit();
      edit.replace(
        ctx.document.uri,
        new vscode.Range(disabled.line, tokens[0].start, disabled.line, tokens[2].end),
        option,
      );
      actions.push(makeQuickFix(`Enable '${option}'`, diagnostic, edit, true));
      continue;
    }
    const localRules = settings?.local.get(ruleKeyword)?.value === "on";
    const inheritedTarget =
      !localRules &&
      settings?.parent &&
      workspaceUriKey(settings.parent.uri) === workspaceUriKey(ctx.document.uri) &&
      settings.effective.get(option)?.value !== "off"
        ? settings.parent.headerLine
        : headerLine;
    actions.push(
      makeQuickFix(
        `Insert '${option}'`,
        diagnostic,
        insertAfterHeader(ctx.document, ctx.document.uri, inheritedTarget, [option]),
        true,
      ),
    );
  }
  return actions;
}

function provideLogFixes(ctx: CodeActionProvideContext): vscode.CodeAction[] {
  const schema = ctx.schema;
  if (!schema) {
    return [];
  }
  const analysis = getDocumentAnalysis(ctx.document, schema);
  const actions: vscode.CodeAction[] = [];
  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== LOG_FORMAT_NO_LOG_CODE) {
      continue;
    }
    const body = sectionAt(analysis, diagnostic.range.start.line);
    if (!body) continue;
    const headerLine = body.headerLine;
    const branches = conditionalBranchInfoForDocument(analysis.parsed);
    const globalLog = analysis.parsed.some(
      ({ line, tokens }) =>
        line < headerLine &&
        branches[line].branchState === "active" &&
        branches[line].effectiveSection === "global" &&
        tokens[0]?.text.toLowerCase() === "log" &&
        tokens[1],
    );
    if (!globalLog) continue;
    const settings = resolvedSettingsForSection(
      ctx.document.uri,
      analysis,
      headerLine,
      getWorkspaceSymbolIndex(ctx.document),
    );
    const clear = settings?.local.get("log");
    const edit = insertAfterHeader(ctx.document, ctx.document.uri, clear?.line ?? headerLine, [
      "log global",
    ]);
    actions.push(makeQuickFix("Insert 'log global'", diagnostic, edit, true));
  }
  return actions;
}

function provideMixedDefaultsFixes(ctx: CodeActionProvideContext): vscode.CodeAction[] {
  const schema = ctx.schema;
  if (!schema) {
    return [];
  }
  const analysis = getDocumentAnalysis(ctx.document, schema);
  const actions: vscode.CodeAction[] = [];
  for (const diagnostic of ctx.context.diagnostics) {
    if (haproxyDiagnosticCode(diagnostic) !== MIXED_DEFAULTS_CODE) {
      continue;
    }
    const headerLine = diagnostic.range.start.line;
    const body = sectionAt(analysis, headerLine);
    if (!body?.name || body.headerLine !== headerLine || body.header.fromIndex >= 0) {
      continue;
    }
    const settings = resolvedSettingsForSection(
      ctx.document.uri,
      analysis,
      headerLine,
      getWorkspaceSymbolIndex(ctx.document),
    );
    const profile = settings?.parent?.header.name;
    if (!profile || !diagnostic.message.includes(`'${profile}'`)) {
      continue;
    }
    const nameToken = analysis.parsed[headerLine].tokens[1];
    const edit = new vscode.WorkspaceEdit();
    edit.insert(
      ctx.document.uri,
      new vscode.Position(headerLine, nameToken.end),
      ` from ${profile}`,
    );
    actions.push(makeQuickFix(`Add 'from ${profile}'`, diagnostic, edit, true));
  }
  return actions;
}

export function provideCompletenessCodeActions(ctx: CodeActionProvideContext): vscode.CodeAction[] {
  return [
    ...provideTimeoutFixes(ctx),
    ...provideOptionFixes(ctx),
    ...provideLogFixes(ctx),
    ...provideMixedDefaultsFixes(ctx),
  ];
}
