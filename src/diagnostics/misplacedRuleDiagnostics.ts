/** Reports HAProxy rules whose file order hides the runtime evaluation order. */

import * as vscode from "vscode";

import { ParsedLine } from "../parser";
import { HaproxySchema } from "../schema/types";
import { MISPLACED_RULE_CODE, ruleFlowDiagnostics } from "./ruleFlow";

export { MISPLACED_RULE_CODE };

export function misplacedRuleDiagnostics(
  document: vscode.TextDocument,
  parsed: ParsedLine[],
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  return ruleFlowDiagnostics(document, parsed, schema).misplaced;
}
