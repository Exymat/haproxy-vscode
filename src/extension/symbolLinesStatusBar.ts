/** Status bar warning when per-document symbol indexing hits the line limit. */
import * as vscode from "vscode";

import { isHaproxyLanguageId } from "./grammar";
import { HaproxyExtensionSettings } from "./settings";

export const OPEN_SYMBOL_LINES_SETTINGS_COMMAND = "haproxy.openSymbolLinesSettings";

function isHaproxyEditor(editor: vscode.TextEditor | undefined): boolean {
  return editor !== undefined && isHaproxyLanguageId(editor.document.languageId);
}

export function isDocumentSymbolLinesCapped(
  document: vscode.TextDocument,
  maxSymbolLines: number,
): boolean {
  return isHaproxyLanguageId(document.languageId) && document.lineCount > maxSymbolLines;
}

export function registerSymbolLinesStatusBar(
  context: vscode.ExtensionContext,
  getSettings: () => HaproxyExtensionSettings,
): () => void {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 98);
  item.text = "$(warning) HAProxy symbols capped";
  item.tooltip =
    "Outline, folding, local completion and keyword hover remain available. Symbol navigation, rename and semantic highlighting are disabled. Click to open settings.";
  item.command = OPEN_SYMBOL_LINES_SETTINGS_COMMAND;
  context.subscriptions.push(item);

  const refresh = (): void => {
    const editor = vscode.window.activeTextEditor;
    const maxSymbolLines = getSettings().maxSymbolLines;
    if (
      editor &&
      isHaproxyEditor(editor) &&
      isDocumentSymbolLinesCapped(editor.document, maxSymbolLines)
    ) {
      item.show();
    } else {
      item.hide();
    }
  };

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => refresh()),
    vscode.workspace.onDidOpenTextDocument(() => refresh()),
    vscode.workspace.onDidChangeTextDocument(() => refresh()),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("haproxy.symbols.maxLines")) {
        refresh();
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(OPEN_SYMBOL_LINES_SETTINGS_COMMAND, async () => {
      // Settings commands return an internal editor pane. Sending that object
      // back through extension RPC can freeze the renderer during serialization.
      // runCommands awaits it inside the workbench and returns only void.
      await vscode.commands.executeCommand("runCommands", {
        commands: [
          {
            command: "workbench.action.openSettings",
            args: ["@id:haproxy.symbols.maxLines"],
          },
        ],
      });
    }),
  );

  refresh();
  return refresh;
}
