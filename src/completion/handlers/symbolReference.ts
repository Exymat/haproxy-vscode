/** Completes symbol names expected at the cursor from the symbol index. */
import * as vscode from "vscode";

import { filterByPrefix } from "../helpers";
import { RUNTIME_VARIABLE_SCOPES } from "../../core/runtimeVariables";
import { HaproxySchema } from "../../schema/types";
import {
  getSymbolIndex,
  getWorkspaceSymbolIndex,
  listDefinitionNames,
  resolveExpectedSymbolReferenceAtCompletion,
  ProxyCapability,
  SymbolKind,
  workspaceUriKey,
} from "../../symbolIndex";
import { siteMatchesProxyCapabilities, symbolScope } from "../../symbolIndex/types";
import { expectedReferenceAtTokenIndex } from "../../symbolIndex/expectedReference";
import { CompletionContext } from "../types";

const SYMBOL_KIND_DETAIL: Record<string, string> = {
  "proxy-section": "backend",
  "defaults-profile": "defaults profile",
  server: "server",
  "stick-table": "stick table",
  "server-template": "server template",
  acl: "ACL",
  filter: "filter",
  cache: "cache",
  userlist: "userlist",
  resolvers: "resolvers",
  peers: "peers",
  mailers: "mailers",
  "http-errors": "http-errors",
  ring: "ring",
  "fcgi-app": "fcgi-app",
  healthcheck: "healthcheck",
  acme: "acme",
  "log-profile": "log-profile",
  "log-forward": "log-forward",
  "crt-store": "crt-store",
  traces: "traces",
  program: "program",
  peer: "peer",
  mailer: "mailer",
  nameserver: "nameserver",
  "environment-variable": "environment variable",
  variable: "variable",
};

const SYMBOL_KIND_ITEM_KIND: Record<string, vscode.CompletionItemKind> = {
  "proxy-section": vscode.CompletionItemKind.Class,
  "defaults-profile": vscode.CompletionItemKind.Interface,
  server: vscode.CompletionItemKind.Property,
  "server-template": vscode.CompletionItemKind.Property,
  acl: vscode.CompletionItemKind.Variable,
  filter: vscode.CompletionItemKind.Method,
  cache: vscode.CompletionItemKind.Struct,
  userlist: vscode.CompletionItemKind.Enum,
  resolvers: vscode.CompletionItemKind.Reference,
  peers: vscode.CompletionItemKind.Reference,
  mailers: vscode.CompletionItemKind.Reference,
  "http-errors": vscode.CompletionItemKind.Reference,
  ring: vscode.CompletionItemKind.Reference,
  "fcgi-app": vscode.CompletionItemKind.Reference,
  healthcheck: vscode.CompletionItemKind.Reference,
  acme: vscode.CompletionItemKind.Reference,
  "log-profile": vscode.CompletionItemKind.Reference,
  "log-forward": vscode.CompletionItemKind.Reference,
  "crt-store": vscode.CompletionItemKind.Reference,
  traces: vscode.CompletionItemKind.Reference,
  program: vscode.CompletionItemKind.Reference,
  peer: vscode.CompletionItemKind.Property,
  mailer: vscode.CompletionItemKind.Property,
  nameserver: vscode.CompletionItemKind.Property,
  "environment-variable": vscode.CompletionItemKind.Constant,
  variable: vscode.CompletionItemKind.Variable,
};

function predefinedAclNames(schema: HaproxySchema): string[] {
  return schema.tokens.acl_predefined ?? [];
}

