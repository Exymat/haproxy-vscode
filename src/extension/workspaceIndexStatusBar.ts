/** Status bar warning when workspace symbol indexing hits configured limits. */
import * as vscode from "vscode";

import { isHaproxyLanguageId } from "./grammar";
import {
  isDocumentWorkspaceIndexCapped,
  isDocumentWorkspaceIndexIncomplete,
} from "../symbolIndex/workspace";

export const OPEN_WORKSPACE_SYMBOL_SETTINGS_COMMAND = "haproxy.openWorkspaceSymbolSettings";

function isHaproxyEditor(editor: vscode.TextEditor | undefined): boolean {
  return editor !== undefined && isHaproxyLanguageId(editor.document.languageId);
}

export function registerWorkspaceIndexStatusBar(context: vscode.ExtensionContext): () => void {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 99);
  item.command = "haproxy.showWorkspaceIndexStatus";
  context.subscriptions.push(item);

  const refresh = (): void => {
    const editor = vscode.window.activeTextEditor;
    const active = editor && isHaproxyEditor(editor);
    const partial = active && isDocumentWorkspaceIndexIncomplete(editor.document);
    item.text = partial ? "$(warning) HAProxy index incomplete" : "$(warning) HAProxy index capped";
    if (active && (partial || isDocumentWorkspaceIndexCapped(editor.document))) {
      item.tooltip = partial
        ? "Some files were skipped. Rename, missing-reference and unused-symbol checks are disabled. Click for index status."
        : "Folder limits exceeded. Cross-file navigation, rename and reference checks are disabled. Click for index status.";
      item.show();
    } else {
      item.hide();
    }
  };

  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(() => refresh()));

  context.subscriptions.push(
    vscode.commands.registerCommand(OPEN_WORKSPACE_SYMBOL_SETTINGS_COMMAND, () => {
      void vscode.commands.executeCommand(
        "workbench.action.openSettings",
        "@id:haproxy.workspaceSymbols.maxFiles",
      );
    }),
  );

  refresh();
  return refresh;
}
