/** Rejects or deprecates `program` sections from HAProxy 3.2 onward. */

import * as vscode from "vscode";

import { makeLineDiagnostic } from "../diagnosticUtils";
import { versionInRange } from "../haproxyVersion";
import { legacyApplies } from "./compatibility";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../../parser/conditionalDirectives";
import type { LineVersionedRule } from "./types";

export const PROGRAM_SECTION_CODE = "deprecated-program-section";

const deprecatedFlagLineCache = new WeakMap<ParsedLine[], number>();

function firstActiveDeprecatedFlagLine(parsed: ParsedLine[]): number {
  const cached = deprecatedFlagLineCache.get(parsed);
  if (cached !== undefined) {
    return cached;
  }
  const branches = conditionalBranchInfoForDocument(parsed);
  const flagLine = parsed.findIndex(
    (line) =>
      line.section === "global" &&
      line.tokens.length > 0 &&
      !isInactiveConditionalBranch(branches[line.line]?.branchState ?? "active") &&
      line.tokens[0].text.toLowerCase() === "expose-deprecated-directives",
  );
  deprecatedFlagLineCache.set(parsed, flagLine);
  return flagLine;
}

function exposeDeprecatedBefore(parsed: ParsedLine[], lineNo: number): boolean {
  const flagLine = firstActiveDeprecatedFlagLine(parsed);
  return flagLine >= 0 && flagLine < lineNo;
}

export function programSectionDiagnostics(
  line: ParsedLine,
  parsed: ParsedLine[],
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  if (!line.isSectionHeader || line.tokens[0]?.text.toLowerCase() !== "program") {
    return [];
  }
  if (!versionInRange(schema.version, programSectionRule.appliesTo)) {
    return [];
  }
  if (!legacyApplies(schema.version, "program-section-expose-deprecated")) {
    return [
      makeLineDiagnostic(
        line,
        0,
        "The 'program' section is no longer supported.",
        PROGRAM_SECTION_CODE,
        vscode.DiagnosticSeverity.Error,
      ),
    ];
  }
  if (exposeDeprecatedBefore(parsed, line.line)) {
    return [];
  }
  return [
    makeLineDiagnostic(
      line,
      0,
      "The 'program' section is deprecated and will be removed. Set 'expose-deprecated-directives' in the 'global' section before any 'program' section to keep using it.",
      PROGRAM_SECTION_CODE,
      vscode.DiagnosticSeverity.Error,
    ),
  ];
}

export const programSectionRule: LineVersionedRule = {
  id: "program-section",
  codes: [PROGRAM_SECTION_CODE],
  appliesTo: { from: "3.2" },
  scopes: ["section"],
  run: (ctx, line) => programSectionDiagnostics(line, ctx.parsed, ctx.schema),
};
