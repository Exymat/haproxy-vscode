/** Matches schema reference patterns against token sequences. */
import { ParsedToken } from "./index";
import { ReferencePattern } from "../schema/types";

export interface ReferencePatternMatch {
  start: number;
  targetIndex: number;
  targetToken: ParsedToken;
}

const loweredMatchTokens = new WeakMap<ReferencePattern, string[]>();

function matchTokensLower(pattern: ReferencePattern): string[] {
  const cached = loweredMatchTokens.get(pattern);
  if (cached) {
    return cached;
  }
  const lowered = pattern.match_tokens.map((token) => token.toLowerCase());
  loweredMatchTokens.set(pattern, lowered);
  return lowered;
}

function tokensMatchPattern(tokens: ParsedToken[], start: number, matchTokens: string[]): boolean {
  for (let i = 0; i < matchTokens.length; i += 1) {
    const expected = matchTokens[i];
    if (expected === "*") {
      continue;
    }
    if (tokens[start + i]?.text.toLowerCase() !== expected) {
      return false;
    }
  }
  return true;
}

function adjustedTargetToken(
  token: ParsedToken,
  pattern: ReferencePattern,
): ParsedToken | undefined {
  const prefix = pattern.target_prefix;
  if (!prefix) {
    return token;
  }
  if (!token.text.toLowerCase().startsWith(prefix.toLowerCase())) {
    return undefined;
  }
  const text = token.text.slice(prefix.length);
  if (!text) {
    return undefined;
  }
  return {
    text,
    start: token.start + prefix.length,
    end: token.end,
  };
}

/** All sliding-window matches for a reference pattern on a token line. */
export function findReferencePatternMatches(
  tokens: ParsedToken[],
  pattern: ReferencePattern,
): ReferencePatternMatch[] {
  const matchLength = pattern.match_tokens.length;
  if (matchLength === 0 || tokens.length <= pattern.target_token_index) {
    return [];
  }

  const hits: ReferencePatternMatch[] = [];
  const matchTokens = matchTokensLower(pattern);
  const startCount = pattern.scope === "section-header" ? 1 : tokens.length - matchLength + 1;
  for (let start = 0; start < startCount; start += 1) {
    if (!tokensMatchPattern(tokens, start, matchTokens)) {
      continue;
    }
    const targetIndex = start + pattern.target_token_index;
    const rawTargetToken = tokens[targetIndex];
    if (!rawTargetToken) {
      continue;
    }
    const targetToken = adjustedTargetToken(rawTargetToken, pattern);
    if (!targetToken) {
      continue;
    }
    hits.push({ start, targetIndex, targetToken });
  }
  return hits;
}

/** First match whose target token index equals the given index. */
export function findReferencePatternAtToken(
  tokens: ParsedToken[],
  pattern: ReferencePattern,
  tokenIndex: number,
): ReferencePatternMatch | null {
  for (const hit of findReferencePatternMatches(tokens, pattern)) {
    if (hit.targetIndex === tokenIndex) {
      return hit;
    }
  }
  return null;
}
