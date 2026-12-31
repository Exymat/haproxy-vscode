/** Collects configured reference-pattern and filter self-references from lines. */
import { ParsedLine } from "../../parser";
import { findReferencePatternMatches as findReferencePatternMatchesImpl } from "../../parser/referencePatternMatching";
import { ReferencePattern } from "../../schema/types";
import { isSymbolKind } from "../../core/editorKinds";

import { FetchReferenceRule } from "../context";
import { pushReference } from "../referenceHelpers";
import { proxyCapabilitiesForSectionType, SymbolSite } from "../types";

import {
  qualifiedTargets,
  collectSampleFetchReferences as collectSampleFetchReferencesImpl,
} from "./sampleFetch";

const findReferencePatternMatches = findReferencePatternMatchesImpl;
const collectSampleFetchReferences = collectSampleFetchReferencesImpl;

export function collectFilterSelfReference(
  line: ParsedLine,
  scopeKey: string | null,
  references: SymbolSite[],
  selfReferenceKeywords: Record<string, unknown>,
): void {
  if (!scopeKey || line.tokens.length < 2) {
    return;
  }
  const keyword = line.tokens[0]?.text.toLowerCase();
  const ruleRaw = selfReferenceKeywords[keyword];
  if (!ruleRaw || typeof ruleRaw !== "object" || Array.isArray(ruleRaw)) {
    return;
  }
  const rule = ruleRaw as Record<string, unknown>;
  const tokenIndex = typeof rule.token_index === "number" ? rule.token_index : 1;
  const referenceKind = typeof rule.reference_kind === "string" ? rule.reference_kind : null;
  if (!referenceKind || !isSymbolKind(referenceKind) || !line.tokens[tokenIndex]) {
    return;
  }
  const refScope = rule.scope === "section" ? scopeKey : null;
  pushReference(
    references,
    referenceKind,
    line.tokens[tokenIndex].text,
    line,
    tokenIndex,
    refScope,
  );
}

export function collectConfiguredReferences(
  line: ParsedLine,
  scopeKey: string | null,
  references: SymbolSite[],
  patterns: ReferencePattern[],
  fetchRules: Record<string, FetchReferenceRule>,
): void {
  for (const pattern of patterns) {
    for (const hit of findReferencePatternMatches(line.tokens, pattern)) {
      const targetScopeKey = pattern.scope === "section" ? scopeKey : null;
      const token = hit.targetToken;
      if (pattern.match_tokens[0] === "table" && token.text.includes("/")) {
        for (const target of qualifiedTargets(token.text, token.start, "stick-table", false)) {
          references.push({ ...target, line: line.line, role: "reference" });
        }
        continue;
      }
      if (pattern.split) {
        const names = token.text.split(pattern.split);
        let offset = 0;
        for (const raw of names) {
          const name = raw.trim();
          if (!name) {
            offset += raw.length + pattern.split.length;
            continue;
          }
          const startCol = token.start + token.text.indexOf(name, offset);
          references.push({
            kind: pattern.reference_kind,
            name,
            line: line.line,
            start: startCol,
            end: startCol + name.length,
            scopeKey: targetScopeKey,
            role: "reference",
          });
          offset = token.text.indexOf(name, offset) + name.length;
        }
      } else {
        references.push({
          kind: pattern.reference_kind,
          name: token.text,
          line: line.line,
          start: token.start,
          end: token.end,
          scopeKey: targetScopeKey,
          role: "reference",
        });
      }
    }
  }

  collectSampleFetchReferences(line, scopeKey, references, fetchRules);
  collectTrackAndStatsScopeReferences(line, references);
}

function collectTrackAndStatsScopeReferences(line: ParsedLine, references: SymbolSite[]): void {
  for (let index = 1; index < line.tokens.length; index += 1) {
    const previous = line.tokens[index - 1]?.text.toLowerCase();
    const token = line.tokens[index];
    if (!token) {
      continue;
    }
    if (previous === "track") {
      const slash = token.text.indexOf("/");
      if (slash <= 0) {
        continue;
      }
      references.push({
        kind: "proxy-section",
        name: token.text.slice(0, slash),
        line: line.line,
        start: token.start,
        end: token.start + slash,
        scopeKey: null,
        role: "reference",
        proxyCapabilities: ["backend"],
      });
      continue;
    }
    if (
      index >= 2 &&
      line.tokens[index - 2]?.text.toLowerCase() === "stats" &&
      previous === "scope" &&
      token.text !== "."
    ) {
      references.push({
        kind: "proxy-section",
        name: token.text,
        line: line.line,
        start: token.start,
        end: token.end,
        scopeKey: null,
        role: "reference",
        proxyCapabilities: proxyCapabilitiesForSectionType(line.section ?? ""),
      });
    }
  }
}
