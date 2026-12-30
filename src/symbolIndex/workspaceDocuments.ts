/** Loads and aggregates per-document symbol data for the workspace index. */
import * as vscode from "vscode";

import { conditionalBranchInfoForDocument } from "../parser/conditionalDirectives";
import { unquoteConfigToken } from "../parser/tokenUtils";
import { fingerprintText } from "../core/contentFingerprint";
import {
  normalizeUriKey as normalizeUriKeyImpl,
  workspaceUriKey as workspaceUriKeyImpl,
} from "../core/uriKey";
import { isHaproxyLanguageId } from "../extension/grammar";
import { parseCacheFns } from "../parser/parseCache";
import { parseDocumentLines, ParsedLine, splitConfigLines, tokenizeLine } from "../parser";
import { HaproxySchema } from "../schema/types";
import { sectionHeaderSet } from "../schema/layout";

import { BACKGROUND_LINES, scheduleAnalysis } from "../core/analysisTasks";
import { buildSymbolIndex, symbolBuildSteps } from "./build";
import { getSymbolIndex } from "./cache";
import { buildReferencesByKey } from "./utils";
import { SymbolKind, SymbolSite } from "./types";
import {
  bumpWorkspaceContentRevision,
  getActiveGeneration,
  isStaleGeneration,
} from "./workspaceState";
import { WorkspaceEntrySkipReason } from "../extension/outputChannel";
import {
  SectionRange,
  WorkspaceDocumentSymbols,
  WorkspaceSymbolIndex,
  WorkspaceSymbolSite,
} from "./workspaceTypes";

const normalizeUriKey = normalizeUriKeyImpl;
const parseCache = parseCacheFns;
const workspace = vscode.workspace;
const workspaceUriKey = workspaceUriKeyImpl;

export interface WorkspaceEntryLoadResult {
  entry: WorkspaceDocumentSymbols | null;
  skipReason?: WorkspaceEntrySkipReason;
  readFailure?: {
    uri: vscode.Uri;
    code: string;
  };
}

export interface WorkspaceIndexByteLimits {
  maxFileBytes: number;
  maxLineBytes: number;
}

export function defaultWorkspaceIndexByteLimits(): WorkspaceIndexByteLimits {
  return {
    maxFileBytes: Number.POSITIVE_INFINITY,
    maxLineBytes: Number.POSITIVE_INFINITY,
  };
}

// VS Code can reuse a URI and version after closing and reopening a buffer.
const indexedBuffers = new WeakMap<vscode.TextDocument, WorkspaceDocumentSymbols>();
const workspaceEntrySchema = new WeakMap<WorkspaceDocumentSymbols, HaproxySchema>();
const HAPROXY_PREAMBLE_DIRECTIVES = new Set([
  ".if",
  ".elif",
  ".else",
  ".endif",
  ".diag",
  ".notice",
  ".warning",
  ".alert",
]);

export function encodedTextByteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function exceedsLimit(value: number, limit: number): boolean {
  return limit > 0 && value > limit;
}

function lineExceedsMaxBytes(lines: string[], maxLineBytes: number): boolean {
  if (!(maxLineBytes > 0) || !Number.isFinite(maxLineBytes)) {
    return false;
  }
  for (const line of lines) {
    if (line.length > maxLineBytes) {
      return true;
    }
    if (line.length * 4 <= maxLineBytes) {
      continue;
    }
    if (exceedsLimit(encodedTextByteLength(line), maxLineBytes)) {
      return true;
    }
  }
  return false;
}

export function sameLineTexts(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}

function matchesOpenBuffer(
  indexed: WorkspaceDocumentSymbols,
  document: vscode.TextDocument,
): boolean {
  return indexedBuffers.get(document) === indexed && indexed.version === document.version;
}

export function indexedOpenDocumentIsStale(
  indexed: WorkspaceDocumentSymbols,
  document: vscode.TextDocument,
  lineTextsForDocument: (document: vscode.TextDocument) => string[],
): boolean {
  if (matchesOpenBuffer(indexed, document)) {
    return false;
  }
  return !sameLineTexts(indexed.lineTexts, lineTextsForDocument(document));
}

