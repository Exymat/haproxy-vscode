/** Completes TCP request/response phases such as `connection` and `content`. */
import * as vscode from "vscode";

import { tcpRulePhaseSet } from "../../schema/layout";
import { findStatementRule } from "../../schema/statementLayout";
import { CompletionContext } from "../types";
import { filterByPrefix } from "../helpers";

export function tryPhaseCompletion(cc: CompletionContext): vscode.CompletionItem[] | null {
  if (cc.ctx.kind !== "tcp-request" && cc.ctx.kind !== "tcp-response") {
    return null;
  }
  const rule = findStatementRule(cc.schema, cc.ctx.line);
  if (rule?.phase_token_index == null || cc.ctx.tokenIndex !== rule.phase_token_index) {
    return null;
  }
  const phases = [...tcpRulePhaseSet(cc.schema, cc.ctx.kind)];
  return filterByPrefix(phases, cc.partial).map((name) => {
    const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Keyword);
    item.detail = `${cc.ctx.kind} phase`;
    return item;
  });
}
