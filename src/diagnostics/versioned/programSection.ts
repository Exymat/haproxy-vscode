/** Rejects or deprecates `program` sections from HAProxy 3.2 onward. */

import * as vscode from "vscode";

import { makeLineDiagnostic } from "../diagnosticUtils";
import { parseHaproxyVersion } from "../haproxyVersion";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../../parser/conditionalDirectives";
import type { LineVersionedRule } from "./types";

export const PROGRAM_SECTION_CODE = "deprecated-program-section";

function exposeDeprecatedBefore(parsed: ParsedLine[], lineNo: number): boolean {
  const branches = conditionalBranchInfoForDocument(parsed);
  for (const line of parsed) {
    if (line.line >= lineNo) {
      break;
    }
    if (line.section !== "global" || line.tokens.length === 0) {
      continue;
    }
    if (isInactiveConditionalBranch(branches[line.line]?.branchState ?? "active")) {
      continue;
    }
    if (line.tokens[0].text.toLowerCase() === "expose-deprecated-directives") {
      return true;
    }
  }
  return false;
}

export function programSectionDiagnostics(
  line: ParsedLine,
  parsed: ParsedLine[],
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  if (!line.isSectionHeader || line.tokens[0]?.text.toLowerCase() !== "program") {
    return [];
  }
  const parsedVersion = parseHaproxyVersion(schema.version);
  if (!parsedVersion) {
    return [];
  }
  if (parsedVersion.major > 3 || (parsedVersion.major === 3 && parsedVersion.minor >= 3)) {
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
  if (!(parsedVersion.major === 3 && parsedVersion.minor === 2)) {
    return [];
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
