/** Discovers HAProxy files for workspace indexing with include, exclude, and size limits. */
import * as vscode from "vscode";

import { FolderRef, WorkspaceRebuildOptions, WorkspaceSymbolSettings } from "./workspaceTypes";
import { workspaceUriKey as workspaceUriKeyImpl } from "../core/uriKey";

const workspace = vscode.workspace;
const workspaceUriKey = workspaceUriKeyImpl;

export const GLOBAL_WORKSPACE_FOLDER_KEY = "<global>";

interface DiscoveryCacheEntry {
  settingsKey: string;
  result: WorkspaceDiscoveryResult;
}

const discoveryCache = new Map<string, DiscoveryCacheEntry>();
const discoveryRequests = new Map<string, symbol>();

export interface WorkspaceDiscoveryResult {
  uris: vscode.Uri[];
  capped: boolean;
}

export function workspaceFolderKey(folder: vscode.WorkspaceFolder | undefined): string {
  return folder ? workspaceUriKey(folder.uri) : GLOBAL_WORKSPACE_FOLDER_KEY;
}

export function workspaceFolderForUri(uri: vscode.Uri): vscode.WorkspaceFolder | undefined {
  return workspace.getWorkspaceFolder?.(uri);
}

function configuredWorkspaceFolders(): FolderRef[] {
  const folders = workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    return [];
  }
  return folders.map((folder) => ({ folder, folderKey: workspaceFolderKey(folder) }));
}

export function indexedWorkspaceFolders(_activeFolderKeys: Iterable<string> = []): FolderRef[] {
  const configured = configuredWorkspaceFolders();
  if (configured.length > 0) {
    return configured;
  }
  return [{ folder: undefined, folderKey: GLOBAL_WORKSPACE_FOLDER_KEY }];
}

function folderRefForDocument(document: vscode.TextDocument): FolderRef {
  const folder = workspaceFolderForUri(document.uri);
  return { folder, folderKey: workspaceFolderKey(folder) };
}

function folderRefForUri(uri: vscode.Uri): FolderRef {
  const folder = workspaceFolderForUri(uri);
  return { folder, folderKey: workspaceFolderKey(folder) };
}

export function targetFolderRefs(
  options: WorkspaceRebuildOptions,
  activeFolderKeys: Iterable<string>,
): FolderRef[] {
  if (options.document) {
    return [folderRefForDocument(options.document)];
  }
  if (options.uri) {
    return [folderRefForUri(options.uri)];
  }
  return indexedWorkspaceFolders(activeFolderKeys);
}

function discoverySettingsKey(settings: WorkspaceSymbolSettings, folderKey: string): string {
  return JSON.stringify({
    folderKey,
    include: settings.include,
    exclude: settings.exclude,
    roots: settings.roots,
    maxFiles: Number.isFinite(settings.maxFiles) ? settings.maxFiles : 0,
  });
}

export function invalidateDiscoveryCache(folderKey?: string): void {
  if (folderKey !== undefined) {
    discoveryCache.delete(folderKey);
    discoveryRequests.delete(folderKey);
  } else {
    discoveryCache.clear();
    discoveryRequests.clear();
  }
}

/** Git revisions and untitled buffers are not files in the workspace graph. */
export function isWorkspaceSymbolUri(uri: vscode.Uri): boolean {
  const scheme = uri.scheme ?? uri.toString().split(":")[0];
  if (scheme === "git" || scheme === "untitled") {
    return false;
  }
  const folder = workspaceFolderForUri(uri);
  return !workspace.workspaceFolders?.length || folder !== undefined;
}

function excludePattern(settings: WorkspaceSymbolSettings): string | undefined {
  if (settings.exclude.length === 0) {
    return undefined;
  }
  const expanded = settings.exclude.flatMap((pattern) => expandBracePattern(pattern));
  return expanded.length === 1 ? expanded[0] : `{${expanded.join(",")}}`;
}

