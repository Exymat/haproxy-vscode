/** Unified per-document derived state: parse, analysis, modes, conditionals, and symbols. */
import * as vscode from "vscode";

import { finishAnalysis, type AnalysisTask } from "../core/analysisTasks";
import { fingerprintText } from "../core/contentFingerprint";
import { normalizeUriKey as normalizeUriKeyImpl } from "../core/uriKey";
import {
  DocumentSessionRecord,
  DocumentSessionSymbols,
  documentSessionGeneration,
  getLiveSession as getLiveSessionImpl,
  liveSessionsForDocument,
  setLiveSession,
  uriSessionHasSymbols,
  hasUriSessionKey,
  clearDocumentSessions,
} from "./sessionStore";
import {
  conditionalBranchInfoForDocument,
  isConditionalBlockDirective,
  isInactiveConditionalBranch,
} from "../parser/conditionalDirectives";
import { DocumentAnalysis } from "../parser/documentAnalysis";
import { parseCacheFns } from "../parser/parseCache";
import {
  ParsedDocumentEntry,
  parseOptionsKey as parseOptionsKeyImpl,
} from "../parser/parseIncremental";
import { ParsedLine, type ParseOptions } from "../parser";
import { runtimeModeForDocument, RuntimeModeCacheEntry } from "../parser/sectionMode";
import { isTopLevelSectionHeader } from "../language/sectionUtils";
import { HaproxySchema } from "../schema/types";
import { sectionHeaderSet } from "../schema/layout";
import {
  symbolBuildSteps,
  collectLineSymbolSites,
  patchSymbolIndexLine,
  symbolSiteFingerprint,
} from "../symbolIndex/build";
import { createSymbolBuildContext } from "../symbolIndex/context";
import { SymbolIndex } from "../symbolIndex/types";

const normalizeUriKey = normalizeUriKeyImpl;
const getLiveSession = getLiveSessionImpl;
const parseOptionsKey = parseOptionsKeyImpl;
const parseCache = parseCacheFns;

const schemaParseOptionsCache = new WeakMap<HaproxySchema, ParseOptions>();

export interface DocumentSession {
  readonly document: vscode.TextDocument;
  readonly schema: HaproxySchema;
  readonly version: number;
  readonly parse: ParsedDocumentEntry;
  readonly analysis: DocumentAnalysis;
  readonly modes: RuntimeModeCacheEntry;
  readonly branches: NonNullable<DocumentSessionRecord["branches"]>;
  readonly hasLuaLoad: boolean;
  readonly symbols: SymbolIndex | null;
  readonly symbolLineFingerprints: string[];
}

function schemaParseOptions(schema: HaproxySchema) {
  const cached = schemaParseOptionsCache.get(schema);
  if (cached) {
    return cached;
  }
  const options = { sectionHeaders: sectionHeaderSet(schema) };
  schemaParseOptionsCache.set(schema, options);
  return options;
}

function liveRecordForParse(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  parse: ParsedDocumentEntry,
): DocumentSessionRecord {
  const optionsKey = parseOptionsKey(schemaParseOptions(schema));
  const existing = getLiveSession(document, optionsKey);
  if (!existing) {
    const created: DocumentSessionRecord = {
      generation: documentSessionGeneration(),
      optionsKey,
      version: document.version,
      schema,
      parse,
    };
    setLiveSession(document, created);
    return created;
  }
  if (existing.parse !== parse) {
    existing.parse = parse;
    existing.version = document.version;
    existing.analysis = undefined;
    existing.branches = undefined;
    existing.hasLuaLoad = undefined;
  }
  return existing;
}

function requireLiveRecord(
  document: vscode.TextDocument,
  schema: HaproxySchema,
): DocumentSessionRecord {
  const parse = parseCache.getParsedDocumentEntry(document, schemaParseOptions(schema));
  return liveRecordForParse(document, schema, parse);
}

function documentHasLuaLoad(
  parsed: ParsedLine[],
  branches: NonNullable<DocumentSessionRecord["branches"]>,
): boolean {
  return parsed.some((line) => {
    if (isInactiveConditionalBranch(branches[line.line]?.branchState ?? "active")) {
      return false;
    }
    const first = line.tokens[0]?.text.toLowerCase();
    return first === "lua-load" || first === "lua-load-per-thread";
  });
}

function ensureSchemaIdentity(record: DocumentSessionRecord, schema: HaproxySchema): void {
  if (record.schema === schema) {
    return;
  }
  record.schema = schema;
  record.analysis = undefined;
  record.modes = undefined;
  record.branches = undefined;
  record.hasLuaLoad = undefined;
  record.symbols = undefined;
}

function ensureAnalysis(
  document: vscode.TextDocument,
  record: DocumentSessionRecord,
  schema: HaproxySchema,
): DocumentAnalysis {
  if (!record.analysis) {
    record.analysis = new DocumentAnalysis(document, schema, record.parse);
  }
  return record.analysis;
}

