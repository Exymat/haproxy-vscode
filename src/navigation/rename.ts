/** Implements prepareRename and rename edits for HAProxy symbols. */
import * as vscode from "vscode";

import { isEnvironmentVariableName } from "../core/environmentVariables";
import { isRuntimeVariableName } from "../core/runtimeVariables";
import { findInvalidNameChar } from "../diagnostics/nameValidation";
import { HaproxySchema } from "../schema/types";
import {
  findAllSites,
  findAllWorkspaceSites,
  findDefinitions,
  findSiteAtPosition,
  findWorkspaceDefinitions,
  getSymbolIndex,
  getWorkspaceSymbolIndex,
  isUriExcludedFromWorkspaceSymbols,
  isUriIncludedInWorkspaceSymbols,
  isWorkspaceIndexingActive,
  isWorkspaceRebuildPending,
  workspaceUriKey,
} from "../symbolIndex";
import { workspaceFolderForUri, workspaceFolderKey } from "../symbolIndex/workspaceDiscovery";
import {
  isDocumentWorkspaceIndexCapped,
  isDocumentWorkspaceIndexIncomplete,
  workspaceFolderFailureReason,
} from "../symbolIndex/workspaceState";
import { getExtensionSettings } from "../extension/settings";
import { generatedByTemplate, SymbolSite } from "../symbolIndex/types";
import { WorkspaceSymbolSite } from "../symbolIndex/workspace";
import { workspaceIndexHasStaleOpenDocument } from "../symbolIndex/workspaceDocuments";
import { lineTextsForDocument } from "../parser/parseIncremental";

function siteRange(site: SymbolSite): vscode.Range {
  return new vscode.Range(site.line, site.start, site.line, site.end);
}

function renamePlaceholder(site: SymbolSite): string {
  const rangeLength = site.end - site.start;
  if (
    rangeLength > 0 &&
    rangeLength < site.name.length &&
    site.name.endsWith(site.name.slice(-rangeLength))
  ) {
    return site.name.slice(-rangeLength);
  }
  return site.name;
}

function renameReplacement(site: SymbolSite, oldName: string, newName: string): string {
  const rangeLength = site.end - site.start;
  if (rangeLength === site.name.length || rangeLength === newName.length) {
    if (oldName.includes("/") && rangeLength < oldName.length) {
      const oldId = oldName.slice(oldName.lastIndexOf("/") + 1);
      const newId = newName.includes("/") ? newName.slice(newName.lastIndexOf("/") + 1) : newName;
      if (rangeLength === oldId.length) {
        return newId;
      }
    }
    return newName;
  }
  if (oldName.includes("/") && rangeLength < oldName.length) {
    const oldId = oldName.slice(oldName.lastIndexOf("/") + 1);
    const newId = newName.includes("/") ? newName.slice(newName.lastIndexOf("/") + 1) : newName;
    if (rangeLength === oldId.length) {
      return newId;
    }
  }
  return newName;
}

function resolveRenameSite(
  document: vscode.TextDocument,
  position: vscode.Position,
  schema: HaproxySchema,
  maxLines: number,
): { index: NonNullable<ReturnType<typeof getSymbolIndex>>; site: SymbolSite } | null {
  const index = getSymbolIndex(document, schema, maxLines);
  if (!index) {
    return null;
  }
  const site = findSiteAtPosition(index, position);
  if (!site) {
    return null;
  }
  if (
    site.kind === "server" &&
    site.role === "reference" &&
    generatedByTemplate(site, workspaceIndexForDocument(document)?.definitions ?? index.definitions)
  )
    return null;
  return { index, site };
}

function validateNewName(newName: string, kind: SymbolSite["kind"]): void {
  if (kind === "environment-variable") {
    if (!newName) {
      throw new Error("HAProxy environment variable names cannot be empty.");
    }
    if (!isEnvironmentVariableName(newName)) {
      throw new Error(
        "HAProxy environment variable names must start with a letter or underscore and contain only letters, digits, and underscores.",
      );
    }
    return;
  }

  if (kind === "variable") {
    if (!newName) {
      throw new Error("HAProxy variable names cannot be empty.");
    }
    if (!isRuntimeVariableName(newName)) {
      throw new Error(
        "HAProxy variable names must be identifiers, optionally scoped as scope.name (for example txn.foo).",
      );
    }
    return;
  }

  const invalid = findInvalidNameChar(newName);
  if (invalid !== null) {
    if (invalid === "") {
      throw new Error("HAProxy symbol names cannot be empty.");
    }
    throw new Error(`HAProxy symbol names cannot contain '${invalid}'.`);
  }
}

function siteEditKey(site: SymbolSite | WorkspaceSymbolSite): string {
  const uriKey = "uriKey" in site ? site.uriKey : "local";
  return [uriKey, site.line, site.start, site.end].join(":");
}

function workspaceIndexForDocument(document: vscode.TextDocument) {
  const workspaceIndex = getWorkspaceSymbolIndex(document);
  if (!workspaceIndex?.documents.has(workspaceUriKey(document.uri))) {
    return null;
  }
  return workspaceIndex;
}

const WORKSPACE_RENAME_RETRY =
  "Workspace symbols are updating. Try renaming again after the index refreshes.";

