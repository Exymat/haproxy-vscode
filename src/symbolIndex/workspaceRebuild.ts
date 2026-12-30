/** Schedules and runs workspace symbol-index rebuilds on document and workspace changes. */
import * as vscode from "vscode";

import { isHaproxyLanguageId } from "../extension/grammar";
import {
  logWorkspaceIndexDisabled,
  logWorkspaceIndexSchemaLoadFailed,
} from "../extension/outputChannel";
import { HaproxySchema } from "../schema/types";
import { lineTextsForDocument } from "../parser/parseIncremental";

import { buildFolderWorkspaceIndex, isBlockingSkipReason } from "./workspaceFolderBuild";
import { sameSymbolGraph } from "./utils";
import {
  aggregateDocuments,
  createOpenDocumentEntry,
  loadDiskEntry,
  sameLineTexts,
  WorkspaceEntryLoadResult,
  WorkspaceIndexByteLimits,
} from "./workspaceDocuments";
import {
  invalidateDiscoveryCache,
  isWorkspaceSymbolUri,
  isUriIncludedInWorkspaceSymbols,
  isUriExcludedFromWorkspaceSymbols,
  targetFolderRefs,
  workspaceFolderForUri,
  workspaceFolderKey,
} from "./workspaceDiscovery";
import {
  assertCurrentWorkspaceGeneration,
  bumpActiveGeneration,
  folderLabel,
  getActiveGeneration,
  getActiveWorkspaceIndexes,
  documentSizeCapReason,
  notifyWorkspaceIndexChanged,
  rebuildCappedFolderKeys,
  rethrowUnlessStaleWorkspaceGeneration,
  resetWorkspaceIndexState,
  setActiveWorkspaceIndexes,
  clearWorkspaceFolderFailure,
  recordWorkspaceFolderFailure,
  setFolderWorkspaceIndex,
  setWorkspaceIndexChangeListener,
} from "./workspaceState";
import {
  WorkspaceDocumentSymbols,
  WorkspaceIndexChangeEvent,
  WorkspaceRebuildOptions,
  WorkspaceRebuildScope,
  WorkspaceSymbolIndex,
  WorkspaceSymbolSettings,
} from "./workspaceTypes";
import { workspaceUriKey } from "./workspaceUri";

export type WorkspaceSchemaSource =
  | HaproxySchema
  | ((folder: vscode.WorkspaceFolder | undefined, uri?: vscode.Uri) => Promise<HaproxySchema>);

type ResolvedSchemaSource = (
  folder: vscode.WorkspaceFolder | undefined,
  uri?: vscode.Uri,
) => Promise<HaproxySchema>;

function normalizeSchemaSource(source: WorkspaceSchemaSource): ResolvedSchemaSource {
  if (typeof source === "function") {
    return source;
  }
  return () => Promise.resolve(source);
}

let rebuildTimer: NodeJS.Timeout | undefined;
let activeSettings: WorkspaceSymbolSettings | null = null;
let activeSchemaSource: WorkspaceSchemaSource | null = null;
let activeMaxLines = 0;

type ActiveWorkspaceRebuildScope = Exclude<WorkspaceRebuildScope, "none">;
type ResolvedWorkspaceRebuildOptions = Omit<WorkspaceRebuildOptions, "scope"> & {
  scope: ActiveWorkspaceRebuildScope;
};

interface PendingFolderTarget {
  forceRediscover: boolean;
  uri?: vscode.Uri;
}

interface IncrementalTarget {
  uri: vscode.Uri;
  document?: vscode.TextDocument;
}

interface PendingRebuild {
  folderTargets: Map<string, PendingFolderTarget>;
  incrementalTargets: Map<string, IncrementalTarget>;
}

function createEmptyPendingRebuild(): PendingRebuild {
  return { folderTargets: new Map(), incrementalTargets: new Map() };
}

let pendingRebuild = createEmptyPendingRebuild();
let inFlightRebuild: PendingRebuild | null = null;
let inFlightPromise: Promise<void> | null = null;
let rebuildRequest = 0;

function removeIncrementalTargetsInFolder(
  incrementalTargets: Map<string, IncrementalTarget>,
  folderKey: string,
): void {
  for (const [uriKey, document] of incrementalTargets) {
    if (workspaceFolderKey(workspaceFolderForUri(document.uri)) === folderKey) {
      incrementalTargets.delete(uriKey);
    }
  }
}

