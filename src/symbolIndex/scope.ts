/** Computes per-line proxy scope keys from section headers. */
import { ParsedLine } from "../parser";
import { unquoteConfigToken } from "../parser/tokenUtils";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../parser/conditionalDirectives";
import { isTopLevelSectionHeader as isTopLevelSectionHeaderImpl } from "../language/sectionUtils";
import { HaproxySchema } from "../schema/types";

import { proxyScopeKey, proxySectionSet } from "./types";

const isTopLevelSectionHeader = isTopLevelSectionHeaderImpl;

export function buildScopeKeyByLine(
  parsed: ParsedLine[],
  schema: HaproxySchema,
): (string | null)[] {
  const scopeKeyByLine: (string | null)[] = Array.from({ length: parsed.length }, () => null);
  const proxySections = proxySectionSet(schema);
  const state = { currentScopeKey: null as string | null };
  const branchInfoByLine = conditionalBranchInfoForDocument(parsed);
  for (const line of parsed) {
    if (isInactiveConditionalBranch(branchInfoByLine[line.line]?.branchState ?? "active")) {
      scopeKeyByLine[line.line] = state.currentScopeKey;
      continue;
    }
    scopeKeyByLine[line.line] = updateScopeKeyForLine(line, proxySections, state);
  }
  return scopeKeyByLine;
}

export function scopeKeyAtLine(
  parsed: ParsedLine[],
  lineNo: number,
  schema: HaproxySchema,
  scopeKeyByLine?: (string | null)[],
): string | null {
  if (scopeKeyByLine) {
    return scopeKeyByLine[lineNo] ?? null;
  }
  const proxySections = proxySectionSet(schema);
  const branches = conditionalBranchInfoForDocument(parsed);
  for (let i = Math.min(lineNo, parsed.length - 1); i >= 0; i -= 1) {
    const line = parsed[i];
    if (
      !line ||
      !isTopLevelSectionHeader(line) ||
      isInactiveConditionalBranch(branches[line.line]?.branchState ?? "active")
    ) {
      continue;
    }
    return updateScopeKeyForLine(line, proxySections, { currentScopeKey: null });
  }
  return null;
}

export function updateScopeKeyForLine(
  line: ParsedLine,
  proxySections: Set<string>,
  state: { currentScopeKey: string | null },
): string | null {
  if (isTopLevelSectionHeader(line) && line.tokens.length >= 2) {
    const sectionType = line.tokens[0].text.toLowerCase();
    state.currentScopeKey =
      proxySections.has(sectionType) || sectionType === "peers"
        ? proxyScopeKey(sectionType, unquoteConfigToken(line.tokens[1].text))
        : null;
  } else if (isTopLevelSectionHeader(line)) {
    state.currentScopeKey = null;
  }
  return state.currentScopeKey;
}
