/** Collects ACL name references from condition expressions on parsed lines. */
import { ParsedLine } from "../parser";
import { HaproxySchema } from "../schema/types";

import { SymbolSite } from "./types";

function aclConditionIntroducer(text: string, aclOperators: Set<string>): boolean {
  const lower = text.toLowerCase();
  return lower === "if" || lower === "unless" || aclOperators.has(lower);
}

function withoutNegation(text: string): string {
  return text.replace(/^!+/, "");
}

function isPlainAclNameToken(text: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(text);
}

function braceDepthAt(
  tokens: ParsedLine["tokens"],
  tokenIndex: number,
  conditionStart: number,
): number {
  let depth = 0;
  for (let i = conditionStart; i < tokenIndex; i += 1) {
    const text = withoutNegation(tokens[i]?.text ?? "");
    if (text === "{") {
      depth += 1;
    } else if (text === "}") {
      depth -= 1;
    }
  }
  return depth;
}

function aclReferenceContextAfterPrev(
  prev: string | undefined,
  aclOperators: Set<string>,
): boolean {
  if (!prev) {
    return false;
  }
  if (
    aclConditionIntroducer(withoutNegation(prev), aclOperators) ||
    prev === "}" ||
    withoutNegation(prev) === "" ||
    prev === "(" ||
    prev === ")"
  ) {
    return true;
  }
  return isPlainAclNameToken(withoutNegation(prev));
}

function aclConditionStartIndex(tokens: ParsedLine["tokens"]): number | null {
  for (let i = 0; i < tokens.length; i += 1) {
    const lower = tokens[i]?.text.toLowerCase();
    if (lower === "if" || lower === "unless") {
      return i + 1;
    }
  }
  return null;
}

export function aclReferenceExpectedAt(
  _schema: HaproxySchema,
  line: ParsedLine,
  tokenIndex: number,
  aclOperators: Set<string>,
  _fetchNames: Set<string>,
  _aclCriteria: Set<string>,
): boolean {
  const tokens = line.tokens;
  const conditionStart = aclConditionStartIndex(tokens);
  if (conditionStart === null || tokenIndex < conditionStart) {
    return false;
  }

  const braceDepth = braceDepthAt(tokens, tokenIndex, conditionStart);
  if (braceDepth > 0) {
    return false;
  }

  const token = tokens[tokenIndex];
  const prev = tokens[tokenIndex - 1]?.text;

  if (token) {
    const name = withoutNegation(token.text);
    return (
      isPlainAclNameToken(name) &&
      !aclOperators.has(name.toLowerCase()) &&
      aclReferenceContextAfterPrev(prev, aclOperators)
    );
  }

  return aclReferenceContextAfterPrev(prev, aclOperators);
}

export function aclReferenceAt(
  schema: HaproxySchema,
  line: ParsedLine,
  tokenIndex: number,
  aclOperators: Set<string>,
  _fetchNames: Set<string>,
  _aclCriteria: Set<string>,
): { name: string; tokenIndex: number; start: number; end: number } | null {
  const tokens = line.tokens;
  const token = tokens[tokenIndex];
  if (
    !token ||
    !aclReferenceExpectedAt(schema, line, tokenIndex, aclOperators, _fetchNames, _aclCriteria)
  ) {
    return null;
  }
  const name = withoutNegation(token.text);
  if (predefinedAclNames(schema).has(name)) {
    return null;
  }
  return { name, tokenIndex, start: token.end - name.length, end: token.end };
}

const predefinedAclCache = new WeakMap<HaproxySchema, Set<string>>();

function predefinedAclNames(schema: HaproxySchema): Set<string> {
  const cached = predefinedAclCache.get(schema);
  if (cached) {
    return cached;
  }
  const names = new Set(schema.tokens.acl_predefined ?? []);
  predefinedAclCache.set(schema, names);
  return names;
}

export function collectAclReferences(
  line: ParsedLine,
  scopeKey: string | null,
  references: SymbolSite[],
  schema: HaproxySchema,
  aclOperators: Set<string>,
  _fetchNames: Set<string>,
  _aclCriteria: Set<string>,
): void {
  if (!scopeKey) {
    return;
  }
  const tokens = line.tokens;
  const conditionStart = aclConditionStartIndex(tokens);
  if (conditionStart === null) {
    return;
  }
  const predefined = predefinedAclNames(schema);
  let braceDepth = 0;
  for (let i = conditionStart; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token) {
      continue;
    }
    const name = withoutNegation(token.text);
    if (name === "{") {
      braceDepth += 1;
      continue;
    }
    if (name === "}") {
      braceDepth -= 1;
      continue;
    }
    if (braceDepth > 0) {
      continue;
    }
    if (
      !isPlainAclNameToken(name) ||
      aclOperators.has(name.toLowerCase()) ||
      !aclReferenceContextAfterPrev(tokens[i - 1]?.text, aclOperators) ||
      predefined.has(name)
    ) {
      continue;
    }
    references.push({
      kind: "acl",
      name,
      line: line.line,
      start: token.end - name.length,
      end: token.end,
      scopeKey,
      role: "reference",
    });
  }
}
