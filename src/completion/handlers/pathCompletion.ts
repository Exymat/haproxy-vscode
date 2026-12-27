/** Offers filesystem path completions for directive arguments marked as paths. */
import * as vscode from "vscode";

import { slotForPosition } from "../../diagnostics/argumentSlotValidation";
import { getKeywordFromSchema } from "../../language/directiveUtils";
import {
  directiveArgumentPosition,
  getLineSemanticContext,
} from "../../parser/lineSemanticContext";
import { SchemaKeyword } from "../../schema/types";
import { lineOptionGroupForKind } from "../../schema/semantic";
import { CompletionContext } from "../types";

const MAX_PATH_RESULTS = 100;
const MAX_PATH_SCAN_RESULTS = 1000;
const CACHE_TTL_MS = 5000;
export const PATH_SEARCH_CACHE_LIMIT = 32;

interface PathSearchCacheEntry {
  expiresAt: number;
  uris: Thenable<vscode.Uri[]>;
}

const pathSearchCache = new Map<string, PathSearchCacheEntry>();

function prunePathSearchCache(now: number): void {
  for (const [key, entry] of pathSearchCache) {
    if (entry.expiresAt <= now) {
      pathSearchCache.delete(key);
    }
  }
  while (pathSearchCache.size > PATH_SEARCH_CACHE_LIMIT) {
    const oldest = pathSearchCache.keys().next().value;
    pathSearchCache.delete(oldest ?? "");
  }
}

export function pathSearchCacheSize(): number {
  prunePathSearchCache(Date.now());
  return pathSearchCache.size;
}

function pathPrefix(partial: string): string {
  return partial.replace(/^['"]|['"]$/g, "");
}

function quotePath(path: string): string {
  if (!/[\s#'"\\]/.test(path)) {
    return path;
  }
  return `"${path
    .replace(/[\\"$]/g, "\\$&")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")}"`;
}

function fileName(uri: vscode.Uri): string {
  const parts = uri.fsPath.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] ?? uri.fsPath;
}

function pathMatchesPrefix(candidate: string, prefix: string): boolean {
  if (!prefix) {
    return true;
  }
  return candidate.toLowerCase().includes(prefix.toLowerCase());
}

function pathSlotForKeyword(
  keyword: { argument_model?: SchemaKeyword["argument_model"] } | undefined,
  position: number,
): boolean {
  const model = keyword?.argument_model;
  if (!model) {
    return false;
  }
  return slotForPosition(model, position)?.value_kind === "path";
}

function resolvePathKeyword(
  cc: CompletionContext,
  semantic: NonNullable<ReturnType<typeof getLineSemanticContext>>,
): string | null {
  const directiveKeyword = semantic.directive.keyword.toLowerCase();
  if (pathSlotForKeyword(semantic.resolvedSchemaKeyword, directiveArgumentPosition(semantic))) {
    return directiveKeyword;
  }

  const tokenIndex = semantic.ctx.tokenIndex;
  for (let index = tokenIndex - 1; index > semantic.directive.end; index -= 1) {
    const keyword = semantic.ctx.line.tokens[index].text.toLowerCase();
    const schemaKeyword = getKeywordFromSchema(cc.schema, keyword, semantic.ctx.line.section);
    if (pathSlotForKeyword(schemaKeyword, tokenIndex - index - 1)) {
      return keyword;
    }
  }
  return null;
}

function escapeGlobText(value: string): string {
  return value.replace(/([*?[\]{}])/g, "[$1]");
}

function pathSearchPattern(prefix: string): string {
  const leaf = prefix.replace(/\\/g, "/").split("/").at(-1) ?? "";
  return leaf ? `**/*${escapeGlobText(leaf)}*` : "**/*";
}

function cachedWorkspaceFiles(
  folder: vscode.WorkspaceFolder | undefined,
  pattern: string,
): Thenable<vscode.Uri[]> {
  const key = `${folder?.uri.toString() ?? ""}\0${pattern}`;
  const now = Date.now();
  prunePathSearchCache(now);
  const cached = pathSearchCache.get(key);
  if (cached && cached.expiresAt > now) {
    pathSearchCache.delete(key);
    pathSearchCache.set(key, cached);
    return cached.uris;
  }
  const include = folder ? new vscode.RelativePattern(folder, pattern) : pattern;
  const uris = Promise.resolve(
    vscode.workspace.findFiles(
      include,
      "**/{node_modules,.git,dist,out,vendor}/**",
      MAX_PATH_SCAN_RESULTS,
    ),
  ).then(
    (found) => found,
    () => {
      pathSearchCache.delete(key);
      return [];
    },
  );
  pathSearchCache.delete(key);
  pathSearchCache.set(key, { expiresAt: now + CACHE_TTL_MS, uris });
  prunePathSearchCache(now);
  return uris;
}

export function clearPathCompletionCache(): void {
  pathSearchCache.clear();
}

function isCancelled(token?: vscode.CancellationToken): boolean {
  return token?.isCancellationRequested === true;
}

export async function tryPathCompletion(
  cc: CompletionContext,
  cancellation?: vscode.CancellationToken,
): Promise<vscode.CompletionItem[] | null> {
  if (cc.ctx.kind !== "directive-argument" && !lineOptionGroupForKind(cc.schema, cc.ctx.kind)) {
    return null;
  }

  const semantic = getLineSemanticContext(cc.document, cc.position, cc.schema, cc.data);
  if (!semantic?.directive.matched) {
    return null;
  }

  const keyword = resolvePathKeyword(cc, semantic);
  if (!keyword) {
    return null;
  }

  const folder = vscode.workspace.getWorkspaceFolder(cc.document.uri);
  const token = semantic.ctx.token;
  const prefix = pathPrefix(
    token?.text.slice(0, cc.position.character - token.start) ?? cc.partial,
  );
  if (isCancelled(cancellation)) {
    return [];
  }
  const uris = await cachedWorkspaceFiles(folder, pathSearchPattern(prefix));
  if (isCancelled(cancellation)) {
    return [];
  }
  const items: vscode.CompletionItem[] = [];
  for (const uri of uris) {
    const name = fileName(uri);
    if (
      !pathMatchesPrefix(name, prefix) &&
      !pathMatchesPrefix(uri.fsPath.replace(/\\/g, "/"), prefix)
    ) {
      continue;
    }
    const relative = (folder ? vscode.workspace.asRelativePath(uri, false) : uri.fsPath).replace(
      /\\/g,
      "/",
    );
    const item = new vscode.CompletionItem(relative, vscode.CompletionItemKind.File);
    item.detail = keyword;
    item.insertText = quotePath(relative);
    item.range = new vscode.Range(
      cc.position.line,
      token?.start ?? cc.position.character,
      cc.position.line,
      token?.end ?? cc.position.character,
    );
    items.push(item);
    if (items.length >= MAX_PATH_RESULTS) {
      break;
    }
  }

  return items.length > 0 ? items : null;
}
