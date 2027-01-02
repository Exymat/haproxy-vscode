/** Computes and caches full-document HAProxy diagnostics. */

import * as vscode from "vscode";

import { persistDocumentSession } from "../document/sessionStore";
import { symbolIndexSteps } from "../document/session";
import { finishAnalysis, scheduleAnalysis, type AnalysisTask } from "../core/analysisTasks";
import { previousLineNumber } from "../parser/parseIncremental";
import { getDocumentAnalysis } from "../parser/documentAnalysis";
import { runLineDiagnosticPipeline } from "./diagnosticPipeline";
import { DiagnosticContext } from "./diagnosticContext";
import { exposureLines } from "./deprecatedUtils";
import { HaproxyLanguageData } from "../language/languageData";
import { HaproxySchema } from "../schema/types";
import { UriLruCache } from "../core/uriLruCache";
import { fingerprintText } from "../core/contentFingerprint";
import { normalizeUriKey } from "../core/uriKey";
import { symbolIndexForWorkspaceDiagnostics, workspaceUriKey } from "../symbolIndex";
import {
  isDocumentWorkspaceIndexCapped,
  getWorkspaceSymbolIndex as getWorkspaceSymbolIndexImpl,
} from "../symbolIndex/workspaceState";
import { entryPointWithoutBindDiagnostics } from "./entryPointDiagnostics";
import { missingReferenceDiagnostics } from "./missingReferenceDiagnostics";
import { unusedSymbolDiagnostics } from "./unusedSymbolDiagnostics";
import { duplicateSectionDiagnostics } from "./duplicateSymbolDiagnostics";
import { runDocumentVersionedRules, runWorkspaceVersionedRules } from "./versionedRules";
import { affectsRuleFlow, ruleFlowDiagnostics, type RuleFlowDiagnostics } from "./ruleFlow";
import type { SymbolIndex, WorkspaceSymbolIndex } from "../symbolIndex";
import { applyDiagnosticSuppressions } from "./diagnosticSuppressions";
import { completenessDiagnostics } from "./completenessDiagnostics";
import { sampleAvailabilityDiagnostics } from "./sampleAvailability";

const getWorkspaceSymbolIndex = getWorkspaceSymbolIndexImpl;

interface DiagnosticsCacheKey {
  schema: HaproxySchema;
  languageData: HaproxyLanguageData | undefined;
  deprecatedWarnings: boolean;
  unusedSymbols: boolean;
  missingReferences: boolean;
  maxSymbolLines?: number;
  capped: boolean;
  workspaceGeneration: number | null;
  workspaceRevision: number | null;
}

interface DiagnosticsCacheEntry {
  version: number;
  key: DiagnosticsCacheKey;
  lineContext: LineCacheContext;
  lineDiagnostics: vscode.Diagnostic[][];
  ruleFlow: RuleFlowDiagnostics;
  diagnostics: vscode.Diagnostic[];
}

type LineCacheContext = Pick<
  DiagnosticContext,
  "hasLuaLoad" | "suppressDeprecated" | "modesByLine" | "branchInfoByLine"
> & {
  experimentalFlagLine: number;
  deprecatedFlagLine: number;
  anonymousDefaultsByLine: boolean[];
};

let diagnosticsCache = new WeakMap<vscode.TextDocument, DiagnosticsCacheEntry>();
const uriDiagnosticsCache = new UriLruCache<DiagnosticsCacheEntry>(32);

export interface ComputeDiagnosticsOptions {
  languageData?: HaproxyLanguageData;
  deprecatedWarnings?: boolean;
  unusedSymbols?: boolean;
  missingReferences?: boolean;
  maxSymbolLines?: number;
}

function diagnosticsCacheKey(
  schema: HaproxySchema,
  options: ComputeDiagnosticsOptions,
  workspaceIndex: WorkspaceSymbolIndex | null,
  capped: boolean,
): DiagnosticsCacheKey {
  return {
    schema,
    languageData: options.languageData,
    deprecatedWarnings: options.deprecatedWarnings !== false,
    unusedSymbols: options.unusedSymbols === true,
    missingReferences: options.missingReferences !== false,
    maxSymbolLines: options.maxSymbolLines,
    capped,
    workspaceGeneration: workspaceIndex?.generation ?? null,
    workspaceRevision: workspaceIndex?.revision ?? null,
  };
}

function sameLineCacheKey(left: DiagnosticsCacheKey, right: DiagnosticsCacheKey): boolean {
  return (
    left.schema === right.schema &&
    left.languageData === right.languageData &&
    left.deprecatedWarnings === right.deprecatedWarnings
  );
}

