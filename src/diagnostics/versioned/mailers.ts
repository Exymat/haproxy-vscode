/** Warns on native mailers use from HAProxy 3.2 onward. */

import * as vscode from "vscode";

import { makeDiagnostic, makeLineDiagnostic } from "../diagnosticUtils";
import { parseHaproxyVersion } from "../haproxyVersion";
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../../parser/conditionalDirectives";
import type { DocumentVersionedRule } from "./types";

export const MAILERS_CODE = "deprecated-mailers";

function documentHasLuaLoad(
  parsed: ParsedLine[],
  branches: ReturnType<typeof conditionalBranchInfoForDocument>,
): boolean {
  return parsed.some((line) => {
    if (isInactiveConditionalBranch(branches[line.line]?.branchState ?? "active")) {
      return false;
    }
    const first = line.tokens[0]?.text.toLowerCase();
    return first === "lua-load" || first === "lua-load-per-thread";
  });
}

function mailersReferenceName(line: ParsedLine): string | null {
  if (line.tokens.length < 3) {
    return null;
  }
  if (line.tokens[0].text.toLowerCase() !== "email-alert") {
    return null;
  }
  if (line.tokens[1].text.toLowerCase() !== "mailers") {
    return null;
  }
  return line.tokens[2].text;
}

export function mailersDiagnostics(
  parsed: ParsedLine[],
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  const parsedVersion = parseHaproxyVersion(schema.version);
  if (
    !parsedVersion ||
    parsedVersion.major < 3 ||
    (parsedVersion.major === 3 && parsedVersion.minor < 2)
  ) {
    return [];
  }

  const diagnostics: vscode.Diagnostic[] = [];
  const is32 = parsedVersion.major === 3 && parsedVersion.minor === 2;
  const branches = conditionalBranchInfoForDocument(parsed);
  const luaConfigured = documentHasLuaLoad(parsed, branches);

  for (const line of parsed) {
    if (isInactiveConditionalBranch(branches[line.line]?.branchState ?? "active")) {
      continue;
    }
    const mailersName = mailersReferenceName(line);
    if (!mailersName) {
      continue;
    }
    if (is32) {
      diagnostics.push(
        makeLineDiagnostic(
          line,
          2,
          `Legacy mailers used by this proxy will not be supported anymore in version 3.3. Use Lua to send email alerts, see 'examples/lua/mailers.lua'.`,
          MAILERS_CODE,
          vscode.DiagnosticSeverity.Warning,
        ),
      );
      continue;
    }
    if (!luaConfigured) {
      diagnostics.push(
        makeDiagnostic(
          new vscode.Range(line.line, line.tokens[2].start, line.line, line.tokens[2].end),
          `mailers '${mailersName}' is referenced but Lua mailers are not configured so the setting will be ignored. Use 'examples/lua/mailers.lua' for basic mailers support.`,
          vscode.DiagnosticSeverity.Warning,
          MAILERS_CODE,
        ),
      );
    }
  }

  return diagnostics;
}

export const mailersRule: DocumentVersionedRule = {
  id: "mailers",
  codes: [MAILERS_CODE],
  appliesTo: { from: "3.2" },
  scope: "document",
  run: (_document, parsed, schema) => mailersDiagnostics(parsed, schema),
};