function relativePattern(
  folder: vscode.WorkspaceFolder | undefined,
  pattern: string,
): vscode.GlobPattern {
  return folder ? new vscode.RelativePattern(folder, pattern) : pattern;
}

function normalizeRootPath(root: string): string {
  return root.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
}

export function effectiveWorkspaceSymbolIncludePatterns(
  settings: WorkspaceSymbolSettings,
): string[] {
  if (!settings.roots.length) {
    return settings.include;
  }
  const patterns: string[] = [];
  for (const root of settings.roots) {
    const normalized = normalizeRootPath(root);
    if (!normalized) {
      continue;
    }
    for (const include of settings.include) {
      patterns.push(`${normalized}/${include}`);
    }
  }
  return patterns.length > 0 ? patterns : settings.include;
}

function uriUnderConfiguredRoots(
  uri: vscode.Uri,
  settings: WorkspaceSymbolSettings,
  folder: vscode.WorkspaceFolder | undefined,
): boolean {
  if (!settings.roots.length) {
    return true;
  }
  const rel = relativePathForUri(uri, folder);
  if (rel === null) {
    return false;
  }
  const normalized = rel.replace(/\\/g, "/");
  const caseInsensitive = isCaseInsensitivePath(uri, folder);
  return settings.roots.some((root) => {
    const normalizedRoot = normalizeRootPath(root);
    if (!normalizedRoot) {
      return true;
    }
    if (caseInsensitive) {
      const lower = normalized.toLowerCase();
      const rootLower = normalizedRoot.toLowerCase();
      return lower === rootLower || lower.startsWith(`${rootLower}/`);
    }
    return normalized === normalizedRoot || normalized.startsWith(`${normalizedRoot}/`);
  });
}

function maxDiscoveryResults(settings: WorkspaceSymbolSettings): number | undefined {
  return Number.isFinite(settings.maxFiles) && settings.maxFiles > 0
    ? settings.maxFiles + 1
    : undefined;
}

async function findWorkspaceFiles(
  include: vscode.GlobPattern,
  exclude: vscode.GlobPattern | undefined,
  maxResults: number | undefined,
): Promise<vscode.Uri[]> {
  if (maxResults === undefined) {
    return workspace.findFiles(include, exclude);
  }
  return workspace.findFiles(include, exclude, maxResults);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

function escapeRegExpCharacterClass(value: string): string {
  return value.replace(/[[\]\\^]/g, "\\$&");
}

function literalGlobBracket(pattern: string, openIndex: number, closeIndex: number): string {
  return escapeRegExp(pattern.slice(openIndex, closeIndex + 1));
}

function globBracketClassToRegExpSource(
  pattern: string,
  openIndex: number,
): { source: string; closeIndex: number } | undefined {
  const closeIndex = pattern.indexOf("]", openIndex + 1);
  if (closeIndex === -1) {
    return undefined;
  }

  const body = pattern.slice(openIndex + 1, closeIndex);
  const negated = body.startsWith("!");
  const classBody = negated ? body.slice(1) : body;
  if (classBody.length === 0) {
    return { source: literalGlobBracket(pattern, openIndex, closeIndex), closeIndex };
  }

  const escapedClassBody = escapeRegExpCharacterClass(classBody);
  const source = `(?!/)${negated ? `[^${escapedClassBody}]` : `[${escapedClassBody}]`}`;
  try {
    new RegExp(source);
  } catch {
    return { source: literalGlobBracket(pattern, openIndex, closeIndex), closeIndex };
  }
  return { source, closeIndex };
}

const globRegexpCache = new Map<string, RegExp>();

function globPatternToRegExp(pattern: string, caseInsensitive: boolean): RegExp {
  const cacheKey = `${caseInsensitive ? "i" : ""}\0${pattern}`;
  const cached = globRegexpCache.get(cacheKey);
  if (cached) {
    return cached;
  }
  const normalized = pattern.replace(/\\/g, "/");
  let source = "";
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (ch === "*") {
      const next = normalized[i + 1];
      if (next === "*") {
        const after = normalized[i + 2];
        if (after === "/") {
          source += "(?:.*/)?";
          i += 2;
        } else {
          source += ".*";
          i += 1;
        }
        continue;
      }
      source += "[^/]*";
      continue;
    }
    if (ch === "?") {
      source += "[^/]";
      continue;
    }
    if (ch === "[") {
      const bracket = globBracketClassToRegExpSource(normalized, i);
      if (bracket) {
        source += bracket.source;
        i = bracket.closeIndex;
        continue;
      }
    }
    source += escapeRegExp(ch);
  }
  const regexp = new RegExp(`^${source}$`, caseInsensitive ? "i" : "");
  if (globRegexpCache.size >= 256) {
    const oldest = globRegexpCache.keys().next().value;
    if (oldest !== undefined) {
      globRegexpCache.delete(oldest);
    }
  }
  globRegexpCache.set(cacheKey, regexp);
  return regexp;
}

