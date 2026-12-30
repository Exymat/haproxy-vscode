/** Resolves expected symbol references for completion and diagnostics. */
import * as vscode from "vscode";

import { getParsedDocument } from "../parser/parseCache";
import { ParsedLine } from "../parser";
import {
  patternAppliesToDirective,
  findReferencePatternMatches as findReferencePatternMatchesImpl,
} from "../parser/referencePatternMatching";
import { ReferencePattern } from "../schema/types";
import { ParsedToken } from "../parser";
import { isTopLevelSectionHeader, parseSectionHeader } from "../language/sectionUtils";
import { HaproxySchema } from "../schema/types";
import { symbolStringList } from "../schema/symbols";
import { keywordGroupSet } from "../schema/keywords";
import { sectionHeaderSet } from "../schema/layout";
import { sampleExpressionNameSets } from "../schema/tokens";
import { candidateRules, ruleMatchesLine } from "../schema/statementLayout";
import {
  isLikelyValue,
  isProxySectionName,
  resolveTokenIndex,
  unquoteConfigToken,
} from "../parser/tokenUtils";
import { runtimeVariableNameExpectedAt } from "../core/runtimeVariables";

import { aclReferenceExpectedAt } from "./aclReferences";
import { findSampleFetchCalls, lineTextFromParsed } from "./collectors/sampleFetch";
import { fetchReferenceRules } from "./context";
import { scopeKeyAtLine } from "./scope";
import { symbolNameTokenIndex } from "./utils";
import {
  effectiveScopeKeyForSchema,
  proxyCapabilitiesForReference,
  ProxyCapability,
  siteMatchesProxyCapabilities,
  SymbolIndex,
  SymbolKind,
} from "./types";
import { resolveSymbolAtPosition } from "./resolve";

const findReferencePatternMatches = findReferencePatternMatchesImpl;

export interface ExpectedSymbolReference {
  kind: SymbolKind;
  scopeKey: string | null;
  proxyCapabilities?: readonly ProxyCapability[];
}

const SAMPLE_FETCH_REF = /^([a-z_][\w.-]*)\(([^)]*)\)$/i;
const SAMPLE_FETCH_OPEN = /^([a-z_][\w.-]*)\(([^)]*)$/i;

function tokensMatchPatternAt(
  tokens: ParsedToken[],
  start: number,
  matchTokens: string[],
): boolean {
  for (let i = 0; i < matchTokens.length; i += 1) {
    const expected = matchTokens[i]?.toLowerCase();
    if (expected === "*") {
      continue;
    }
    if (tokens[start + i]?.text.toLowerCase() !== expected) {
      return false;
    }
  }
  return true;
}

function referencePatternPrefixMatches(
  tokens: ParsedToken[],
  pattern: ReferencePattern,
  tokenIndex: number,
): boolean {
  if (!patternAppliesToDirective(tokens, pattern)) return false;
  const start = tokenIndex - pattern.target_token_index;
  if (start < 0) {
    return false;
  }
  return tokensMatchPatternAt(tokens, start, pattern.match_tokens);
}

function parseSampleFetchToken(tokenText: string): { fetch: string; args: string } | null {
  const closed = SAMPLE_FETCH_REF.exec(tokenText);
  if (closed) {
    return { fetch: closed[1], args: closed[2] };
  }
  const open = SAMPLE_FETCH_OPEN.exec(tokenText);
  if (open) {
    return { fetch: open[1], args: open[2] };
  }
  return null;
}

function scopeKeyForLine(
  lineNo: number,
  scopeKeyByLine: (string | null)[] | undefined,
  parsed: ParsedLine[],
  schema: HaproxySchema,
): string | null {
  return scopeKeyAtLine(parsed, lineNo, schema, scopeKeyByLine);
}

function isDefinitionSymbolPosition(
  line: ParsedLine,
  tokenIndex: number,
  schema: HaproxySchema,
): boolean {
  if (line.isSectionHeader) {
    if (tokenIndex === 1) {
      return true;
    }
    return false;
  }

  for (const rule of candidateRules(schema, line)) {
    if (!ruleMatchesLine(rule, line.tokens)) {
      continue;
    }
    if (!rule.definition_kind) {
      continue;
    }
    const idx = symbolNameTokenIndex(rule);
    if (idx === tokenIndex) {
      return true;
    }
  }

  return false;
}

function expectedSectionHeaderReference(
  line: ParsedLine,
  tokenIndex: number,
  character: number,
  schema: HaproxySchema,
): ExpectedSymbolReference | null {
  if (!isTopLevelSectionHeader(line)) {
    return null;
  }
  const header = parseSectionHeader(line, schema);
  if (!header || header.fromIndex < 0) {
    return null;
  }
  const profileIndex = header.fromIndex + 1;
  const fromToken = line.tokens[header.fromIndex];
  const afterFrom = fromToken !== undefined && character > fromToken.end;
  if (tokenIndex < profileIndex && !afterFrom) {
    return null;
  }
  const token = line.tokens[tokenIndex];
  if (token && isLikelyValue(token.text)) {
    return null;
  }
  return { kind: "defaults-profile", scopeKey: null };
}