function sameCacheKey(left: DiagnosticsCacheKey, right: DiagnosticsCacheKey): boolean {
  return (
    sameLineCacheKey(left, right) &&
    left.unusedSymbols === right.unusedSymbols &&
    left.missingReferences === right.missingReferences &&
    left.maxSymbolLines === right.maxSymbolLines &&
    left.capped === right.capped &&
    left.workspaceGeneration === right.workspaceGeneration &&
    left.workspaceRevision === right.workspaceRevision
  );
}

// Keep the raw pass result so suppressions are reapplied to the current text.
// The parser supplies replacedLine only for a one-line edit with stable positions.
function reusableRuleFlow(
  analysis: ReturnType<typeof getDocumentAnalysis>,
  current: LineCacheContext,
  cached: DiagnosticsCacheEntry | undefined,
): RuleFlowDiagnostics | undefined {
  const { reuse } = analysis.parsedEntry;
  const reusable =
    cached &&
    cached.version === reuse.previousVersion &&
    cached.key.schema === analysis.schema &&
    cached.lineContext.branchInfoByLine === current.branchInfoByLine &&
    reuse.replacedLine &&
    !affectsRuleFlow(reuse.replacedLine) &&
    !affectsRuleFlow(analysis.parsed[reuse.prefixLines]);
  return reusable ? cached.ruleFlow : undefined;
}

function flattenDiagnostics(lineDiagnostics: vscode.Diagnostic[][]): vscode.Diagnostic[] {
  const result: vscode.Diagnostic[] = [];
  for (const line of lineDiagnostics) {
    for (const diagnostic of line) {
      result.push(diagnostic);
    }
  }
  return result;
}

type SymbolDiagnosticContext = Pick<
  DiagnosticContext,
  "parsed" | "schema" | "entryPointSections" | "bindDetectKeywords"
>;

function computeDocumentSymbolDiagnostics(
  document: vscode.TextDocument,
  ctx: SymbolDiagnosticContext,
  index: SymbolIndex,
  workspaceIndex: WorkspaceSymbolIndex | null,
  options: ComputeDiagnosticsOptions,
): vscode.Diagnostic[] {
  const diagnostics: vscode.Diagnostic[] = [];
  const effectiveIndex = symbolIndexForWorkspaceDiagnostics(document, index, workspaceIndex);

  if (options.unusedSymbols) {
    diagnostics.push(
      ...unusedSymbolDiagnostics(document, ctx.parsed, effectiveIndex, ctx, { enabled: true }),
    );
    diagnostics.push(...entryPointWithoutBindDiagnostics(document, ctx.parsed, ctx));
  }
  if (options.missingReferences !== false) {
    const missingReferenceScope =
      workspaceIndex && workspaceIndex.documents.has(workspaceUriKey(document.uri))
        ? "workspace"
        : "file";
    diagnostics.push(
      ...missingReferenceDiagnostics(effectiveIndex, ctx.schema, {
        scope: missingReferenceScope,
      }),
    );
  }
  diagnostics.push(
    ...duplicateSectionDiagnostics(document, ctx.parsed, workspaceIndex, ctx.schema),
    ...runWorkspaceVersionedRules(document, workspaceIndex, ctx.schema),
  );

  return diagnostics;
}

function symbolContextFromAnalysis(
  analysis: ReturnType<typeof getDocumentAnalysis>,
): SymbolDiagnosticContext {
  return {
    parsed: analysis.parsed,
    schema: analysis.schema,
    entryPointSections: analysis.entryPointSections,
    bindDetectKeywords: analysis.bindDetectKeywords,
  };
}

/** Line rules only emit ranges on their own line. Preserve quick-fix facts,
 * tags and codes without mutating objects already published to VS Code. */
function moveLineDiagnostics(items: vscode.Diagnostic[], line: number): vscode.Diagnostic[] {
  if (!items.length) return items;
  return items.map((item) => {
    const range = new vscode.Range(
      line,
      item.range.start.character,
      line,
      item.range.end.character,
    );
    return Object.assign(new vscode.Diagnostic(range, item.message, item.severity), item, {
      range,
    });
  });
}