function expandBracePattern(pattern: string): string[] {
  const openIndex = pattern.indexOf("{");
  if (openIndex === -1) {
    return [pattern];
  }
  let depth = 0;
  let closeIndex = -1;
  for (let i = openIndex; i < pattern.length; i += 1) {
    const ch = pattern[i];
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        closeIndex = i;
        break;
      }
    }
  }
  if (closeIndex === -1) {
    return [pattern];
  }

  const body = pattern.slice(openIndex + 1, closeIndex);
  const alternatives: string[] = [];
  let start = 0;
  depth = 0;
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      alternatives.push(body.slice(start, i));
      start = i + 1;
    }
  }
  if (alternatives.length === 0) {
    return [pattern];
  }
  alternatives.push(body.slice(start));

  const prefix = pattern.slice(0, openIndex);
  const suffix = pattern.slice(closeIndex + 1);
  return alternatives.flatMap((alternative) =>
    expandBracePattern(`${prefix}${alternative}${suffix}`),
  );
}

function globMatches(pattern: string, value: string, caseInsensitive: boolean): boolean {
  const normalized = value.replace(/\\/g, "/");
  return expandBracePattern(pattern).some((part) =>
    globPatternToRegExp(part, caseInsensitive).test(normalized),
  );
}

function looksLikeWindowsPath(value: string): boolean {
  return (
    /^[a-zA-Z]:[\\/]/.test(value) || /^file:\/\/\/[a-zA-Z]:\//.test(value) || /^\\\\/.test(value)
  );
}

