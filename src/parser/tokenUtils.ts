/** Token lookup and directive-matching helpers for parsed lines. */
import { ParsedLine, ParsedToken } from "./index";

/** Token index at a character offset, or null when the cursor is outside all tokens. */
export function tokenAtPosition(
  line: ParsedLine,
  character: number,
): { index: number; token: ParsedToken } | null {
  for (let i = 0; i < line.tokens.length; i += 1) {
    const tok = line.tokens[i];
    if (character >= tok.start && character <= tok.end) {
      return { index: i, token: tok };
    }
  }
  return null;
}

/** Token index at a character offset, including whitespace before the next token. */
export function resolveTokenIndex(
  line: ParsedLine,
  character: number,
): { index: number; token: ParsedToken | null } {
  for (let i = 0; i < line.tokens.length; i += 1) {
    const token = line.tokens[i];
    if (character < token.start) {
      return { index: i, token: null };
    }
    if (character <= token.end) {
      return { index: i, token };
    }
  }
  return { index: line.tokens.length, token: null };
}

/** Token index at a character offset; returns null when outside all tokens. */
export function tokenIndexAtPosition(line: ParsedLine, character: number): number | null {
  return tokenAtPosition(line, character)?.index ?? null;
}

export function lowerToken(token: string): string {
  return token.toLowerCase();
}

/** Strip matching quotes, or a leading quote while the token is still being typed. */
export function unquoteConfigToken(text: string): string {
  if (text.length >= 2) {
    const first = text[0];
    const last = text[text.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return text.slice(1, -1);
    }
  }
  if (text.startsWith('"') || text.startsWith("'")) {
    return text.slice(1);
  }
  return text;
}

export function normalizedOptionToken(token: string): string {
  return lowerToken(unquoteConfigToken(token)).replace(/\*$/, "");
}

export function isWordToken(token: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(token);
}

export function isDirectivePart(token: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9_.-]*$/.test(token);
}

export function isNumberToken(token: string): boolean {
  return /^[0-9]+(?:\.[0-9]+)?(?:[kmgt]?s|ms|m|h|d|k|%)?$/i.test(token);
}

/** HAProxy proxy and ACL names may contain `:`; addresses and paths may not be names. */
export function isProxySectionName(token: string): boolean {
  return /^[A-Za-z0-9_.:-]+$/.test(token);
}

