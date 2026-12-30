/** Describes the active workspace symbol graph for one document or folder. */
import * as vscode from "vscode";

import { getExtensionSettings } from "./settings";
import {
  activeWorkspaceSymbolSettings,
  isWorkspaceIndexingActive,
  isWorkspaceRebuildPending,
} from "../symbolIndex";
import { workspaceFolderForUri, workspaceFolderKey } from "../symbolIndex/workspaceDiscovery";
import {
  getActiveWorkspaceIndexes,
  isDocumentWorkspaceIndexCapped,
  isDocumentWorkspaceIndexIncomplete,
  workspaceFolderFailureReason,
} from "../symbolIndex/workspaceState";
import { WorkspaceSymbolIndex } from "../symbolIndex/workspaceTypes";

export const SHOW_WORKSPACE_INDEX_STATUS_COMMAND = "haproxy.showWorkspaceIndexStatus";

export interface WorkspaceIndexStatus {
  folder: string;
  enabled: boolean;
  pending: boolean;
  includedFiles: number;
  include: string[];
  exclude: string[];
  roots: string[];
  fallbackReason: string | null;
}

function fallbackReasonForFolder(
  uri: vscode.Uri | undefined,
  folderKey: string,
  index: WorkspaceSymbolIndex | undefined,
  enabled: boolean,
  pending: boolean,
): string | null {
  if (!enabled || !isWorkspaceIndexingActive()) {
    return "Workspace symbols are disabled; navigation and rename use the current file.";
  }
  if (pending) {
    return "The workspace symbol graph is still building.";
  }
  if (workspaceFolderFailureReason(folderKey)) {
    return "The workspace symbol graph failed to build for this folder.";
  }
  if ((uri && isDocumentWorkspaceIndexCapped({ uri } as vscode.TextDocument)) || index?.capped) {
    return `The workspace symbol graph hit configured limits (${index?.capReason ?? "folder budget"}). Cross-file navigation, rename, missing-reference and unused-symbol checks are disabled.`;
  }
  if (
    (uri && isDocumentWorkspaceIndexIncomplete({ uri } as vscode.TextDocument)) ||
    index?.incomplete
  ) {
    const reasons = [...new Set(index?.skipped?.values())].join(", ");
    return `The workspace symbol graph skipped eligible files${reasons ? ` (${reasons})` : ""}. Rename, missing-reference and unused-symbol checks are disabled.`;
  }
  if (!index) {
    return "The workspace symbol graph is not ready yet.";
  }
  return null;
}

export function workspaceIndexStatusForUri(uri?: vscode.Uri): WorkspaceIndexStatus {
  const settings = activeWorkspaceSymbolSettings() ?? {
    enabled: getExtensionSettings().workspaceSymbolsEnabled,
    include: getExtensionSettings().workspaceSymbolsInclude,
    exclude: getExtensionSettings().workspaceSymbolsExclude,
    roots: getExtensionSettings().workspaceSymbolsRoots,
    maxFiles: getExtensionSettings().workspaceSymbolsMaxFiles,
    maxTotalLines: getExtensionSettings().workspaceSymbolsMaxTotalLines,
    maxFileBytes: getExtensionSettings().workspaceSymbolsMaxFileBytes,
    maxTotalBytes: getExtensionSettings().workspaceSymbolsMaxTotalBytes,
    maxLineBytes: getExtensionSettings().workspaceSymbolsMaxLineBytes,
    debounceMs: getExtensionSettings().workspaceSymbolsDebounceMs,
  };
  const folder = uri ? workspaceFolderForUri(uri) : vscode.workspace.workspaceFolders?.[0];
  const folderKey = workspaceFolderKey(folder);
  const index = getActiveWorkspaceIndexes().get(folderKey);
  const pending = uri
    ? isWorkspaceRebuildPending({ uri } as vscode.TextDocument)
    : isWorkspaceRebuildPending();
  const fallbackReason = fallbackReasonForFolder(uri, folderKey, index, settings.enabled, pending);

  return {
    folder: folder?.name ?? folder?.uri.fsPath ?? "global",
    enabled: settings.enabled,
    pending,
    includedFiles: index && !index.capped ? index.documents.size : 0,
    include: [...settings.include],
    exclude: [...settings.exclude],
    roots: [...settings.roots],
    fallbackReason,
  };
}

export function formatWorkspaceIndexStatus(status: WorkspaceIndexStatus): string {
  const lines = [
    `Folder: ${status.folder}`,
    `Indexed files: ${status.includedFiles}`,
    `Include: ${status.include.join(", ") || "(none)"}`,
    `Exclude: ${status.exclude.join(", ") || "(none)"}`,
    `Roots: ${status.roots.join(", ") || "(whole folder)"}`,
  ];
  if (status.fallbackReason) {
    lines.push(`Fallback: ${status.fallbackReason}`);
  } else {
    lines.push("Fallback: none; the folder graph is complete.");
  }
  lines.push(
    "Independent deployments in one folder share this graph. Put them in separate VS Code workspace folders to isolate rename and navigation.",
  );
  return lines.join("\n");
}

export function registerWorkspaceIndexStatusCommand(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand(SHOW_WORKSPACE_INDEX_STATUS_COMMAND, async () => {
      const uri = vscode.window.activeTextEditor?.document.uri;
      const status = workspaceIndexStatusForUri(uri);
      await vscode.window.showInformationMessage(formatWorkspaceIndexStatus(status), {
        modal: true,
      });
    }),
  );
}