function normalizeComparablePath(value: string): string {
  let path = value.replace(/\\/g, "/");
  path = path.replace(/^file:\/\//i, "");
  if (/^\/[a-zA-Z]:\//.test(path)) {
    path = path.slice(1);
  }
  return path;
}

function relativePathForUri(
  uri: vscode.Uri,
  folder: vscode.WorkspaceFolder | undefined,
): string | null {
  const fsPath = uri.fsPath;
  if (!fsPath) {
    return null;
  }
  const normalized = normalizeComparablePath(fsPath);
  if (!folder) {
    return normalized;
  }
  const base = normalizeComparablePath(folder.uri.fsPath ?? folder.uri.toString());
  const lower = normalized.toLowerCase();
  const baseLower = base.toLowerCase();
  if (lower === baseLower) {
    return "";
  }
  if (!lower.startsWith(`${baseLower}/`)) {
    return null;
  }
  return normalized.slice(base.length + 1);
}

function isCaseInsensitivePath(
  uri: vscode.Uri,
  folder: vscode.WorkspaceFolder | undefined,
): boolean {
  const uriPath = normalizeComparablePath(uri.fsPath || uri.toString());
  const folderPath = folder
    ? normalizeComparablePath(folder.uri.fsPath ?? folder.uri.toString())
    : "";
  return looksLikeWindowsPath(uriPath) || looksLikeWindowsPath(folderPath);
}

export function isUriExcludedFromWorkspaceSymbols(
  uri: vscode.Uri,
  settings: WorkspaceSymbolSettings,
  folder?: vscode.WorkspaceFolder,
): boolean {
  if (settings.exclude.length === 0) {
    return false;
  }
  const rel = relativePathForUri(uri, folder);
  if (rel === null) {
    return false;
  }
  const caseInsensitive = isCaseInsensitivePath(uri, folder);
  return settings.exclude.some((pattern) => globMatches(pattern, rel, caseInsensitive));
}

export function isUriIncludedInWorkspaceSymbols(
  uri: vscode.Uri,
  settings: WorkspaceSymbolSettings,
  folder?: vscode.WorkspaceFolder,
): boolean {
  if (!uriUnderConfiguredRoots(uri, settings, folder)) {
    return false;
  }
  const rel = relativePathForUri(uri, folder);
  if (rel === null) {
    return false;
  }
  const caseInsensitive = isCaseInsensitivePath(uri, folder);
  return effectiveWorkspaceSymbolIncludePatterns(settings).some((pattern) =>
    globMatches(pattern, rel, caseInsensitive),
  );
}

async function discoverUris(
  settings: WorkspaceSymbolSettings,
  folder: vscode.WorkspaceFolder | undefined,
): Promise<WorkspaceDiscoveryResult> {
  const discovered = new Map<string, vscode.Uri>();
  const exclude = excludePattern(settings);
  const maxResults = maxDiscoveryResults(settings);
  const expectedFolderKey = folder ? workspaceFolderKey(folder) : undefined;
  const includePatterns = effectiveWorkspaceSymbolIncludePatterns(settings);
  const isOwned = (uri: vscode.Uri): boolean =>
    (expectedFolderKey === undefined ||
      workspaceFolderKey(workspaceFolderForUri(uri)) === expectedFolderKey) &&
    uriUnderConfiguredRoots(uri, settings, folder);
  const found = await Promise.all(
    includePatterns.map(async (include) => {
      const includeGlob = relativePattern(folder, include);
      const excludeGlob = exclude ? relativePattern(folder, exclude) : undefined;
      let limit = maxResults;
      for (;;) {
        const uris = await findWorkspaceFiles(includeGlob, excludeGlob, limit);
        const owned = uris.filter(isOwned);
        if (
          maxResults === undefined ||
          limit === undefined ||
          uris.length < limit ||
          owned.length >= maxResults
        ) {
          return owned;
        }
        // A nested root can consume the whole result limit before ownership filtering.
        limit *= 2;
      }
    }),
  );
  for (const uris of found) {
    for (const uri of uris) {
      discovered.set(workspaceUriKey(uri), uri);
      if (maxResults !== undefined && discovered.size >= maxResults) {
        return { uris: [...discovered.values()], capped: true };
      }
    }
  }
  return { uris: [...discovered.values()], capped: false };
}

export async function getDiscoveryResult(
  settings: WorkspaceSymbolSettings,
  folder: vscode.WorkspaceFolder | undefined,
  folderKey: string,
  forceRediscover: boolean,
): Promise<WorkspaceDiscoveryResult> {
  const settingsKey = discoverySettingsKey(settings, folderKey);
  const cached = discoveryCache.get(folderKey);
  if (!forceRediscover && cached && cached.settingsKey === settingsKey) {
    return cached.result;
  }
  const request = Symbol();
  discoveryRequests.set(folderKey, request);
  try {
    const result = await discoverUris(settings, folder);
    if (discoveryRequests.get(folderKey) === request) {
      discoveryCache.set(folderKey, { settingsKey, result });
    }
    return result;
  } finally {
    if (discoveryRequests.get(folderKey) === request) {
      discoveryRequests.delete(folderKey);
    }
  }
}

export async function getDiscoveredUris(
  settings: WorkspaceSymbolSettings,
  folder: vscode.WorkspaceFolder | undefined,
  folderKey: string,
  forceRediscover: boolean,
): Promise<vscode.Uri[]> {
  return (await getDiscoveryResult(settings, folder, folderKey, forceRediscover)).uris;
}
