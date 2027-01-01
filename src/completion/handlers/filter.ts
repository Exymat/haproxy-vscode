/** Completes filter names for filter directive contexts. */
import * as vscode from "vscode";

import { withLifecycle } from "../lifecycle";
import { groupItems } from "../../parser/documentContext";
import { semanticStringMap, statementRuleGroupForKind } from "../../schema/semantic";
import { CompletionContext } from "../types";
import { filterByPrefix } from "../helpers";

export function tryFilterCompletion(cc: CompletionContext): vscode.CompletionItem[] | null {
  const filterGroup = statementRuleGroupForKind(cc.schema, cc.ctx.kind);
  const groups = semanticStringMap(cc.schema, "common_language_groups");
  if (!filterGroup || filterGroup !== groups.filters) {
    return null;
  }
  if (cc.ctx.tokenIndex !== 1) {
    return null;
  }
  const filters = groupItems(cc.data, groups.filters).map((g) => g.name);
  return withLifecycle(
    cc,
    filterGroup,
    filterByPrefix(filters, cc.partial).map((name) => {
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
      item.detail = "filter";
      return item;
    }),
  );
}