export function workspaceIndexHasStaleOpenDocument(
  workspaceIndex: WorkspaceSymbolIndex,
  document: vscode.TextDocument,
  lineTextsForDocument: (document: vscode.TextDocument) => string[],
): boolean {
  const seen = new Set<string>();
  for (const open of [document, ...workspace.textDocuments]) {
    const key = workspaceUriKey(open.uri);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const indexed = workspaceIndex.documents.get(key);
    if (indexed && indexedOpenDocumentIsStale(indexed, open, lineTextsForDocument)) {
      return true;
    }
  }
  return false;
}

function indexedDirectives(parsed: ParsedLine[], lines: string[]) {
  const branches = conditionalBranchInfoForDocument(parsed);
  const defaults: string[] = [];
  let localpeer: string | undefined;
  const firstTokens = parsed.map((line) => {
    const first = line.tokens[0]?.text ?? "";
    const { branchState, effectiveSection } = branches[line.line];
    if (branchState !== "inactive" && effectiveSection === "defaults" && first) {
      defaults.push(branchState, lines[line.line]);
    }
    if (
      branchState === "active" &&
      effectiveSection === "global" &&
      first.toLowerCase() === "localpeer" &&
      line.tokens[1]
    ) {
      localpeer = unquoteConfigToken(line.tokens[1].text);
    }
    return first;
  });
  return {
    firstTokens,
    localpeer,
    defaultsFingerprint: defaults.length ? fingerprintText(defaults.join("\n")) : undefined,
  };
}

function sectionRanges(parsed: ParsedLine[], lineTexts: string[]): Map<number, SectionRange> {
  const starts = parsed.filter((line) => line.isSectionHeader).map((line) => line.line);
  const ranges = new Map<number, SectionRange>();
  for (let i = 0; i < starts.length; i += 1) {
    const start = starts[i];
    const nextStart = starts[i + 1];
    const endLine = nextStart === undefined ? parsed.length - 1 : nextStart - 1;
    ranges.set(start, {
      endLine,
      endColumn: lineTexts[endLine]?.length ?? 0,
      headerKeyword: parsed[start]?.tokens[0]?.text ?? "",
    });
  }
  return ranges;
}

function siteWithUri(site: SymbolSite, uri: vscode.Uri): WorkspaceSymbolSite {
  return { ...site, uri, uriKey: workspaceUriKey(uri) };
}

export function aggregateDocuments(
  generation: number,
  capped: boolean,
  documents: Map<string, WorkspaceDocumentSymbols>,
  incomplete = false,
): WorkspaceSymbolIndex {
  const definitions = new Map<string, WorkspaceSymbolSite[]>();
  const references: WorkspaceSymbolSite[] = [];
  let totalLines = 0;
  let totalBytes = 0;
  let scopedSymbolKinds: Set<SymbolKind> | undefined;

  for (const entry of documents.values()) {
    totalLines += entry.lineCount;
    totalBytes += entry.byteLength;
    scopedSymbolKinds = entry.index.scopedSymbolKinds;
    for (const [key, defs] of entry.index.definitions) {
      const list = definitions.get(key) ?? [];
      for (const site of defs) {
        list.push(siteWithUri(site, entry.uri));
      }
      definitions.set(key, list);
    }
    for (const site of entry.index.references) {
      references.push(siteWithUri(site, entry.uri));
    }
  }

  const scoped = scopedSymbolKinds ?? new Set<SymbolKind>();
  return {
    generation,
    revision: bumpWorkspaceContentRevision(),
    capped,
    incomplete,
    totalLines,
    totalBytes,
    documents,
    definitions,
    references,
    referencesByKey: buildReferencesByKey(scoped, references),
    scopedSymbolKinds: scoped,
  };
}

function diskStatKey(stat: vscode.FileStat): string {
  return `${stat.mtime}:${stat.size}`;
}

function openDocumentForUri(uri: vscode.Uri): vscode.TextDocument | undefined {
  const key = normalizeUriKey(uri);
  return workspace.textDocuments.find((document) => normalizeUriKey(document.uri) === key);
}