function* fillLineDiagnostics(
  ctx: DiagnosticContext,
  current: LineCacheContext,
  cached: DiagnosticsCacheEntry | undefined,
  key: DiagnosticsCacheKey,
): Generator<void, vscode.Diagnostic[][]> {
  const reuse = ctx.parsedEntry.reuse;
  const previous =
    cached &&
    cached.version === reuse.previousVersion &&
    sameLineCacheKey(cached.key, key) &&
    cached.lineContext.suppressDeprecated === current.suppressDeprecated &&
    cached.lineContext.hasLuaLoad === current.hasLuaLoad &&
    cached.lineContext.experimentalFlagLine === current.experimentalFlagLine &&
    cached.lineContext.deprecatedFlagLine === current.deprecatedFlagLine
      ? cached
      : undefined;

  function checkLine(i: number): vscode.Diagnostic[] {
    const source = previousLineNumber(reuse, i);
    if (previous && source >= 0) {
      const old = previous.lineContext;
      if (
        old.modesByLine[source] === current.modesByLine[i] &&
        old.branchInfoByLine[source]?.branchState === current.branchInfoByLine[i]?.branchState &&
        old.branchInfoByLine[source]?.effectiveSection ===
          current.branchInfoByLine[i]?.effectiveSection &&
        old.anonymousDefaultsByLine[source] === current.anonymousDefaultsByLine[i]
      ) {
        const items = previous.lineDiagnostics[source];
        return source === i ? items : moveLineDiagnostics(items, i);
      }
    }
    return runLineDiagnosticPipeline(ctx, ctx.parsed[i]);
  }
  const lines: vscode.Diagnostic[][] = [];
  for (let i = 0; i < ctx.parsed.length; i++) {
    lines.push(checkLine(i));
    if ((i + 1) % 64 === 0) yield;
  }
  return lines;
}

function lineCacheContext(ctx: DiagnosticContext): LineCacheContext {
  return {
    hasLuaLoad: ctx.hasLuaLoad,
    suppressDeprecated: ctx.suppressDeprecated,
    modesByLine: ctx.modesByLine,
    branchInfoByLine: ctx.branchInfoByLine,
    ...exposureLines(ctx.parsed),
    anonymousDefaultsByLine: ctx.parsed.map((line) => line.anonymousDefaults),
  };
}

function lookupUriDiagnostics(
  document: vscode.TextDocument,
  uriKey: string,
): { fingerprint: string; hit: DiagnosticsCacheEntry | undefined } | undefined {
  if (!uriDiagnosticsCache.has(uriKey)) {
    return undefined;
  }
  const fingerprint = fingerprintText(document.getText());
  return { fingerprint, hit: uriDiagnosticsCache.get(uriKey, fingerprint) };
}

function persistOpenDocumentDiagnostics(
  document: vscode.TextDocument,
  uriKey: string,
  fingerprint: string | undefined,
  entry: DiagnosticsCacheEntry,
): void {
  const contentFingerprint = fingerprint ?? fingerprintText(document.getText());
  uriDiagnosticsCache.set(uriKey, contentFingerprint, entry);
  persistDocumentSession(document, contentFingerprint);
}

function appendDuplicateAndCollisionDiagnostics(
  document: vscode.TextDocument,
  symbolCtx: SymbolDiagnosticContext,
  workspaceIndex: WorkspaceSymbolIndex | null,
  diagnostics: vscode.Diagnostic[],
): void {
  diagnostics.push(
    ...duplicateSectionDiagnostics(document, symbolCtx.parsed, workspaceIndex, symbolCtx.schema),
    ...runWorkspaceVersionedRules(document, workspaceIndex, symbolCtx.schema),
  );
}

function* appendSymbolDiagnostics(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  symbolCtx: SymbolDiagnosticContext,
  workspaceIndex: WorkspaceSymbolIndex | null,
  key: DiagnosticsCacheKey,
  diagnostics: vscode.Diagnostic[],
): AnalysisTask<void> {
  const needSymbolDiagnostics =
    !key.capped &&
    !workspaceIndex?.incomplete &&
    (key.unusedSymbols || key.missingReferences !== false);
  const index = needSymbolDiagnostics
    ? yield* symbolIndexSteps(document, schema, key.maxSymbolLines ?? document.lineCount)
    : null;
  if (!index) {
    appendDuplicateAndCollisionDiagnostics(document, symbolCtx, workspaceIndex, diagnostics);
    if (key.unusedSymbols) {
      diagnostics.push(...entryPointWithoutBindDiagnostics(document, symbolCtx.parsed, symbolCtx));
    }
    return;
  }
  diagnostics.push(
    ...computeDocumentSymbolDiagnostics(document, symbolCtx, index, workspaceIndex, key),
  );
}