function expectedStatementRuleReference(
  line: ParsedLine,
  tokenIndex: number,
  schema: HaproxySchema,
  scopeKey: string | null,
): ExpectedSymbolReference | null {
  for (const rule of candidateRules(schema, line)) {
    if (!ruleMatchesLine(rule, line.tokens)) {
      continue;
    }
    if (!rule.reference_kind) {
      continue;
    }
    const idx = symbolNameTokenIndex(rule);
    if (idx !== tokenIndex) {
      continue;
    }
    const token = line.tokens[tokenIndex];
    const name = token ? unquoteConfigToken(token.text) : "";
    if (
      token &&
      (rule.reference_kind === "proxy-section" ? !isProxySectionName(name) : isLikelyValue(name))
    ) {
      return null;
    }
    const kind = rule.reference_kind;
    return {
      kind,
      scopeKey: effectiveScopeKeyForSchema(schema, kind, scopeKey),
      proxyCapabilities: proxyCapabilitiesForReference(kind, line.tokens[0]?.text),
    };
  }
  return null;
}

function splitSegmentAtOffset(
  text: string,
  split: string,
  offset: number,
): { inSegment: boolean; afterDelimiter: boolean } {
  let cursor = 0;
  const parts = text.split(split);
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i] ?? "";
    const partStart = cursor;
    const partEnd = partStart + part.length;
    if (offset >= partStart && offset <= partEnd) {
      return { inSegment: true, afterDelimiter: false };
    }
    cursor = partEnd;
    if (i < parts.length - 1) {
      if (offset > partEnd && offset <= partEnd + split.length) {
        return { inSegment: false, afterDelimiter: true };
      }
      cursor += split.length;
    }
  }
  return { inSegment: false, afterDelimiter: false };
}

function expectedReferencePatternAt(
  line: ParsedLine,
  tokenIndex: number,
  character: number,
  pattern: ReferencePattern,
  scopeKey: string | null,
): ExpectedSymbolReference | null {
  const refScopeKey = pattern.scope === "section" ? scopeKey : null;
  const kind = pattern.reference_kind;

  if (!line.tokens[tokenIndex] && referencePatternPrefixMatches(line.tokens, pattern, tokenIndex)) {
    return {
      kind,
      scopeKey: refScopeKey,
      proxyCapabilities: proxyCapabilitiesForReference(kind, pattern.match_tokens[0]),
    };
  }

  for (const hit of findReferencePatternMatches(line.tokens, pattern)) {
    if (hit.targetIndex !== tokenIndex) {
      continue;
    }

    const targetToken = hit.targetToken;
    if (!pattern.split) {
      if (character >= targetToken.start && character <= targetToken.end) {
        return {
          kind,
          scopeKey: refScopeKey,
          proxyCapabilities: proxyCapabilitiesForReference(kind, pattern.match_tokens[0]),
        };
      }
      continue;
    }

    if (character < targetToken.start || character > targetToken.end) {
      continue;
    }

    return {
      kind,
      scopeKey: refScopeKey,
      proxyCapabilities: proxyCapabilitiesForReference(kind, pattern.match_tokens[0]),
    };
  }

  return null;
}

function expectedSampleFetchReferenceAt(
  line: ParsedLine,
  character: number,
  rules: ReturnType<typeof fetchReferenceRules>,
  scopeKey: string | null,
): ExpectedSymbolReference | null {
  for (const call of findSampleFetchCalls(lineTextFromParsed(line))) {
    const rule = rules[call.fetch.toLowerCase()];
    if (!rule) {
      continue;
    }
    if (character < call.argsStart || character > call.argsEnd) {
      continue;
    }
    const argIndex = rule.argument_index ?? 0;
    const argParts = call.args.split(",");
    let rawArgStart = 0;
    for (let partIndex = 0; partIndex < argIndex; partIndex += 1) {
      rawArgStart += argParts[partIndex].length + 1;
    }
    const rawArg = argParts[argIndex] ?? "";
    const argStart = call.argsStart + rawArgStart;
    const argEnd = argStart + rawArg.length;
    if (character < argStart || character > Math.max(argEnd, argStart)) {
      continue;
    }
    return {
      kind: rule.reference_kind,
      scopeKey: rule.scope === "section" ? scopeKey : null,
      proxyCapabilities: rule.proxyCapabilities,
    };
  }
  return null;
}