export function looksLikeHaproxyConfig(
  lines: string[],
  sectionHeaders: ReadonlySet<string>,
): boolean {
  for (const line of lines) {
    const tokens = tokenizeLine(line);
    if (tokens.length === 0) {
      continue;
    }
    const first = tokens[0]?.text.toLowerCase();
    if (first !== undefined && HAPROXY_PREAMBLE_DIRECTIVES.has(first)) {
      continue;
    }
    return first !== undefined && sectionHeaders.has(first);
  }
  return false;
}

function skipEntry(reason: WorkspaceEntrySkipReason): WorkspaceEntryLoadResult {
  return { entry: null, skipReason: reason };
}

function entryHasSchemaIdentity(
  cached: WorkspaceDocumentSymbols | undefined,
  schema: HaproxySchema,
): cached is WorkspaceDocumentSymbols {
  return cached !== undefined && workspaceEntrySchema.get(cached) === schema;
}

function entryForSchema(
  entry: WorkspaceDocumentSymbols,
  schema: HaproxySchema,
  document?: vscode.TextDocument,
): WorkspaceDocumentSymbols {
  if (document) {
    indexedBuffers.set(document, entry);
  }
  workspaceEntrySchema.set(entry, schema);
  return entry;
}

export function createOpenDocumentEntry(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  maxLines: number,
  cached?: WorkspaceDocumentSymbols,
  limits: WorkspaceIndexByteLimits = defaultWorkspaceIndexByteLimits(),
): WorkspaceEntryLoadResult {
  if (
    !isHaproxyLanguageId(document.languageId) &&
    document.languageId !== "plaintext" &&
    document.languageId !== "properties"
  ) {
    return skipEntry("unsupported-language");
  }
  if (document.lineCount > maxLines) {
    return skipEntry("too-many-lines");
  }
  if (
    entryHasSchemaIdentity(cached, schema) &&
    matchesOpenBuffer(cached, document) &&
    !exceedsLimit(cached.byteLength, limits.maxFileBytes) &&
    !lineExceedsMaxBytes(cached.lineTexts, limits.maxLineBytes)
  ) {
    return { entry: cached };
  }
  const text = document.getText();
  const byteLength = encodedTextByteLength(text);
  if (exceedsLimit(byteLength, limits.maxFileBytes)) {
    return skipEntry("file-too-large");
  }
  // Skip the preliminary line scan if the entire buffer fits the line limit.
  if (
    exceedsLimit(byteLength, limits.maxLineBytes) &&
    lineExceedsMaxBytes(splitConfigLines(text), limits.maxLineBytes)
  ) {
    return skipEntry("line-too-long");
  }
  const { lineTexts: lines, parsed } = parseCache.getParsedDocumentEntry(document, {
    sectionHeaders: sectionHeaderSet(schema),
  });
  const headers = sectionHeaderSet(schema);
  if (!looksLikeHaproxyConfig(lines, headers)) {
    return skipEntry("not-haproxy-config");
  }
  const unchanged = cached && sameLineTexts(cached.lineTexts, lines);
  const fingerprint = unchanged ? cached.fingerprint : `open:${document.version}`;
  if (unchanged && entryHasSchemaIdentity(cached, schema)) {
    return {
      entry: entryForSchema(
        {
          ...cached,
          uri: document.uri,
          uriKey: workspaceUriKey(document.uri),
          version: document.version,
          fingerprint,
          diskStatKey: null,
          byteLength,
        },
        schema,
        document,
      ),
    };
  }
  const index = getSymbolIndex(document, schema, maxLines);
  if (!index) {
    return skipEntry("too-many-lines");
  }
  return {
    entry: entryForSchema(
      {
        uri: document.uri,
        uriKey: workspaceUriKey(document.uri),
        version: document.version,
        fingerprint,
        diskStatKey: null,
        byteLength,
        lineCount: parsed.length,
        lineTexts: lines,
        ...indexedDirectives(parsed, lines),
        index,
        sectionRangesByStartLine: sectionRanges(parsed, lines),
      },
      schema,
      document,
    ),
  };
}

