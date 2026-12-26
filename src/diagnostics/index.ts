/** Computes and caches full-document HAProxy diagnostics. */

import * as vscode from "vscode";

import { persistDocumentSession } from "../document/sessionStore";
import { getSymbolIndex as getSymbolIndexImpl } from "../document/session";
import { getDocumentAnalysis } from "../parser/documentAnalysis";
import type { ParsedLine } from "../parser";
import {
  isInactiveConditionalBranch,
  type ConditionalLineInfo,
} from "../parser/conditionalDirectives";
import { runLineDiagnosticPipeline } from "./diagnosticPipeline";
import { DiagnosticContext } from "./diagnosticContext";
import { HaproxyLanguageData } from "../language/languageData";
import { HaproxySchema } from "../schema/types";
import { UriLruCache } from "../core/uriLruCache";
import { fingerprintText } from "../core/contentFingerprint";
import { normalizeUriKey } from "../core/uriKey";
import { symbolIndexForWorkspaceDiagnostics, workspaceUriKey } from "../symbolIndex";
import { getWorkspaceSymbolIndex as getWorkspaceSymbolIndexImpl } from "../symbolIndex/workspaceState";
import { entryPointWithoutBindDiagnostics } from "./entryPointDiagnostics";
import { missingReferenceDiagnostics } from "./missingReferenceDiagnostics";
import { unusedSymbolDiagnostics } from "./unusedSymbolDiagnostics";
import { duplicateSectionDiagnostics } from "./duplicateSymbolDiagnostics";
import { runDocumentVersionedRules, runWorkspaceVersionedRules } from "./versionedRules";
import { affectsRuleFlow, ruleFlowDiagnostics, type RuleFlowDiagnostics } from "./ruleFlow";
import type { SymbolIndex, WorkspaceSymbolIndex } from "../symbolIndex";
import { applyDiagnosticSuppressions } from "./diagnosticSuppressions";

const getSymbolIndex = getSymbolIndexImpl;
const getWorkspaceSymbolIndex = getWorkspaceSymbolIndexImpl;

interface DiagnosticsCacheKey {
  schema: HaproxySchema;
  languageData: HaproxyLanguageData | undefined;
  deprecatedWarnings: boolean;
  unusedSymbols: boolean;
  missingReferences: boolean;
  maxSymbolLines?: number;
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
): DiagnosticsCacheKey {
  return {
    schema,
    languageData: options.languageData,
    deprecatedWarnings: options.deprecatedWarnings !== false,
    unusedSymbols: options.unusedSymbols === true,
    missingReferences: options.missingReferences !== false,
    maxSymbolLines: options.maxSymbolLines,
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

  const workspaceIncomplete = Boolean(workspaceIndex?.incomplete);
  if (options.unusedSymbols) {
    if (!workspaceIncomplete) {
      diagnostics.push(
        ...unusedSymbolDiagnostics(document, ctx.parsed, effectiveIndex, ctx, { enabled: true }),
      );
    }
    diagnostics.push(...entryPointWithoutBindDiagnostics(document, ctx.parsed, ctx));
  }
  if (options.missingReferences !== false && !workspaceIncomplete) {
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

function fillLineDiagnostics(
  ctx: DiagnosticContext,
  current: LineCacheContext,
  cached: DiagnosticsCacheEntry | undefined,
  key: DiagnosticsCacheKey,
): vscode.Diagnostic[][] {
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

  return ctx.parsed.map((line, i) => {
    const samePosition =
      i < reuse.prefixLines ||
      (i >= reuse.newSuffixStart && reuse.oldSuffixStart === reuse.newSuffixStart);
    if (previous && samePosition) {
      const old = previous.lineContext;
      if (
        old.modesByLine[i] === current.modesByLine[i] &&
        old.branchInfoByLine[i]?.branchState === current.branchInfoByLine[i]?.branchState &&
        old.branchInfoByLine[i]?.effectiveSection ===
          current.branchInfoByLine[i]?.effectiveSection &&
        old.anonymousDefaultsByLine[i] === current.anonymousDefaultsByLine[i]
      ) {
        return previous.lineDiagnostics[i];
      }
    }
    return runLineDiagnosticPipeline(ctx, line);
  });
}

function firstActiveDirectiveLine(
  parsed: ParsedLine[],
  branches: ConditionalLineInfo[],
  keyword: string,
  section?: string,
): number {
  return parsed.findIndex(
    (line) =>
      (!section || line.section === section) &&
      !isInactiveConditionalBranch(branches[line.line]?.branchState ?? "active") &&
      line.tokens[0]?.text.toLowerCase() === keyword,
  );
}

function lineCacheContext(ctx: DiagnosticContext): LineCacheContext {
  return {
    hasLuaLoad: ctx.hasLuaLoad,
    suppressDeprecated: ctx.suppressDeprecated,
    modesByLine: ctx.modesByLine,
    branchInfoByLine: ctx.branchInfoByLine,
    experimentalFlagLine: firstActiveDirectiveLine(
      ctx.parsed,
      ctx.branchInfoByLine,
      "expose-experimental-directives",
      "global",
    ),
    deprecatedFlagLine: firstActiveDirectiveLine(
      ctx.parsed,
      ctx.branchInfoByLine,
      "expose-deprecated-directives",
      "global",
    ),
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

function appendSymbolDiagnostics(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  options: ComputeDiagnosticsOptions,
  symbolCtx: SymbolDiagnosticContext,
  workspaceIndex: WorkspaceSymbolIndex | null,
  maxSymbolLines: number,
  diagnostics: vscode.Diagnostic[],
): void {
  const needSymbolDiagnostics = options.unusedSymbols || options.missingReferences !== false;
  if (!needSymbolDiagnostics) {
    return;
  }
  const index = getSymbolIndex(document, schema, maxSymbolLines);
  if (!index) {
    if (options.unusedSymbols) {
      diagnostics.push(...entryPointWithoutBindDiagnostics(document, symbolCtx.parsed, symbolCtx));
    }
    return;
  }
  diagnostics.push(
    ...computeDocumentSymbolDiagnostics(document, symbolCtx, index, workspaceIndex, options),
  );
}

export function computeDiagnostics(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  options: ComputeDiagnosticsOptions = {},
): vscode.Diagnostic[] {
  const workspaceIndex = getWorkspaceSymbolIndex(document);
  const key = diagnosticsCacheKey(schema, options, workspaceIndex);
  const maxSymbolLines = options.maxSymbolLines ?? document.lineCount;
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
    lineDiagnostics = fillLineDiagnostics(ctx, lineContext, cached, key);
    symbolCtx = ctx;
  }

  const diagnostics = flattenDiagnostics(lineDiagnostics);
  diagnostics.push(
    ...runDocumentVersionedRules(document, analysis.parsed, schema, options.languageData),
  );
  const ruleFlow =
    reusableRuleFlow(analysis, lineContext, cached) ??
    ruleFlowDiagnostics(document, analysis.parsed, schema);
  diagnostics.push(...ruleFlow.unreachable, ...ruleFlow.misplaced);
  appendSymbolDiagnostics(
    document,
    schema,
    options,
    symbolCtx,
    workspaceIndex,
    maxSymbolLines,
    diagnostics,
  );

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