function mergePendingRebuild(
  current: PendingRebuild,
  options: ResolvedWorkspaceRebuildOptions,
): PendingRebuild {
  const { scope } = options;

  const next: PendingRebuild = {
    folderTargets: new Map(current.folderTargets),
    incrementalTargets: new Map(current.incrementalTargets),
  };

  if (scope === "incremental") {
    const uri = options.document?.uri ?? options.uri;
    if (uri) {
      next.incrementalTargets.set(workspaceUriKey(uri), { uri, document: options.document });
    }
    return next;
  }
  // Expand workspace requests here so each root retains its strongest pending scope.
  for (const { folder, folderKey } of targetFolderRefs(options, [])) {
    const forceRediscover = scope === "full";
    if (forceRediscover) {
      removeIncrementalTargetsInFolder(next.incrementalTargets, folderKey);
    }
    const existing = next.folderTargets.get(folderKey);
    next.folderTargets.set(folderKey, {
      forceRediscover: forceRediscover || (existing?.forceRediscover ?? false),
      uri: folder?.uri,
    });
  }
  return next;
}

function mergePendingRebuilds(current: PendingRebuild, incoming: PendingRebuild): PendingRebuild {
  const next: PendingRebuild = {
    folderTargets: new Map(current.folderTargets),
    incrementalTargets: new Map(current.incrementalTargets),
  };
  for (const [folderKey, target] of incoming.folderTargets) {
    if (target.forceRediscover) {
      removeIncrementalTargetsInFolder(next.incrementalTargets, folderKey);
    }
    const previous = next.folderTargets.get(folderKey);
    next.folderTargets.set(folderKey, {
      uri: target.uri,
      forceRediscover: target.forceRediscover || (previous?.forceRediscover ?? false),
    });
  }
  for (const [uriKey, document] of incoming.incrementalTargets) {
    const folderKey = workspaceFolderKey(workspaceFolderForUri(document.uri));
    if (!next.folderTargets.get(folderKey)?.forceRediscover) {
      next.incrementalTargets.set(uriKey, document);
    }
  }
  return next;
}

function pendingFolderKeys(pending: PendingRebuild): Set<string> {
  return new Set([
    ...pending.folderTargets.keys(),
    ...[...pending.incrementalTargets.values()].map((document) =>
      workspaceFolderKey(workspaceFolderForUri(document.uri)),
    ),
  ]);
}

async function flushPendingRebuild(
  resolveSchema: ResolvedSchemaSource,
  settings: WorkspaceSymbolSettings,
  maxLines: number,
  generation: number,
  pending: PendingRebuild,
): Promise<void> {
  const batches = new Map<string, IncrementalTarget[]>();
  for (const target of pending.incrementalTargets.values()) {
    const folderKey = workspaceFolderKey(workspaceFolderForUri(target.uri));
    const batch = batches.get(folderKey) ?? [];
    batch.push(target);
    batches.set(folderKey, batch);
  }
  for (const batch of batches.values()) {
    assertCurrentWorkspaceGeneration(generation);
    const graphChanged = await updateFolderDocuments(
      batch,
      resolveSchema,
      settings,
      maxLines,
      generation,
    );
    assertCurrentWorkspaceGeneration(generation);
    for (const target of batch) {
      pending.incrementalTargets.delete(workspaceUriKey(target.uri));
    }
    if (graphChanged) {
      notifyWorkspaceIndexChanged({
        scope: batch.length === 1 && batch[0].document ? "incremental" : "content",
        document: batch[0].document,
        uri: batch[0].uri,
      });
    }
  }

  for (const [folderKey, target] of pending.folderTargets) {
    if (target.uri && !isWorkspaceSymbolUri(target.uri)) {
      pending.folderTargets.delete(folderKey);
      continue;
    }
    assertCurrentWorkspaceGeneration(generation);
    await rebuildWorkspaceIndexes(resolveSchema, settings, maxLines, generation, {
      scope: target.forceRediscover ? "full" : "content",
      uri: target.uri,
    });
    assertCurrentWorkspaceGeneration(generation);
    // Retire published work before another request can supersede this batch.
    pending.folderTargets.delete(folderKey);
  }
}