function ensureModes(record: DocumentSessionRecord, schema: HaproxySchema): RuntimeModeCacheEntry {
  if (record.modes && record.modes.version === record.version) {
    return record.modes;
  }
  record.modes = runtimeModeForDocument(
    record.parse.parsed,
    record.version,
    record.parse.reuse,
    record.modes,
    schema,
    ensureBranches(record),
  );
  return record.modes;
}

function ensureBranches(
  record: DocumentSessionRecord,
): NonNullable<DocumentSessionRecord["branches"]> {
  if (!record.branches) {
    record.branches = conditionalBranchInfoForDocument(record.parse.parsed);
  }
  return record.branches;
}

function ensureLuaLoad(record: DocumentSessionRecord): boolean {
  if (record.hasLuaLoad === undefined) {
    record.hasLuaLoad = documentHasLuaLoad(record.parse.parsed, ensureBranches(record));
  }
  return record.hasLuaLoad;
}

function dirtyLineCount(entry: ParsedDocumentEntry): number {
  return entry.parsed.length - entry.reuse.prefixLines - entry.reuse.suffixLines;
}

function singleDirtyLineNo(parseEntry: ParsedDocumentEntry): number | null {
  if (dirtyLineCount(parseEntry) !== 1) {
    return null;
  }
  return parseEntry.reuse.prefixLines;
}

/**
 * The first index build skips fingerprint strings. An empty string then means
 * both "this line has no symbols" and "fingerprints were not computed". A line
 * that already has sites cannot have an uncomputed fingerprint treated as unchanged.
 */
function lineFingerprintIsKnown(cached: DocumentSessionSymbols, lineNo: number): boolean {
  const fingerprint = cached.lineFingerprints[lineNo] ?? "";
  if (fingerprint !== "") {
    return true;
  }
  return (cached.index?.sitesByLine[lineNo]?.length ?? 0) === 0;
}

function canReuseSymbolIndex(
  cached: DocumentSessionSymbols,
  parseEntry: ParsedDocumentEntry,
  schema: HaproxySchema,
  branches: NonNullable<DocumentSessionRecord["branches"]>,
): boolean {
  const dirtyLineNo = parseEntry.reuse.prefixLines;
  if (!lineFingerprintIsKnown(cached, dirtyLineNo)) {
    return false;
  }
  const line = parseEntry.parsed[dirtyLineNo];
  if (isInactiveConditionalBranch(branches[dirtyLineNo]?.branchState ?? "active")) {
    return symbolSiteFingerprint([]) === cached.lineFingerprints[dirtyLineNo];
  }
  const scopeKey = cached.index?.scopeKeyByLine[dirtyLineNo] ?? null;
  const buildContext = createSymbolBuildContext(schema);
  return (
    symbolSiteFingerprint(collectLineSymbolSites(line, schema, scopeKey, buildContext)) ===
    cached.lineFingerprints[dirtyLineNo]
  );
}

function canIncrementalPatch(
  cached: DocumentSessionSymbols,
  parseEntry: ParsedDocumentEntry,
): boolean {
  const dirtyLineNo = singleDirtyLineNo(parseEntry);
  if (
    dirtyLineNo === null ||
    parseEntry.reuse.previousVersion !== cached.version ||
    parseEntry.parsed.length !== cached.parsed.length
  ) {
    return false;
  }
  const isLocalEditLine = (line: ParsedLine): boolean =>
    !isTopLevelSectionHeader(line) && !isConditionalBlockDirective(line.tokens[0]?.text);
  return (
    isLocalEditLine(cached.parsed[dirtyLineNo]) && isLocalEditLine(parseEntry.parsed[dirtyLineNo])
  );
}

function patchSymbolsForDirtyLine(
  cached: DocumentSessionSymbols,
  index: SymbolIndex,
  parseEntry: ParsedDocumentEntry,
  schema: HaproxySchema,
  branches: NonNullable<DocumentSessionRecord["branches"]>,
): DocumentSessionSymbols {
  const dirtyLineNo = parseEntry.reuse.prefixLines;
  const line = parseEntry.parsed[dirtyLineNo];
  const buildContext = createSymbolBuildContext(schema);
  const sites = isInactiveConditionalBranch(branches[dirtyLineNo]?.branchState ?? "active")
    ? []
    : collectLineSymbolSites(line, schema, index.scopeKeyByLine[dirtyLineNo] ?? null, buildContext);
  const { index: patchedIndex, lineFingerprints } = patchSymbolIndexLine(
    index,
    line,
    sites,
    buildContext,
  );
  const nextFingerprints = [...cached.lineFingerprints];
  nextFingerprints[dirtyLineNo] = lineFingerprints[0] ?? "";
  return {
    index: patchedIndex,
    parsed: parseEntry.parsed,
    lineFingerprints: nextFingerprints,
    maxLines: cached.maxLines,
    version: parseEntry.version,
  };
}

