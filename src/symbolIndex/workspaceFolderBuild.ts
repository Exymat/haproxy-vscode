/** Builds a workspace symbol index for one folder with concurrency and size limits. */
import * as vscode from "vscode";

import {
  logDiskEntryReadFailure,
  logWorkspaceIndexCompleted,
  logWorkspaceIndexStarted,
  WorkspaceEntrySkipReason,
} from "../extension/outputChannel";
import { HaproxySchema } from "../schema/types";

import { aggregateDocuments, loadDiskEntry, WorkspaceEntryLoadResult } from "./workspaceDocuments";
import { getDiscoveryResult } from "./workspaceDiscovery";
import {
  assertCurrentWorkspaceGeneration,
  fileLimitReached,
  folderLabel,
  isStaleGeneration,
  documentSizeCapReason,
} from "./workspaceState";
import {
  WorkspaceDocumentSymbols,
  WorkspaceRebuildScope,
  WorkspaceSymbolIndex,
  WorkspaceSymbolSettings,
} from "./workspaceTypes";
import { workspaceUriKey as workspaceUriKeyImpl } from "../core/uriKey";

const FOREIGN_CFG_DISCOVERY_EXTRA = 100;
const DISK_ENTRY_LOAD_CONCURRENCY = 8;

function reusedPreviousDocumentEntries(
  documents: Map<string, WorkspaceDocumentSymbols>,
  previousDocuments: Map<string, WorkspaceDocumentSymbols>,
): boolean {
  for (const [key, entry] of documents) {
    if (previousDocuments.get(key) !== entry) {
      return false;
    }
  }
  return true;
}

function reusableFolderIndex(
  previousIndex: WorkspaceSymbolIndex | undefined,
  documents: Map<string, WorkspaceDocumentSymbols>,
  capped: boolean,
  incomplete: boolean,
): WorkspaceSymbolIndex | undefined {
  if (
    previousIndex &&
    !capped &&
    !incomplete &&
    previousIndex.capped === capped &&
    previousIndex.incomplete === incomplete &&
    documents.size === previousIndex.documents.size &&
    reusedPreviousDocumentEntries(documents, previousIndex.documents)
  ) {
    return previousIndex;
  }
  return undefined;
}

const workspaceUriKey = workspaceUriKeyImpl;

function recordSkipReason(
  skipReasons: Partial<Record<WorkspaceEntrySkipReason, number>>,
  reason?: WorkspaceEntrySkipReason,
): void {
  if (!reason) {
    return;
  }
  skipReasons[reason] = (skipReasons[reason] ?? 0) + 1;
}

function hasSkipReasons(skipReasons: Partial<Record<WorkspaceEntrySkipReason, number>>): boolean {
  return Object.values(skipReasons).some((count) => (count ?? 0) > 0);
}

const BLOCKING_SKIP_REASONS: ReadonlySet<WorkspaceEntrySkipReason> = new Set([
  "too-many-lines",
  "file-too-large",
  "line-too-long",
  "read-failed",
  "schema-load-failed",
]);

export function isBlockingSkipReason(
  reason: WorkspaceEntrySkipReason | undefined,
): reason is WorkspaceEntrySkipReason {
  return reason !== undefined && BLOCKING_SKIP_REASONS.has(reason);
}

function logReadFailureIfPresent(result: WorkspaceEntryLoadResult): void {
  if (result.readFailure) {
    logDiskEntryReadFailure(result.readFailure.uri, result.readFailure.code);
  }
}

interface LoadedDiskEntry {
  uri: vscode.Uri;
  result: WorkspaceEntryLoadResult;
}

async function loadDiskEntryForUri(
  uri: vscode.Uri,
  schemaForUri: (uri: vscode.Uri) => Promise<HaproxySchema>,
  maxLines: number,
  previous: WorkspaceDocumentSymbols | undefined,
  byteLimits: { maxFileBytes: number; maxLineBytes: number },
): Promise<WorkspaceEntryLoadResult> {
  let schema: HaproxySchema;
  try {
    schema = await schemaForUri(uri);
  } catch {
    return { entry: null, skipReason: "schema-load-failed" };
  }
  return loadDiskEntry(uri, schema, maxLines, previous, byteLimits);
}