export function resolveWorkspaceRebuildScopeOnOpen(
  document: vscode.TextDocument,
): WorkspaceRebuildScope {
  if (!isHaproxyLanguageId(document.languageId) || !isWorkspaceSymbolUri(document.uri)) {
    return "none";
  }

  const folderKey = workspaceFolderKey(workspaceFolderForUri(document.uri));
  const folderIndex = getActiveWorkspaceIndexes().get(folderKey);
  if (folderIndex?.capped) {
    return "none";
  }
  if (!folderIndex) {
    return "full";
  }

  const uriKey = workspaceUriKey(document.uri);
  const entry = folderIndex.documents.get(uriKey);
  if (!entry) {
    return folderIndex.skipped?.has(uriKey) ? "incremental" : "full";
  }

  if (sameLineTexts(entry.lineTexts, lineTextsForDocument(document))) {
    return "none";
  }

  return "incremental";
}

export function isWorkspaceIndexingActive(): boolean {
  return activeSettings?.enabled === true;
}

export function activeWorkspaceSymbolSettings(): WorkspaceSymbolSettings | null {
  return activeSettings;
}

export function isWorkspaceRebuildPending(document?: vscode.TextDocument): boolean {
  const keys = pendingFolderKeys(pendingRebuild);
  if (inFlightRebuild) {
    for (const key of pendingFolderKeys(inFlightRebuild)) {
      keys.add(key);
    }
  }
  return document
    ? keys.has(workspaceFolderKey(workspaceFolderForUri(document.uri)))
    : keys.size > 0;
}

async function updateFolderDocuments(
  targets: readonly IncrementalTarget[],
  resolveSchema: ResolvedSchemaSource,
  settings: WorkspaceSymbolSettings,
  maxLines: number,
  generation: number,
): Promise<boolean> {
  const uri = targets[0].uri;
  const folder = workspaceFolderForUri(uri);
  const folderKey = workspaceFolderKey(folder);
  const existing = getActiveWorkspaceIndexes().get(folderKey);
  const missingEntry = targets.some(
    (target) =>
      !existing?.documents.has(workspaceUriKey(target.uri)) &&
      !existing?.skipped?.has(workspaceUriKey(target.uri)),
  );
  if (!settings.enabled || !existing || missingEntry) {
    if (settings.enabled && existing?.capped && targets.every((target) => target.document)) {
      return false;
    }
    await rebuildWorkspaceIndexes(resolveSchema, settings, maxLines, generation, {
      scope: existing && !existing.capped ? "full" : "content",
      uri,
    });
    return false;
  }

  try {
    await resolveSchema(folder, uri);
  } catch (error) {
    assertCurrentWorkspaceGeneration(generation);
    logWorkspaceIndexSchemaLoadFailed(folderLabel(folder, folderKey), "incremental", error);
    const indexes = getActiveWorkspaceIndexes();
    indexes.delete(folderKey);
    recordWorkspaceFolderFailure(folderKey, "schema-load-failed");
    rebuildCappedFolderKeys(indexes);
    return true;
  }
  assertCurrentWorkspaceGeneration(generation);
  const { documents, totalLines, totalBytes, graphChanged, documentsChanged, skipped } =
    await stageFolderDocumentUpdates(
      existing,
      targets,
      settings,
      maxLines,
      generation,
      folder,
      resolveSchema,
    );
  assertCurrentWorkspaceGeneration(generation);
  if (!documentsChanged) {
    return false;
  }
  const capReason =
    documentSizeCapReason(totalLines, totalBytes, settings) ??
    (settings.maxFiles > 0 && documents.size > settings.maxFiles ? "maxFiles" : undefined);
  if (capReason) {
    setFolderWorkspaceIndex(folderKey, {
      ...aggregateDocuments(generation, true, new Map()),
      capReason,
    });
    return true;
  }
  const incomplete = skipped.size > 0;
  const changed = graphChanged || incomplete !== existing.incomplete;
  const index = changed
    ? aggregateDocuments(generation, false, documents, incomplete)
    : { ...existing, documents, totalLines, totalBytes, incomplete };
  index.skipped = skipped;
  setFolderWorkspaceIndex(folderKey, index);
  return changed;
}