function* buildSymbols(
  parseEntry: ParsedDocumentEntry,
  schema: HaproxySchema,
  maxLines: number,
  cached: DocumentSessionSymbols | undefined,
  version: number,
): AnalysisTask<DocumentSessionSymbols> {
  const { index, lineFingerprints } = yield* symbolBuildSteps(parseEntry.parsed, schema, {
    previous:
      cached?.index && cached.version === parseEntry.reuse.previousVersion
        ? { ...cached, index: cached.index, reuse: parseEntry.reuse }
        : undefined,
    computeFingerprints: Boolean(cached),
    buildSitesByLine: true,
  });
  return { index, parsed: parseEntry.parsed, lineFingerprints, maxLines, version };
}

function* ensureSymbols(
  document: vscode.TextDocument,
  record: DocumentSessionRecord,
  schema: HaproxySchema,
  maxLines: number,
): AnalysisTask<DocumentSessionSymbols> {
  const cached = record.symbols;
  if (cached && cached.parsed === record.parse.parsed && cached.maxLines === maxLines) {
    if (cached.index !== null || document.lineCount > maxLines) {
      if (cached.version !== document.version) {
        record.symbols = { ...cached, version: document.version };
      }
      return record.symbols!;
    }
  }
  if (document.lineCount > maxLines) {
    record.symbols = {
      index: null,
      parsed: record.parse.parsed,
      lineFingerprints: [],
      maxLines,
      version: document.version,
    };
    return record.symbols;
  }

  const branches = ensureBranches(record);
  if (cached?.index && cached.maxLines === maxLines && canIncrementalPatch(cached, record.parse)) {
    if (canReuseSymbolIndex(cached, record.parse, schema, branches)) {
      record.symbols = { ...cached, parsed: record.parse.parsed, version: document.version };
      return record.symbols;
    }
    record.symbols = patchSymbolsForDirtyLine(cached, cached.index, record.parse, schema, branches);
    return record.symbols;
  }

  record.symbols = yield* buildSymbols(record.parse, schema, maxLines, cached, document.version);
  return record.symbols;
}

export function getDocumentDerivedState(
  document: vscode.TextDocument,
  schema: HaproxySchema,
): Pick<DocumentSession, "analysis" | "modes" | "branches" | "hasLuaLoad" | "parse"> {
  const record = requireLiveRecord(document, schema);
  ensureSchemaIdentity(record, schema);
  return {
    parse: record.parse,
    analysis: ensureAnalysis(document, record, schema),
    modes: ensureModes(record, schema),
    branches: ensureBranches(record),
    hasLuaLoad: ensureLuaLoad(record),
  };
}

export function getDocumentAnalysis(
  document: vscode.TextDocument,
  schema: HaproxySchema,
): DocumentAnalysis {
  const record = requireLiveRecord(document, schema);
  ensureSchemaIdentity(record, schema);
  return ensureAnalysis(document, record, schema);
}

export function getDocumentSession(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  maxSymbolLines?: number,
): DocumentSession {
  const record = requireLiveRecord(document, schema);
  ensureSchemaIdentity(record, schema);
  const analysis = ensureAnalysis(document, record, schema);
  const modes = ensureModes(record, schema);
  const branches = ensureBranches(record);
  const hasLuaLoad = ensureLuaLoad(record);
  const maxLines = maxSymbolLines ?? document.lineCount;
  const symbols = finishAnalysis(ensureSymbols(document, record, schema, maxLines));
  return {
    document,
    schema,
    version: record.version,
    parse: record.parse,
    analysis,
    modes,
    branches,
    hasLuaLoad,
    symbols: symbols.index,
    symbolLineFingerprints: symbols.lineFingerprints,
  };
}

export function getSymbolIndex(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  maxLines: number,
): SymbolIndex | null {
  return finishAnalysis(symbolIndexSteps(document, schema, maxLines));
}

export function* symbolIndexSteps(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  maxLines: number,
): AnalysisTask<SymbolIndex | null> {
  if (document.lineCount > maxLines) {
    return null;
  }
  const record = requireLiveRecord(document, schema);
  ensureSchemaIdentity(record, schema);
  return (yield* ensureSymbols(document, record, schema, maxLines)).index;
}

export function getSymbolIndexVersion(document: vscode.TextDocument): number | undefined {
  const sessions = liveSessionsForDocument(document);
  if (!sessions) {
    return undefined;
  }
  for (const record of sessions.values()) {
    if (record.symbols) {
      return record.symbols.version;
    }
  }
  return undefined;
}

export function hasUriSymbolIndexCache(document: vscode.TextDocument): boolean {
  const uriKey = normalizeUriKey(document.uri);
  return (
    hasUriSessionKey(uriKey) && uriSessionHasSymbols(uriKey, fingerprintText(document.getText()))
  );
}

export { clearDocumentSessions as clearSymbolIndexCaches };
