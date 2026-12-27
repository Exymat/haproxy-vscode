/** Holds active workspace indexes, generation counters, and capped-folder state. */
import * as vscode from "vscode";

import {
  GLOBAL_WORKSPACE_FOLDER_KEY,
  workspaceFolderForUri as workspaceFolderForUriImpl,
  workspaceFolderKey as workspaceFolderKeyImpl,
} from "./workspaceDiscovery";
import {
  WorkspaceDocumentSymbols,
  WorkspaceIndexChangeEvent,
  WorkspaceSymbolIndex,
  WorkspaceSymbolSettings,
} from "./workspaceTypes";
import { workspaceUriKey as workspaceUriKeyImpl } from "../core/uriKey";

const workspaceFolderForUri = workspaceFolderForUriImpl;
const workspaceFolderKey = workspaceFolderKeyImpl;
const workspaceUriKey = workspaceUriKeyImpl;

let activeWorkspaceIndexes = new Map<string, WorkspaceSymbolIndex>();
let activeGeneration = 0;
let contentRevision = 0;
let onDidChangeWorkspaceIndex: ((event: WorkspaceIndexChangeEvent) => void) | undefined;
const notifiedCappedFolders = new Set<string>();
const cappedFolderKeys = new Set<string>();
const incompleteFolderKeys = new Set<string>();
const failedFolderReasons = new Map<string, string>();

export function getActiveGeneration(): number {
  return activeGeneration;
}

export function bumpActiveGeneration(): number {
  activeGeneration += 1;
  return activeGeneration;
}

export function bumpWorkspaceContentRevision(): number {
  contentRevision += 1;
  return contentRevision;
}

export function isStaleGeneration(generation: number): boolean {
  return generation !== activeGeneration;
}

export class StaleWorkspaceGenerationError extends Error {
  constructor() {
    super("Workspace symbol rebuild was superseded by a newer generation.");
    this.name = "StaleWorkspaceGenerationError";
  }
}

export function assertCurrentWorkspaceGeneration(generation: number): void {
  if (isStaleGeneration(generation)) {
    throw new StaleWorkspaceGenerationError();
  }
}

export function rethrowUnlessStaleWorkspaceGeneration(error: unknown): void {
  if (!(error instanceof StaleWorkspaceGenerationError)) {
    throw error;
  }
}

export function getActiveWorkspaceIndexes(): Map<string, WorkspaceSymbolIndex> {
  return activeWorkspaceIndexes;
}

export function setActiveWorkspaceIndexes(indexes: Map<string, WorkspaceSymbolIndex>): void {
  activeWorkspaceIndexes = indexes;
}

export function setWorkspaceIndexChangeListener(
  listener: ((event: WorkspaceIndexChangeEvent) => void) | undefined,
): void {
  onDidChangeWorkspaceIndex = listener;
}

export function clearNotifiedCappedFolders(): void {
  notifiedCappedFolders.clear();
}

export function clearCappedFolderKeys(): void {
  cappedFolderKeys.clear();
  incompleteFolderKeys.clear();
}

export function resetWorkspaceIndexState(): void {
  activeWorkspaceIndexes = new Map();
  clearCappedFolderKeys();
  clearNotifiedCappedFolders();
  failedFolderReasons.clear();
}

export function recordWorkspaceFolderFailure(folderKey: string, reason: string): void {
  failedFolderReasons.set(folderKey, reason);
}

export function clearWorkspaceFolderFailure(folderKey: string): void {
  failedFolderReasons.delete(folderKey);
}

export function workspaceFolderFailureReason(folderKey: string): string | undefined {
  return failedFolderReasons.get(folderKey);
}

export function isDocumentWorkspaceIndexCapped(document: vscode.TextDocument): boolean {
  return cappedFolderKeys.has(workspaceFolderKey(workspaceFolderForUri(document.uri)));
}

export function isDocumentWorkspaceIndexIncomplete(document: vscode.TextDocument): boolean {
  return incompleteFolderKeys.has(workspaceFolderKey(workspaceFolderForUri(document.uri)));
}

export function hasCappedWorkspaceFolders(): boolean {
  return cappedFolderKeys.size > 0;
}

