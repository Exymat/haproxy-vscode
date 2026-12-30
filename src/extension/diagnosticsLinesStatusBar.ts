/** Status bar warning when diagnostics are limited to visible lines over the line limit. */
import * as vscode from "vscode";

import { isHaproxyLanguageId } from "./grammar";
import { HaproxyExtensionSettings } from "./settings";

export const OPEN_DIAGNOSTICS_LINES_SETTINGS_COMMAND = "haproxy.openDiagnosticsLinesSettings";

function isHaproxyEditor(editor: vscode.TextEditor | undefined): boolean {
  return editor !== undefined && isHaproxyLanguageId(editor.document.languageId);
}

export function isDocumentDiagnosticsLinesCapped(
  document: vscode.TextDocument,
  settings: Pick<HaproxyExtensionSettings, "diagnosticsEnabled" | "maxDiagnosticsLines">,
): boolean {
  return (
    settings.diagnosticsEnabled &&
    isHaproxyLanguageId(document.languageId) &&
    document.lineCount > settings.maxDiagnosticsLines
  );
}

export function registerDiagnosticsLinesStatusBar(
  context: vscode.ExtensionContext,
  getSettings: () => HaproxyExtensionSettings,
): () => void {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 97);
  item.text = "$(warning) HAProxy diagnostics capped";
  item.tooltip =
    "Partial diagnostics. Only quotes and delimiters on up to 200 visible lines are checked. Lines over 8,192 characters, full schema checks and signature help are skipped. Click to open settings.";
  item.command = OPEN_DIAGNOSTICS_LINES_SETTINGS_COMMAND;
  context.subscriptions.push(item);

  const refresh = (): void => {
    const editor = vscode.window.activeTextEditor;
    const settings = getSettings();
    if (
      editor &&
      isHaproxyEditor(editor) &&
      isDocumentDiagnosticsLinesCapped(editor.document, settings)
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
      if (
        event.affectsConfiguration("haproxy.diagnostics.maxLines") ||
        event.affectsConfiguration("haproxy.diagnostics.enabled")
      ) {
        refresh();
      }
    }),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(OPEN_DIAGNOSTICS_LINES_SETTINGS_COMMAND, async () => {
      await vscode.commands.executeCommand("runCommands", {
        commands: [
          {
            command: "workbench.action.openSettings",
            args: ["@id:haproxy.diagnostics.maxLines"],
          },
        ],
      });
    }),
  );

  refresh();
  return refresh;
}
