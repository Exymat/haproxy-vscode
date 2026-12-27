/** Rejects keywords that schemas still list after HAProxy removed them. */

import * as vscode from "vscode";

import { makeLineDiagnostic } from "../diagnosticUtils";
import { ParsedLine } from "../../parser";
import type { LineVersionedRule } from "./types";

export const REMOVED_KEYWORD_CODE = "removed-keyword";

const PROXY_SECTIONS = new Set(["defaults", "frontend", "backend", "listen"]);
const REMOVED_TIMEOUTS = new Set(["clitimeout", "contimeout", "srvtimeout"]);

export function leftoverRemovedKeywordDiagnostics(line: ParsedLine): vscode.Diagnostic[] {
  if (line.tokens.length === 0) {
    return [];
  }

  const diagnostics: vscode.Diagnostic[] = [];
  const keyword = line.tokens[0].text.toLowerCase();
  const section = line.section;

  if (keyword === "nbproc") {
    diagnostics.push(
      makeLineDiagnostic(
        line,
        0,
        "nbproc is not supported any more since HAProxy 2.5. Threads will automatically be used on multi-processor machines if available.",
        REMOVED_KEYWORD_CODE,
        vscode.DiagnosticSeverity.Error,
      ),
    );
  }

  if (keyword === "tune.chksize") {
    diagnostics.push(
      makeLineDiagnostic(
        line,
        0,
        "option 'tune.chksize' is not supported any more (tune.bufsize is used instead).",
        REMOVED_KEYWORD_CODE,
        vscode.DiagnosticSeverity.Error,
      ),
    );
  }

  if (keyword === "grace" && section && PROXY_SECTIONS.has(section)) {
    diagnostics.push(
      makeLineDiagnostic(
        line,
        0,
        "the 'grace' keyword is not supported any more since HAProxy version 2.5.",
        REMOVED_KEYWORD_CODE,
        vscode.DiagnosticSeverity.Error,
      ),
    );
  }

  return diagnostics;
}

export function removedTimeoutDiagnostics(line: ParsedLine): vscode.Diagnostic[] {
  const keyword = line.tokens[0]?.text.toLowerCase();
  const diagnostics: vscode.Diagnostic[] = [];
  if (keyword && REMOVED_TIMEOUTS.has(keyword)) {
    const replacement =
      keyword === "clitimeout"
        ? "timeout client"
        : keyword === "contimeout"
          ? "timeout connect"
          : "timeout server";
    diagnostics.push(
      makeLineDiagnostic(
        line,
        0,
        `the '${keyword}' directive is not supported anymore since HAProxy 2.1. Use '${replacement}'.`,
        REMOVED_KEYWORD_CODE,
        vscode.DiagnosticSeverity.Error,
      ),
    );
  }

  return diagnostics;
}

export const leftoverRemovedKeywordsRule: LineVersionedRule = {
  id: "leftover-removed-keywords",
  codes: [REMOVED_KEYWORD_CODE],
  appliesTo: { from: "2.5" },
  scopes: ["line-early"],
  run: (_ctx, line) => leftoverRemovedKeywordDiagnostics(line),
};

export const removedTimeoutsRule: LineVersionedRule = {
  id: "removed-timeouts",
  codes: [REMOVED_KEYWORD_CODE],
  appliesTo: {},
  scopes: ["line-early"],
  run: (_ctx, line) => removedTimeoutDiagnostics(line),
};