function workspaceRenameSettings() {
  const settings = getExtensionSettings();
  return {
    enabled: settings.workspaceSymbolsEnabled,
    include: settings.workspaceSymbolsInclude,
    exclude: settings.workspaceSymbolsExclude,
    roots: settings.workspaceSymbolsRoots,
    maxFiles: settings.workspaceSymbolsMaxFiles,
    maxTotalLines: settings.workspaceSymbolsMaxTotalLines,
    maxFileBytes: settings.workspaceSymbolsMaxFileBytes,
    maxTotalBytes: settings.workspaceSymbolsMaxTotalBytes,
    maxLineBytes: settings.workspaceSymbolsMaxLineBytes,
    debounceMs: settings.workspaceSymbolsDebounceMs,
  };
}

function assertWorkspaceRenameReady(document: vscode.TextDocument): void {
  if (!isWorkspaceIndexingActive()) {
    return;
  }
  const settings = workspaceRenameSettings();
  if (!settings.enabled) {
    return;
  }
  const folder = workspaceFolderForUri(document.uri);
  if (
    !isUriIncludedInWorkspaceSymbols(document.uri, settings, folder) ||
    isUriExcludedFromWorkspaceSymbols(document.uri, settings, folder)
  ) {
    return;
  }
  if (isWorkspaceRebuildPending(document)) {
    throw new Error(WORKSPACE_RENAME_RETRY);
  }
  if (isDocumentWorkspaceIndexCapped(document)) {
    throw new Error(
      "Workspace symbol index is capped. Rename is blocked until the folder fits the configured limits.",
    );
  }
  if (isDocumentWorkspaceIndexIncomplete(document)) {
    throw new Error(
      "Workspace symbol index skipped eligible files. Rename is blocked until those files are indexed. Increase the line or size limits and try again.",
    );
  }
  const folderKey = workspaceFolderKey(folder);
  if (workspaceFolderFailureReason(folderKey)) {
    throw new Error(
      "Workspace symbol index failed to build. Try renaming again after the index refreshes.",
    );
  }
  const workspaceIndex = getWorkspaceSymbolIndex(document);
  if (!workspaceIndex) {
    throw new Error(WORKSPACE_RENAME_RETRY);
  }
  if (!workspaceIndex.documents.has(workspaceUriKey(document.uri))) {
    throw new Error(WORKSPACE_RENAME_RETRY);
  }
}

export function prepareRename(
  document: vscode.TextDocument,
  position: vscode.Position,
  schema: HaproxySchema,
  maxLines: number,
): { range: vscode.Range; placeholder: string } | null {
  const resolved = resolveRenameSite(document, position, schema, maxLines);
  if (!resolved) {
    return null;
  }
  return {
    range: siteRange(resolved.site),
    placeholder: renamePlaceholder(resolved.site),
  };
}

export function provideRenameEdits(
  document: vscode.TextDocument,
  position: vscode.Position,
  newName: string,
  schema: HaproxySchema,
  maxLines: number,
): vscode.WorkspaceEdit | null {
  const resolved = resolveRenameSite(document, position, schema, maxLines);
  if (!resolved) {
    return null;
  }

  validateNewName(newName, resolved.site.kind);

  const { index, site } = resolved;
  const oldName = site.name;
  const unchangedName = oldName === newName;
  assertWorkspaceRenameReady(document);
  const workspaceIndex = workspaceIndexForDocument(document);
  if (
    workspaceIndex &&
    workspaceIndexHasStaleOpenDocument(workspaceIndex, document, lineTextsForDocument)
  ) {
    throw new Error(WORKSPACE_RENAME_RETRY);
  }

  if (!unchangedName) {
    if (workspaceIndex) {
      if (
        findWorkspaceDefinitions(
          workspaceIndex,
          site.kind,
          newName,
          site.scopeKey,
          site.proxyCapabilities,
        ).length > 0
      ) {
        throw new Error(`A ${site.kind} named '${newName}' already exists in this scope.`);
      }
    } else if (
      findDefinitions(index, site.kind, newName, site.scopeKey, site.proxyCapabilities).length > 0
    ) {
      throw new Error(`A ${site.kind} named '${newName}' already exists in this scope.`);
    }
  }

  const useWorkspaceRename = workspaceIndex !== null;
  let targets: Array<SymbolSite | WorkspaceSymbolSite>;

  if (useWorkspaceRename) {
    const oldDefinitions = findWorkspaceDefinitions(
      workspaceIndex,
      site.kind,
      oldName,
      site.scopeKey,
      site.proxyCapabilities,
    );
    if (oldDefinitions.length > 1) {
      throw new Error(
        `Cannot rename ${site.kind} '${oldName}' across workspace because ${oldDefinitions.length} definitions exist in this scope. Narrow haproxy.workspaceSymbols.include or disable workspace symbols.`,
      );
    }
    targets =
      oldDefinitions.length === 1
        ? findAllWorkspaceSites(
            workspaceIndex,
            site.kind,
            oldName,
            site.scopeKey,
            site.proxyCapabilities,
          )
        : findAllSites(index, site.kind, oldName, site.scopeKey, site.proxyCapabilities);
  } else {
    targets = findAllSites(index, site.kind, oldName, site.scopeKey, site.proxyCapabilities);
  }

  const edit = new vscode.WorkspaceEdit();
  const edited = new Set<string>();

  for (const target of targets) {
    const key = siteEditKey(target);
    if (edited.has(key)) {
      continue;
    }
    edited.add(key);
    const uri = "uri" in target ? target.uri : document.uri;
    edit.replace(uri, siteRange(target), renameReplacement(target, oldName, newName));
  }
  return edit;
}