async function loadIncrementalTarget(
  target: IncrementalTarget,
  folder: vscode.WorkspaceFolder | undefined,
  resolveSchema: ResolvedSchemaSource,
  maxLines: number,
  previous: WorkspaceDocumentSymbols | undefined,
  byteLimits: WorkspaceIndexByteLimits,
): Promise<WorkspaceEntryLoadResult> {
  let schema: HaproxySchema;
  try {
    schema = await resolveSchema(folder, target.uri);
  } catch {
    return { entry: null, skipReason: "schema-load-failed" };
  }
  return target.document && !target.document.isClosed
    ? createOpenDocumentEntry(target.document, schema, maxLines, previous, byteLimits)
    : loadDiskEntry(target.uri, schema, maxLines, previous, byteLimits);
}

async function stageFolderDocumentUpdates(
  existing: WorkspaceSymbolIndex,
  targets: readonly IncrementalTarget[],
  settings: WorkspaceSymbolSettings,
  maxLines: number,
  generation: number,
  folder: vscode.WorkspaceFolder | undefined,
  resolveSchema: ResolvedSchemaSource,
) {
  const byteLimits = { maxFileBytes: settings.maxFileBytes, maxLineBytes: settings.maxLineBytes };
  const documents = new Map(existing.documents);
  let totalLines = existing.totalLines;
  let totalBytes = existing.totalBytes;
  let graphChanged = false;
  let documentsChanged = false;
  const skipped = new Map(existing.skipped);
  for (const target of targets) {
    const key = workspaceUriKey(target.uri);
    const previous = existing.documents.get(key);
    const { entry, skipReason } = await loadIncrementalTarget(
      target,
      folder,
      resolveSchema,
      maxLines,
      previous,
      byteLimits,
    );
    assertCurrentWorkspaceGeneration(generation);
    documentsChanged ||= previous !== (entry ?? undefined) || skipped.get(key) !== skipReason;
    if (isBlockingSkipReason(skipReason)) skipped.set(key, skipReason);
    else skipped.delete(key);
    totalLines += (entry?.lineCount ?? 0) - (previous?.lineCount ?? 0);
    totalBytes += (entry?.byteLength ?? 0) - (previous?.byteLength ?? 0);
    if (entry) {
      documents.set(key, entry);
    } else {
      documents.delete(key);
    }
    graphChanged ||=
      previous && entry ? !sameWorkspaceInputs(previous, entry) : !!previous !== !!entry;
  }
  return { documents, totalLines, totalBytes, graphChanged, documentsChanged, skipped };
}

// Refresh dependent editors even when only inherited values changed.
function sameWorkspaceInputs(
  left: WorkspaceDocumentSymbols,
  right: WorkspaceDocumentSymbols,
): boolean {
  return (
    left.defaultsFingerprint === right.defaultsFingerprint &&
    left.localpeer === right.localpeer &&
    sameSymbolGraph(left.index, right.index)
  );
}

function sameWorkspaceGraph(
  previous: WorkspaceSymbolIndex | undefined,
  next: WorkspaceSymbolIndex,
): boolean {
  if (
    !previous ||
    previous.capped !== next.capped ||
    previous.incomplete !== next.incomplete ||
    previous.documents.size !== next.documents.size
  ) {
    return false;
  }
  for (const [key, entry] of next.documents) {
    const oldEntry = previous.documents.get(key);
    if (!oldEntry || !sameWorkspaceInputs(oldEntry, entry)) {
      return false;
    }
  }
  return true;
}

function retainConfiguredFolderIndexes(indexes: Map<string, WorkspaceSymbolIndex>): void {
  // Another root may have been removed while a build awaited disk I/O.
  const currentKeys = new Set(targetFolderRefs({}, []).map((ref) => ref.folderKey));
  for (const key of indexes.keys()) {
    if (!currentKeys.has(key)) {
      indexes.delete(key);
    }
  }
}