export function buildWorkspaceSymbolIndexFromOpenDocuments(
  documents: readonly vscode.TextDocument[],
  schema: HaproxySchema,
  maxLines: number,
  limits: WorkspaceIndexByteLimits = defaultWorkspaceIndexByteLimits(),
): WorkspaceSymbolIndex {
  const entries = new Map<string, WorkspaceDocumentSymbols>();
  for (const document of documents) {
    const { entry } = createOpenDocumentEntry(document, schema, maxLines, undefined, limits);
    if (entry) {
      entries.set(entry.uriKey, entry);
    }
  }
  return aggregateDocuments(0, false, entries);
}

export async function loadDiskEntry(
  uri: vscode.Uri,
  schema: HaproxySchema,
  maxLines: number,
  cached?: WorkspaceDocumentSymbols,
  limits: WorkspaceIndexByteLimits = defaultWorkspaceIndexByteLimits(),
): Promise<WorkspaceEntryLoadResult> {
  const generation = getActiveGeneration();
  const open = openDocumentForUri(uri);
  if (open) {
    return createOpenDocumentEntry(open, schema, maxLines, cached, limits);
  }

  try {
    const stat = await workspace.fs.stat(uri);
    const statKey = diskStatKey(stat);
    if (exceedsLimit(stat.size, limits.maxFileBytes)) {
      return skipEntry("file-too-large");
    }

    if (
      entryHasSchemaIdentity(cached, schema) &&
      cached.diskStatKey === statKey &&
      cached.version === null
    ) {
      if (cached.lineCount > maxLines) {
        return skipEntry("too-many-lines");
      }
      if (lineExceedsMaxBytes(cached.lineTexts, limits.maxLineBytes)) {
        return skipEntry("line-too-long");
      }
      return { entry: cached };
    }

    const bytes = await workspace.fs.readFile(uri);
    const text = new TextDecoder("utf-8").decode(bytes);
    const byteLength = bytes.byteLength;
    const lines = splitConfigLines(text);
    if (lines.length > maxLines) {
      return skipEntry("too-many-lines");
    }
    if (lineExceedsMaxBytes(lines, limits.maxLineBytes)) {
      return skipEntry("line-too-long");
    }
    const headers = sectionHeaderSet(schema);
    if (!looksLikeHaproxyConfig(lines, headers)) {
      return skipEntry("not-haproxy-config");
    }
    const parsed = parseDocumentLines(lines, { sectionHeaders: headers });
    const index =
      parsed.length < BACKGROUND_LINES
        ? buildSymbolIndex(parsed, schema)
        : (
            await scheduleAnalysis(
              symbolBuildSteps(parsed, schema, { computeFingerprints: false }),
              () => !isStaleGeneration(generation),
            )
          )?.index;
    // The folder loader discards the obsolete generation before publishing.
    if (!index) return { entry: null };
    return {
      entry: entryForSchema(
        {
          uri,
          uriKey: workspaceUriKey(uri),
          version: null,
          fingerprint: fingerprintText(text),
          diskStatKey: statKey,
          byteLength,
          lineCount: parsed.length,
          lineTexts: lines,
          ...indexedDirectives(parsed, lines),
          index,
          sectionRangesByStartLine: sectionRanges(parsed, lines),
        },
        schema,
      ),
    };
  } catch (error) {
    if (error instanceof vscode.FileSystemError) {
      return {
        entry: null,
        skipReason: "read-failed",
        readFailure: {
          uri,
          code: error.code,
        },
      };
    }
    return skipEntry("read-failed");
  }
}

export async function createDiskEntry(
  uri: vscode.Uri,
  schema: HaproxySchema,
  maxLines: number,
  cached?: WorkspaceDocumentSymbols,
  limits: WorkspaceIndexByteLimits = defaultWorkspaceIndexByteLimits(),
): Promise<WorkspaceDocumentSymbols | null> {
  const { entry } = await loadDiskEntry(uri, schema, maxLines, cached, limits);
  return entry;
}