function expectedTrackOrStatsScopeAt(
  line: ParsedLine,
  tokenIndex: number,
  character: number,
): ExpectedSymbolReference | null {
  const previous = line.tokens[tokenIndex - 1]?.text.toLowerCase();
  const current = line.tokens[tokenIndex];
  const beforeCurrent = line.tokens[tokenIndex - 2]?.text.toLowerCase();
  if (
    previous === "track" ||
    (current?.text.toLowerCase() === "track" && character >= current.end)
  ) {
    return { kind: "proxy-section", scopeKey: null, proxyCapabilities: ["backend"] };
  }
  if (
    (beforeCurrent === "stats" && previous === "scope") ||
    (previous === "stats" && current?.text.toLowerCase() === "scope" && character >= current.end)
  ) {
    return { kind: "proxy-section", scopeKey: null };
  }
  return null;
}

export function expectedReferenceAtTokenIndex(
  line: ParsedLine,
  tokenIndex: number,
  character: number,
  schema: HaproxySchema,
  scopeKey: string | null,
): ExpectedSymbolReference | null {
  if (line.isSectionHeader) {
    return expectedSectionHeaderReference(line, tokenIndex, character, schema);
  }

  if (runtimeVariableNameExpectedAt(line, tokenIndex, character)) {
    return { kind: "variable", scopeKey: null };
  }

  const statementRef = expectedStatementRuleReference(line, tokenIndex, schema, scopeKey);
  if (statementRef) {
    return statementRef;
  }

  if (scopeKey) {
    const aclOperators = new Set(symbolStringList(schema, "acl_condition_operators"));
    const fetchNames = sampleExpressionNameSets(schema).fetchNames;
    const aclCriteria = keywordGroupSet(schema, "acl_criteria");
    if (aclReferenceExpectedAt(schema, line, tokenIndex, aclOperators, fetchNames, aclCriteria)) {
      return { kind: "acl", scopeKey };
    }
  }

  for (const pattern of schema.reference_patterns ?? []) {
    const hit = expectedReferencePatternAt(line, tokenIndex, character, pattern, scopeKey);
    if (hit) {
      return hit;
    }
  }

  const fetchRef = expectedSampleFetchReferenceAt(
    line,
    character,
    fetchReferenceRules(schema),
    scopeKey,
  );
  if (fetchRef) {
    return fetchRef;
  }

  return expectedTrackOrStatsScopeAt(line, tokenIndex, character);
}

export function resolveExpectedSymbolReferenceAtCompletion(
  document: vscode.TextDocument,
  position: vscode.Position,
  schema: HaproxySchema,
  scopeKeyByLine?: (string | null)[],
): ExpectedSymbolReference | null {
  const parsed = getParsedDocument(document, { sectionHeaders: sectionHeaderSet(schema) });
  const line = parsed[position.line];
  if (!line || line.tokens.length === 0) {
    return null;
  }

  const { index: tokenIndex, token } = resolveTokenIndex(line, position.character);
  if (token && isDefinitionSymbolPosition(line, tokenIndex, schema)) {
    return null;
  }

  const scopeKey = scopeKeyForLine(position.line, scopeKeyByLine, parsed, schema);

  if (token) {
    const resolved = resolveSymbolAtPosition(document, position, schema, scopeKeyByLine);
    if (resolved) {
      if (resolved.kind === "environment-variable") {
        return null;
      }
      if (resolved.kind === "variable") {
        return { kind: "variable", scopeKey: resolved.scopeKey };
      }
      const name = unquoteConfigToken(token.text);
      if (resolved.kind === "proxy-section" ? !isProxySectionName(name) : isLikelyValue(name)) {
        return null;
      }
      return {
        kind: resolved.kind,
        scopeKey: resolved.scopeKey,
        proxyCapabilities: resolved.proxyCapabilities,
      };
    }
  }

  return expectedReferenceAtTokenIndex(line, tokenIndex, position.character, schema, scopeKey);
}

export function listDefinitionNames(
  index: SymbolIndex,
  kind: SymbolKind,
  scopeKey: string | null,
  proxyCapabilities?: readonly ProxyCapability[],
): string[] {
  const names = new Set<string>();

  for (const defs of index.definitions.values()) {
    for (const site of defs) {
      if (site.kind !== kind || site.role !== "definition") {
        continue;
      }
      if (index.scopedSymbolKinds.has(kind) && site.scopeKey !== scopeKey) {
        continue;
      }
      if (!siteMatchesProxyCapabilities(site, proxyCapabilities)) {
        continue;
      }
      names.add(site.name);
    }
  }

  return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

/** Exported for unit tests that exercise reference-detection edge cases. */
export const expectedReferenceTesting = {
  splitSegmentAtOffset,
  tokensMatchPatternAt,
  referencePatternPrefixMatches,
  expectedReferenceAtTokenIndex,
  parseSampleFetchToken,
  expectedReferencePatternAt,
  expectedSampleFetchReferenceAt,
  isDefinitionSymbolPosition,
};