async function rebuildWorkspaceIndexes(
  resolveSchema: ResolvedSchemaSource,
  settings: WorkspaceSymbolSettings,
  maxLines: number,
  generation: number,
  options: ResolvedWorkspaceRebuildOptions,
): Promise<boolean> {
  if (!settings.enabled) {
    if (generation === getActiveGeneration()) {
      resetWorkspaceIndexState();
      invalidateDiscoveryCache();
      logWorkspaceIndexDisabled();
      notifyWorkspaceIndexChanged({ scope: options.scope, document: options.document });
    }
    return true;
  }

  const { scope } = options;
  const forceRediscover = scope === "full";
  if (forceRediscover) {
    const uri = options.document?.uri ?? options.uri;
    invalidateDiscoveryCache(uri ? workspaceFolderKey(workspaceFolderForUri(uri)) : undefined);
  }

  const activeWorkspaceIndexes = getActiveWorkspaceIndexes();
  const folderRefs = targetFolderRefs(options, activeWorkspaceIndexes.keys());
  const foldersToRebuild = new Set(folderRefs.map((ref) => ref.folderKey));
  const nextIndexes = new Map<string, WorkspaceSymbolIndex>();
  const workspaceWide = !options.document && !options.uri;

  for (const [folderKey, index] of activeWorkspaceIndexes) {
    if (!foldersToRebuild.has(folderKey) && !workspaceWide) {
      nextIndexes.set(folderKey, index);
    }
  }

  let graphChanged = false;
  for (const { folder, folderKey } of folderRefs) {
    let schema: HaproxySchema;
    try {
      schema = await resolveSchema(folder, folder?.uri);
    } catch (error) {
      assertCurrentWorkspaceGeneration(generation);
      logWorkspaceIndexSchemaLoadFailed(folderLabel(folder, folderKey), scope, error);
      recordWorkspaceFolderFailure(folderKey, "schema-load-failed");
      graphChanged = true;
      continue;
    }
    assertCurrentWorkspaceGeneration(generation);
    const previousIndex = activeWorkspaceIndexes.get(folderKey);
    const previousDocuments =
      previousIndex?.documents ?? new Map<string, WorkspaceDocumentSymbols>();
    const index = await buildFolderWorkspaceIndex(
      folder,
      folderKey,
      schema,
      settings,
      maxLines,
      generation,
      forceRediscover,
      previousDocuments,
      scope,
      (uri) => resolveSchema(folder, uri),
      previousIndex,
    );
    clearWorkspaceFolderFailure(folderKey);
    assertCurrentWorkspaceGeneration(generation);
    const previous = activeWorkspaceIndexes.get(folderKey);
    if (sameWorkspaceGraph(previous, index) && previous) {
      index.revision = previous.revision;
      index.generation = previous.generation;
    } else {
      graphChanged = true;
    }
    setFolderWorkspaceIndex(folderKey, index, nextIndexes, activeWorkspaceIndexes);
  }

  assertCurrentWorkspaceGeneration(generation);
  retainConfiguredFolderIndexes(nextIndexes);
  setActiveWorkspaceIndexes(nextIndexes);
  rebuildCappedFolderKeys(nextIndexes);
  if (graphChanged) {
    notifyWorkspaceIndexChanged({ scope, document: options.document, uri: options.uri });
  }
  return graphChanged;
}

export function scheduleWorkspaceSymbolIndexRebuild(
  schemaSource: WorkspaceSchemaSource,
  settings: WorkspaceSymbolSettings,
  maxLines: number,
  options: WorkspaceRebuildOptions = { scope: "full" },
): void {
  const scope = options.scope ?? "full";
  const uri = options.document?.uri ?? options.uri;
  if (scope === "none" || (uri && !isWorkspaceSymbolUri(uri))) {
    return;
  }

  if (options.document) {
    const folder = workspaceFolderForUri(options.document.uri);
    if (
      !isUriIncludedInWorkspaceSymbols(options.document.uri, settings, folder) ||
      isUriExcludedFromWorkspaceSymbols(options.document.uri, settings, folder)
    ) {
      return;
    }
  }

  const incoming = mergePendingRebuild(createEmptyPendingRebuild(), {
    scope,
    document: options.document,
    uri: options.uri,
  });
  const runningKeys = inFlightRebuild ? pendingFolderKeys(inFlightRebuild) : new Set<string>();
  const settingsChanged =
    activeSchemaSource !== schemaSource ||
    activeMaxLines !== maxLines ||
    JSON.stringify(activeSettings) !== JSON.stringify(settings);
  const overlaps = [...pendingFolderKeys(incoming)].some((key) => runningKeys.has(key));
  // Unrelated roots can finish without being cancelled by the next request.
  if (inFlightRebuild && (settingsChanged || overlaps)) {
    pendingRebuild = mergePendingRebuilds(inFlightRebuild, pendingRebuild);
    bumpActiveGeneration();
  }
  pendingRebuild = mergePendingRebuilds(pendingRebuild, incoming);
  activeSchemaSource = schemaSource;
  activeSettings = settings;
  activeMaxLines = maxLines;
  const request = ++rebuildRequest;
  if (rebuildTimer) {
    clearTimeout(rebuildTimer);
  }
  const run = (): void => {
    if (request !== rebuildRequest || pendingFolderKeys(pendingRebuild).size === 0) {
      return;
    }
    const generation = bumpActiveGeneration();
    const rebuildWork = pendingRebuild;
    pendingRebuild = createEmptyPendingRebuild();
    inFlightRebuild = rebuildWork;
    const promise = flushPendingRebuild(
      normalizeSchemaSource(schemaSource),
      settings,
      maxLines,
      generation,
      rebuildWork,
    )
      .catch(rethrowUnlessStaleWorkspaceGeneration)
      .finally(() => {
        if (inFlightRebuild === rebuildWork) {
          inFlightRebuild = null;
          inFlightPromise = null;
        }
      });
    inFlightPromise = promise;
  };
  rebuildTimer = setTimeout(() => {
    rebuildTimer = undefined;
    if (inFlightPromise) {
      void inFlightPromise.then(run, run);
    } else {
      run();
    }
  }, settings.debounceMs);
}

