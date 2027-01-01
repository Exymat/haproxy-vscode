/** Attach version details only to syntax names, leaving argument values alone. */
import * as vscode from "vscode";
import { lifecycle, lifecycleText, removed } from "../language/lifecycle";
import type { CompletionContext } from "./types";

export function withLifecycle(
  cc: CompletionContext,
  group: string,
  items: vscode.CompletionItem[],
): vscode.CompletionItem[] {
  const { schema } = cc;
  return items.filter((item) => {
    const name = typeof item.label === "string" ? item.label : item.label.label;
    const info = lifecycle(schema, group, name);
    if (!info || (info.sections && !info.sections.includes(cc.ctx.line.section ?? ""))) return true;
    if (removed(schema, info)) return false;
    if (info.deprecated) {
      item.tags = [vscode.CompletionItemTag.Deprecated];
      item.sortText = "z_" + name;
    }
    item.detail = [item.detail, lifecycleText(schema, info)].filter(Boolean).join(" — ");
    return true;
  });
}