function notifyWorkspaceIndexCapped(): void {
  void vscode.window
    .showWarningMessage(
      "HAProxy workspace symbol index exceeded limits; cross-file navigation, rename, and missing-reference checks are disabled for this folder. Increase haproxy.workspaceSymbols.maxFiles, haproxy.workspaceSymbols.maxTotalLines, haproxy.workspaceSymbols.maxFileBytes, or haproxy.workspaceSymbols.maxTotalBytes.",
      "Open Settings",
    )
    .then((choice) => {
      if (choice === "Open Settings") {
        void vscode.commands.executeCommand(
          "workbench.action.openSettings",
          "@id:haproxy.workspaceSymbols.maxFiles",
        );
      }
    });
}

function updateCappedFolderTracking(
  folderKey: string,
  previousIndex: WorkspaceSymbolIndex | undefined,
  newIndex: WorkspaceSymbolIndex,
): void {
  if (newIndex.capped) {
    cappedFolderKeys.add(folderKey);
    incompleteFolderKeys.delete(folderKey);
    if (!previousIndex?.capped && !notifiedCappedFolders.has(folderKey)) {
      notifiedCappedFolders.add(folderKey);
      notifyWorkspaceIndexCapped();
    }
    return;
  }
  cappedFolderKeys.delete(folderKey);
  if (newIndex.incomplete) {
    incompleteFolderKeys.add(folderKey);
  } else {
    incompleteFolderKeys.delete(folderKey);
  }
}

export function setFolderWorkspaceIndex(
  folderKey: string,
  newIndex: WorkspaceSymbolIndex,
  indexes: Map<string, WorkspaceSymbolIndex> = activeWorkspaceIndexes,
  previousIndexes?: Map<string, WorkspaceSymbolIndex>,
): void {
  const previousIndex = indexes.get(folderKey) ?? previousIndexes?.get(folderKey);
  if (indexes === activeWorkspaceIndexes) {
    updateCappedFolderTracking(folderKey, previousIndex, newIndex);
  }
  indexes.set(folderKey, newIndex);
}

export function rebuildCappedFolderKeys(indexes: Map<string, WorkspaceSymbolIndex>): void {
  cappedFolderKeys.clear();
  incompleteFolderKeys.clear();
  for (const [folderKey, index] of indexes) {
    if (index.capped) {
      cappedFolderKeys.add(folderKey);
      if (!notifiedCappedFolders.has(folderKey)) {
        notifiedCappedFolders.add(folderKey);
        notifyWorkspaceIndexCapped();
      }
    } else if (index.incomplete) {
      incompleteFolderKeys.add(folderKey);
    }
  }
}

export function limitExceeded(value: number, limit: number): boolean {
  return limit > 0 && value > limit;
}

export function documentSizeCapReason(
  totalLines: number,
  totalBytes: number,
  settings: WorkspaceSymbolSettings,
): "maxTotalLines" | "maxTotalBytes" | undefined {
  if (limitExceeded(totalLines, settings.maxTotalLines)) {
    return "maxTotalLines";
  }
  if (limitExceeded(totalBytes, settings.maxTotalBytes)) {
    return "maxTotalBytes";
  }
  return undefined;
}

export function fileLimitReached(count: number, limit: number): boolean {
  return limit > 0 && count >= limit;
}

export function notifyWorkspaceIndexChanged(event: WorkspaceIndexChangeEvent): void {
  onDidChangeWorkspaceIndex?.(event);
}

export function folderLabel(folder: vscode.WorkspaceFolder | undefined, folderKey: string): string {
  return (
    folder?.name ??
    folder?.uri.fsPath ??
    (folderKey === GLOBAL_WORKSPACE_FOLDER_KEY ? "global" : folderKey)
  );
}

export function workspaceEntryForDocument(
  document: vscode.TextDocument,
): WorkspaceDocumentSymbols | undefined {
  const folderKey = workspaceFolderKey(workspaceFolderForUri(document.uri));
  return activeWorkspaceIndexes.get(folderKey)?.documents.get(workspaceUriKey(document.uri));
}

export function getWorkspaceSymbolIndex(
  document?: vscode.TextDocument,
): WorkspaceSymbolIndex | null {
  if (document) {
    const index = activeWorkspaceIndexes.get(
      workspaceFolderKey(workspaceFolderForUri(document.uri)),
    );
    return index?.capped ? null : (index ?? null);
  }

  if (activeWorkspaceIndexes.size !== 1) {
    return null;
  }
  const [index] = activeWorkspaceIndexes.values();
  return index?.capped ? null : index;
}

export function getWorkspaceSymbolIndexes(): WorkspaceSymbolIndex[] {
  return [...activeWorkspaceIndexes.values()].filter((index) => !index.capped);
}
