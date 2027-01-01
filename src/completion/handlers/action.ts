/** Completes HTTP/TCP action keywords for rule contexts. */
import { withLifecycle } from "../lifecycle";
import * as vscode from "vscode";

import { indexedGroupItems, indexedGroupItemsByName } from "../../language/languageDataIndexes";
import { actionGroupForCompletionKind } from "../../schema/semantic";
import { findStatementRule } from "../../schema/statementLayout";
import { CompletionContext } from "../types";
import { filterByPrefix, markdownDoc } from "../helpers";

export function tryActionCompletion(cc: CompletionContext): vscode.CompletionItem[] | null {
  const actionKind = actionGroupForCompletionKind(cc.schema, cc.ctx.kind);
  if (!actionKind) {
    return null;
  }
  const rule = findStatementRule(cc.schema, cc.ctx.line);
  if (rule?.action_token_index != null && cc.ctx.tokenIndex !== rule.action_token_index) {
    return null;
  }
  const actionsByName = indexedGroupItemsByName(cc.data, actionKind);
  const actions = indexedGroupItems(cc.data, actionKind).map((g) => g.name);
  return withLifecycle(
    cc,
    actionKind,
    filterByPrefix(actions, cc.partial).map((name) => {
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Keyword);
      const group = actionsByName.get(name);
      item.detail = cc.ctx.kind;
      if (group?.description || group?.examples?.length) {
        item.documentation = markdownDoc(group.description, group.docsUrl, group.examples);
      }
      return item;
    }),
  );
}