function* diagnosticSteps(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  options: ComputeDiagnosticsOptions,
): Generator<void, vscode.Diagnostic[]> {
  const workspaceIndex = getWorkspaceSymbolIndex(document);
  const capped = !workspaceIndex && isDocumentWorkspaceIndexCapped(document);
  const key = diagnosticsCacheKey(schema, options, workspaceIndex, capped);
  const cached = diagnosticsCache.get(document);
  if (cached && cached.version === document.version && sameCacheKey(cached.key, key)) {
    return cached.diagnostics;
  }

  const uriKey = normalizeUriKey(document.uri);
  const uriLookup = cached ? undefined : lookupUriDiagnostics(document, uriKey);
  const uriHit = uriLookup?.hit;
  if (uriHit && sameCacheKey(uriHit.key, key)) {
    diagnosticsCache.set(document, { ...uriHit, version: document.version });
    return uriHit.diagnostics;
  }

  const analysis = getDocumentAnalysis(document, schema);
  let lineDiagnostics: vscode.Diagnostic[][];
  let lineContext: LineCacheContext;
  let symbolCtx: SymbolDiagnosticContext;
  if (uriHit && sameLineCacheKey(uriHit.key, key)) {
    lineDiagnostics = uriHit.lineDiagnostics;
    lineContext = uriHit.lineContext;
    symbolCtx = symbolContextFromAnalysis(analysis);
  } else {
    const ctx = new DiagnosticContext(document, schema, options, analysis);
    lineContext = lineCacheContext(ctx);
    yield;
    lineDiagnostics = yield* fillLineDiagnostics(ctx, lineContext, cached, key);
    symbolCtx = ctx;
  }

  yield;
  const diagnostics = flattenDiagnostics(lineDiagnostics);
  const availability = sampleAvailabilityDiagnostics(
    analysis.parsed,
    analysis.lineTexts,
    schema,
    analysis,
  );
  diagnostics.push(...availability);
  // A rejected health-check expression must not also offer an activation fix.
  // Keep the reusable per-line cache independent of document-level results.
  let checkedLines = lineDiagnostics;
  for (const issue of availability) {
    if (issue.severity !== vscode.DiagnosticSeverity.Error) continue;
    if (checkedLines === lineDiagnostics) checkedLines = lineDiagnostics.slice();
    const at = issue.range.start.line;
    checkedLines[at] = [...checkedLines[at], issue];
  }
  diagnostics.push(
    ...runDocumentVersionedRules(document, analysis.parsed, schema, options.languageData),
  );
  yield;
  const ruleFlow =
    reusableRuleFlow(analysis, lineContext, cached) ??
    ruleFlowDiagnostics(document, analysis.parsed, schema);
  diagnostics.push(...ruleFlow.unreachable, ...ruleFlow.misplaced);
  yield;
  diagnostics.push(...completenessDiagnostics(document, analysis, workspaceIndex, checkedLines));
  yield;
  yield* appendSymbolDiagnostics(document, schema, symbolCtx, workspaceIndex, key, diagnostics);

  const finalDiagnostics = applyDiagnosticSuppressions(analysis.lineTexts, diagnostics);

  const entry: DiagnosticsCacheEntry = {
    version: document.version,
    key,
    lineContext,
    lineDiagnostics,
    ruleFlow,
    diagnostics: finalDiagnostics,
  };
  diagnosticsCache.set(document, entry);
  if (!cached) {
    persistOpenDocumentDiagnostics(document, uriKey, uriLookup?.fingerprint, entry);
  }

  return finalDiagnostics;
}

/** Tools and small buffers can finish synchronously using the very same passes. */
export function computeDiagnostics(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  options: ComputeDiagnosticsOptions = {},
): vscode.Diagnostic[] {
  return finishAnalysis(diagnosticSteps(document, schema, options));
}

export function backgroundDiagnostics(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  options: ComputeDiagnosticsOptions,
  current: () => boolean,
): Promise<vscode.Diagnostic[] | undefined> {
  return scheduleAnalysis(diagnosticSteps(document, schema, options), current);
}

export function finalizeDiagnosticsCacheForClosedDocument(document: vscode.TextDocument): void {
  const cached = diagnosticsCache.get(document);
  if (!cached || cached.version !== document.version) {
    return;
  }
  uriDiagnosticsCache.set(
    normalizeUriKey(document.uri),
    fingerprintText(document.getText()),
    cached,
  );
}

export function clearDiagnosticsCache(): void {
  diagnosticsCache = new WeakMap();
  uriDiagnosticsCache.clear();
}