export function isLikelyValue(token: string, conditionals?: Set<string>): boolean {
  if (!token) {
    return true;
  }
  if (token.startsWith("<") && token.endsWith(">")) {
    return true;
  }
  if (token.startsWith('"') || token.startsWith("'")) {
    return true;
  }
  if (token.startsWith("{") || token.startsWith("%[") || token.startsWith("(")) {
    return true;
  }
  // Custom log-format backend names (e.g. be_%[req.hdr(host)], %[var(x)], map(...)).
  if (token.includes("%") || /map\s*\(/i.test(token)) {
    return true;
  }
  if (/^[0-9]/.test(token)) {
    return true;
  }
  if (token.includes(":") || token.includes("/") || token.includes("=")) {
    return true;
  }
  if (token.includes(".") && !isDirectivePart(token)) {
    return true;
  }
  if (conditionals?.has(token.toLowerCase())) {
    return true;
  }
  return false;
}

export function isAddressOrPathToken(token: string): boolean {
  if (token.startsWith('"') || token.startsWith("'")) {
    return true;
  }
  return token.includes(":") || token.includes("/") || token.includes(".") || token.startsWith(":");
}

export interface DirectiveMatch {
  start: number;
  end: number;
  keyword: string;
  matched: boolean;
}

export function joinTokens(tokens: ParsedToken[], start: number, end: number): string {
  let result = "";
  for (let i = start; i <= end; i += 1) {
    result += `${i > start ? " " : ""}${tokens[i].text.toLowerCase()}`;
  }
  return result;
}

function directivePartName(text: string, prefix: string): string {
  // A variable in set-var(check.port) belongs to the action, not its name.
  return /^(http|tcp)-check$/.test(prefix) ? normalizeActionName(text) : text.toLowerCase();
}

export function resolveLongestDirectiveMatch(
  line: ParsedLine,
  allowed: ReadonlySet<string>,
  maxParts = 4,
  noPrefixKeywords?: ReadonlySet<string>,
  modifierPrefixes?: ReadonlySet<string>,
): DirectiveMatch {
  const tokens = line.tokens;
  if (tokens.length === 0) {
    return { start: 0, end: -1, keyword: "", matched: false };
  }

  if (
    modifierPrefixes &&
    tokens.length >= 2 &&
    modifierPrefixes.has(tokens[0].text.toLowerCase())
  ) {
    const inner = resolveLongestDirectiveMatch(
      { ...line, tokens: tokens.slice(1) },
      allowed,
      maxParts,
      undefined,
      modifierPrefixes,
    );
    if (inner.matched && noPrefixKeywords?.has(inner.keyword)) {
      return {
        start: 0,
        end: inner.end + 1,
        keyword: inner.keyword,
        matched: true,
      };
    }
  }

  const limit = Math.min(tokens.length, maxParts);
  const spaceCandidates: string[] = [];
  let spaceCandidate = "";
  let hyphenCandidate = "";
  for (let i = 0; i < limit; i += 1) {
    const lower = directivePartName(tokens[i].text, spaceCandidate);
    spaceCandidate = i === 0 ? lower : `${spaceCandidate} ${lower}`;
    spaceCandidates.push(spaceCandidate);
    if (i <= 1) {
      hyphenCandidate = i === 0 ? lower : `${hyphenCandidate}-${lower}`;
    }
  }

  for (let end = limit - 1; end >= 0; end -= 1) {
    const keyword = spaceCandidates[end] ?? "";
    const hyphen = end === 1 ? hyphenCandidate : "";
    if (allowed.has(keyword) || (end === 1 && allowed.has(hyphen))) {
      return { start: 0, end, keyword: allowed.has(keyword) ? keyword : hyphen, matched: true };
    }
  }

  return resolveAttemptedDirectiveSpan(line, maxParts);
}

export function resolveAttemptedDirectiveSpan(
  line: ParsedLine,
  maxParts = 4,
  conditionals?: Set<string>,
): DirectiveMatch {
  const tokens = line.tokens;
  if (tokens.length === 0) {
    return { start: 0, end: -1, keyword: "", matched: false };
  }

  let end = 0;
  while (end < tokens.length && end < maxParts) {
    const text = tokens[end].text;
    if (end > 0 && isLikelyValue(text, conditionals)) {
      break;
    }
    if (!isDirectivePart(text)) {
      break;
    }
    end += 1;
  }

  // `end` is inclusive: a first word that cannot be a directive, such as `{`, is a span of one.
  end = Math.max(0, end - 1);

  return {
    start: 0,
    end,
    keyword: joinTokens(tokens, 0, end),
    matched: false,
  };
}

export function resolveSubcommandSpan(
  line: ParsedLine,
  allowed: Set<string>,
  prefix: string,
  explicitSubcommands?: Set<string>,
): { start: number; end: number; subcommand: string; matched: boolean } | null {
  const prefixLower = prefix.toLowerCase();
  if (line.tokens[0]?.text.toLowerCase() !== prefixLower || line.tokens.length < 2) {
    return null;
  }

  const subcommands =
    explicitSubcommands ??
    (() => {
      const fromAllowed = new Set<string>();
      const needle = `${prefixLower} `;
      for (const keyword of allowed) {
        if (keyword.startsWith(needle)) {
          fromAllowed.add(keyword.slice(needle.length));
        }
      }
      return fromAllowed;
    })();
  if (subcommands.size === 0) {
    return null;
  }

  for (let end = Math.min(line.tokens.length - 1, 3); end >= 1; end -= 1) {
    const sub = joinTokens(line.tokens, 1, end);
    if (subcommands.has(sub)) {
      return { start: 1, end, subcommand: sub, matched: true };
    }
  }

  let end = 1;
  while (end < line.tokens.length && end < 4 && isDirectivePart(line.tokens[end].text)) {
    end += 1;
  }
  end = Math.max(1, end - 1);
  return {
    start: 1,
    end,
    subcommand: joinTokens(line.tokens, 1, end),
    matched: false,
  };
}

export function resolveDirectiveSpan(
  line: ParsedLine,
  allowed: Set<string>,
): { start: number; end: number } {
  const match = resolveLongestDirectiveMatch(line, allowed);
  return { start: match.start, end: match.end };
}

/** Rule action name from a config token (e.g. set-var(txn.path) -> set-var). */
export function normalizeActionName(token: string): string {
  const lower = normalizedOptionToken(token);
  const paren = lower.indexOf("(");
  if (paren > 0 && lower.endsWith(")")) {
    return lower.slice(0, paren);
  }
  return lower;
}