function workspaceDefinitionNames(
  workspaceIndex: NonNullable<ReturnType<typeof getWorkspaceSymbolIndex>>,
  kind: SymbolKind,
  scopeKey: string | null,
  proxyCapabilities?: readonly ProxyCapability[],
): string[] {
  const names = new Set<string>();
  for (const defs of workspaceIndex.definitions.values()) {
    for (const site of defs) {
      if (site.kind !== kind || site.role !== "definition") {
        continue;
      }
      if (
        workspaceIndex.scopedSymbolKinds.has(kind) &&
        symbolScope(kind, site.scopeKey) !== symbolScope(kind, scopeKey)
      ) {
        continue;
      }
      if (!siteMatchesProxyCapabilities(site, proxyCapabilities)) {
        continue;
      }
      names.add(site.name);
    }
  }
  return [...names];
}

function symbolCandidateNames(
  document: vscode.TextDocument,
  schema: HaproxySchema,
  kind: SymbolKind,
  scopeKey: string | null,
  maxLines: number,
  proxyCapabilities?: readonly ProxyCapability[],
): string[] {
  const index = getSymbolIndex(document, schema, maxLines);
  if (!index) {
    return kind === "acl" ? predefinedAclNames(schema) : [];
  }

  const names = new Set(listDefinitionNames(index, kind, scopeKey, proxyCapabilities));
  const workspaceIndex = getWorkspaceSymbolIndex(document);
  if (workspaceIndex?.documents.has(workspaceUriKey(document.uri))) {
    for (const name of workspaceDefinitionNames(
      workspaceIndex,
      kind,
      scopeKey,
      proxyCapabilities,
    )) {
      names.add(name);
    }
  }

  if (kind === "acl") {
    for (const name of predefinedAclNames(schema)) {
      names.add(name);
    }
  }

  return [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

export function trySymbolReferenceCompletion(
  cc: CompletionContext,
  maxLines: number,
): vscode.CompletionItem[] | null {
  // No definition lookup in local mode. The section is only a scope marker for
  // predefined ACLs and variable scopes, never a key into the workspace index.
  const expected = cc.local
    ? expectedReferenceAtTokenIndex(
        cc.ctx.line,
        cc.ctx.tokenIndex,
        cc.position.character,
        cc.schema,
        cc.ctx.line.section,
      )
    : resolveExpectedSymbolReferenceAtCompletion(cc.document, cc.position, cc.schema);
  if (!expected) {
    return null;
  }

  const names = symbolCandidateNames(
    cc.document,
    cc.schema,
    expected.kind,
    expected.scopeKey,
    maxLines,
    expected.proxyCapabilities,
  );
  if (expected.ownerKind) {
    const owners = symbolCandidateNames(
      cc.document,
      cc.schema,
      expected.ownerKind,
      null,
      maxLines,
      expected.ownerKind === "proxy-section" ? ["backend"] : undefined,
    );
    names.push(...owners.map((owner) => owner + "/"));
  }
  const filtered = filterByPrefix(names, cc.partial);
  const items = filtered.map((name) => {
    const item = new vscode.CompletionItem(
      name,
      SYMBOL_KIND_ITEM_KIND[expected.kind] ?? vscode.CompletionItemKind.Value,
    );
    item.detail =
      expected.ownerKind && name.endsWith("/")
        ? SYMBOL_KIND_DETAIL[expected.ownerKind]
        : (expected.proxyCapabilities?.[0] ?? SYMBOL_KIND_DETAIL[expected.kind] ?? expected.kind);
    return item;
  });

  const line = cc.document.lineAt(cc.position.line).text;
  if (
    /\bstats\s+scope\s+\S*$/i.test(line.slice(0, cc.position.character)) &&
    ".".startsWith(cc.partial)
  ) {
    items.push(new vscode.CompletionItem(".", vscode.CompletionItemKind.Value));
  }

  if (expected.kind === "variable") {
    for (const scope of RUNTIME_VARIABLE_SCOPES) {
      const label = `${scope}.`;
      if (cc.partial && !label.toLowerCase().startsWith(cc.partial.toLowerCase())) {
        continue;
      }
      const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Enum);
      item.detail = "variable scope";
      items.push(item);
    }
  }

  if (items.length === 0) {
    return [];
  }

  return items;
}
