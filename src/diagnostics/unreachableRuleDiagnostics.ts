/** Reports HAProxy rules that never run after an earlier always-matching stop rule. */

import * as vscode from "vscode";

import { ParsedLine } from "../parser";
import { HaproxySchema } from "../schema/types";
import { ruleFlowDiagnostics, UNREACHABLE_RULE_CODE } from "./ruleFlow";

export { UNREACHABLE_RULE_CODE };

export function unreachableRuleDiagnostics(
  document: vscode.TextDocument,
  parsed: ParsedLine[],
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  return ruleFlowDiagnostics(document, parsed, schema).unreachable;
}
