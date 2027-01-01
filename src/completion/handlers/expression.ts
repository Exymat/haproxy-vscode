/** Completes sample fetch and converter names in expression contexts. */
import { withLifecycle } from "../lifecycle";
import * as vscode from "vscode";

import { groupItems } from "../../parser/documentContext";
import { sampleExpressionGroupForKind } from "../../schema/semantic";
import { CompletionContext } from "../types";
import { filterByPrefix } from "../helpers";
import { sampleAvailability } from "../../language/sampleAvailability";

export function tryExpressionCompletion(cc: CompletionContext): vscode.CompletionItem[] | null {
  const groupName = sampleExpressionGroupForKind(cc.schema, cc.ctx.kind);
  if (!groupName) {
    return null;
  }
  return expressionItems(cc, groupName);
}

export function expressionItems(cc: CompletionContext, groupName: string): vscode.CompletionItem[] {
  const available = groupName === "sample_fetches" && sampleAvailability(cc.schema, cc.ctx.line);
  const names = groupItems(cc.data, groupName)
    .map((g) => g.name)
    .filter((name) => !available || available(name));
  return withLifecycle(
    cc,
    groupName,
    filterByPrefix(names, cc.partial).map((name) => {
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Function);
      item.detail = groupName.replace("sample_", "");
      return item;
    }),
  );
}