export function removeWorkspaceSymbolFolders(uris: readonly vscode.Uri[]): void {
  if (uris.length === 0) {
    return;
  }
  const removedKeys = new Set(uris.map(workspaceUriKey));
  const documentWasRemoved = (document: IncrementalTarget): boolean => {
    const documentKey = workspaceUriKey(document.uri);
    const owner = workspaceFolderForUri(document.uri);
    const ownerKey = owner ? workspaceUriKey(owner.uri) : undefined;
    return [...removedKeys].some(
      (key) => documentKey.startsWith(`${key}/`) && !ownerKey?.startsWith(`${key}/`),
    );
  };
  const cancelsRunning =
    inFlightRebuild !== null &&
    ([...inFlightRebuild.folderTargets.keys()].some((key) => removedKeys.has(key)) ||
      [...inFlightRebuild.incrementalTargets.values()].some(documentWasRemoved));
  if (cancelsRunning && inFlightRebuild) {
    pendingRebuild = mergePendingRebuilds(inFlightRebuild, pendingRebuild);
    rebuildRequest += 1;
    bumpActiveGeneration();
    if (rebuildTimer) {
      clearTimeout(rebuildTimer);
      rebuildTimer = undefined;
    }
  }
  const indexes = getActiveWorkspaceIndexes();
  for (const uri of uris) {
    const key = workspaceUriKey(uri);
    indexes.delete(key);
    invalidateDiscoveryCache(key);
    pendingRebuild.folderTargets.delete(key);
  }
  for (const [documentKey, document] of pendingRebuild.incrementalTargets) {
    if (documentWasRemoved(document)) {
      pendingRebuild.incrementalTargets.delete(documentKey);
    }
  }
  rebuildCappedFolderKeys(indexes);
  if (
    cancelsRunning &&
    activeSchemaSource &&
    activeSettings &&
    pendingFolderKeys(pendingRebuild).size > 0
  ) {
    scheduleWorkspaceSymbolIndexRebuild(activeSchemaSource, activeSettings, activeMaxLines, {
      scope: "incremental",
    });
  }
}

export function refreshWorkspaceSymbolIndexNow(): void {
  if (!activeSchemaSource || !activeSettings) {
    return;
  }
  scheduleWorkspaceSymbolIndexRebuild(activeSchemaSource, activeSettings, activeMaxLines, {
    scope: "full",
  });
}

export function clearWorkspaceSymbolIndex(): void {
  bumpActiveGeneration();
  if (rebuildTimer) {
    clearTimeout(rebuildTimer);
    rebuildTimer = undefined;
  }
  resetWorkspaceIndexState();
  activeSettings = null;
  activeSchemaSource = null;
  activeMaxLines = 0;
  pendingRebuild = createEmptyPendingRebuild();
  inFlightRebuild = null;
  inFlightPromise = null;
  rebuildRequest += 1;
  invalidateDiscoveryCache();
}

export function setWorkspaceSymbolIndexChangeListener(
  listener: ((event: WorkspaceIndexChangeEvent) => void) | undefined,
): void {
  setWorkspaceIndexChangeListener(listener);
}