async function* loadDiskEntriesInDiscoveryOrder(
  uris: readonly vscode.Uri[],
  schemaForUri: (uri: vscode.Uri) => Promise<HaproxySchema>,
  maxLines: number,
  previousDocuments: Map<string, WorkspaceDocumentSymbols>,
  byteLimits: { maxFileBytes: number; maxLineBytes: number },
  generation: number,
  loadCache: Map<string, Promise<WorkspaceEntryLoadResult>> | undefined,
): AsyncGenerator<LoadedDiskEntry> {
  const concurrency = Math.min(DISK_ENTRY_LOAD_CONCURRENCY, uris.length);
  const results = new Map<number, WorkspaceEntryLoadResult>();
  const errors = new Map<number, unknown>();
  let nextToStart = 0;
  let nextToYield = 0;
  let activeLoads = 0;
  let stopped = false;
  let wake: (() => void) | undefined;

  const notify = () => {
    const pendingWake = wake;
    wake = undefined;
    pendingWake?.();
  };

  const pump = () => {
    while (
      !stopped &&
      !isStaleGeneration(generation) &&
      activeLoads < concurrency &&
      nextToStart < uris.length &&
      nextToStart < nextToYield + concurrency
    ) {
      const index = nextToStart;
      nextToStart += 1;
      activeLoads += 1;
      const uri = uris[index];
      const uriKey = workspaceUriKey(uri);
      const load =
        loadCache?.get(uriKey) ??
        loadDiskEntryForUri(uri, schemaForUri, maxLines, previousDocuments.get(uriKey), byteLimits);
      loadCache?.set(uriKey, load);
      void load
        .then((result) => {
          results.set(index, result);
        })
        .catch((error: unknown) => {
          errors.set(index, error);
        })
        .finally(() => {
          activeLoads -= 1;
          pump();
          notify();
        });
    }
  };

  try {
    pump();
    while (nextToYield < uris.length) {
      while (!results.has(nextToYield) && !errors.has(nextToYield)) {
        assertCurrentWorkspaceGeneration(generation);
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
      assertCurrentWorkspaceGeneration(generation);
      if (errors.has(nextToYield)) {
        throw errors.get(nextToYield);
      }
      const result = results.get(nextToYield)!;
      results.delete(nextToYield);
      yield { result, uri: uris[nextToYield] };
      nextToYield += 1;
      pump();
    }
  } finally {
    stopped = true;
  }
}

export async function buildFolderWorkspaceIndex(
  folder: vscode.WorkspaceFolder | undefined,
  folderKey: string,
  schema: HaproxySchema,
  settings: WorkspaceSymbolSettings,
  maxLines: number,
  generation: number,
  forceRediscover: boolean,
  previousDocuments: Map<string, WorkspaceDocumentSymbols>,
  scope: WorkspaceRebuildScope,
  schemaForUri?: (uri: vscode.Uri) => Promise<HaproxySchema>,
  previousIndex?: WorkspaceSymbolIndex,
): Promise<WorkspaceSymbolIndex> {
  const label = folderLabel(folder, folderKey);
  logWorkspaceIndexStarted(folderKey, label, scope, settings);
  const startedAt = Date.now();
  const byteLimits = {
    maxFileBytes: settings.maxFileBytes,
    maxLineBytes: settings.maxLineBytes,
  };
  let discoverySettings = settings;
  let discovery = await getDiscoveryResult(discoverySettings, folder, folderKey, forceRediscover);
  let discoveryExtra = 0;
  const loadCache = discovery.capped
    ? new Map<string, Promise<WorkspaceEntryLoadResult>>()
    : undefined;

  for (;;) {
    const uris = discovery.uris;
    assertCurrentWorkspaceGeneration(generation);

    const documents = new Map<string, WorkspaceDocumentSymbols>();
    const skipped = new Map<string, WorkspaceEntrySkipReason>();
    const skipReasons: Partial<Record<WorkspaceEntrySkipReason, number>> = {};
    let totalLines = 0;
    let totalBytes = 0;
    let capReason: string | undefined;

    for await (const { result, uri } of loadDiskEntriesInDiscoveryOrder(
      uris,
      schemaForUri ?? (() => Promise.resolve(schema)),
      maxLines,
      previousDocuments,
      byteLimits,
      generation,
      loadCache,
    )) {
      const { entry, skipReason } = result;
      assertCurrentWorkspaceGeneration(generation);
      if (!entry) {
        logReadFailureIfPresent(result);
        recordSkipReason(skipReasons, skipReason);
        if (isBlockingSkipReason(skipReason)) skipped.set(workspaceUriKey(uri), skipReason);
        continue;
      }
      if (fileLimitReached(documents.size, settings.maxFiles)) {
        capReason = "maxFiles";
        break;
      }
      totalLines += entry.lineCount;
      capReason = documentSizeCapReason(totalLines, totalBytes + entry.byteLength, settings);
      if (capReason !== "maxTotalLines") {
        totalBytes += entry.byteLength;
      }
      if (capReason) {
        break;
      }
      documents.set(entry.uriKey, entry);
    }

    if (
      !capReason &&
      discovery.capped &&
      documents.size < settings.maxFiles &&
      hasSkipReasons(skipReasons)
    ) {
      discoveryExtra += FOREIGN_CFG_DISCOVERY_EXTRA;
      discoverySettings = {
        ...settings,
        maxFiles: settings.maxFiles + discoveryExtra,
      };
      discovery = await getDiscoveryResult(discoverySettings, folder, folderKey, true);
      continue;
    }

    capReason ??= discovery.capped ? "maxFiles" : undefined;
    const capped = capReason !== undefined;
    const incomplete = !capped && skipped.size > 0;
    const index =
      reusableFolderIndex(previousIndex, documents, capped, incomplete) ??
      aggregateDocuments(
        generation,
        capped,
        capped ? new Map<string, WorkspaceDocumentSymbols>() : documents,
        incomplete,
      );
    if (incomplete) index.skipped = skipped;
    index.capReason = capReason;
    logWorkspaceIndexCompleted({
      folderKey,
      folderLabel: label,
      scope,
      discoveredFiles: uris.length,
      indexedFiles: documents.size,
      skippedFiles: uris.length - documents.size,
      skipReasons,
      capped,
      capReason,
      totalLines,
      totalBytes,
      durationMs: Date.now() - startedAt,
    });
    return index;
  }
}
