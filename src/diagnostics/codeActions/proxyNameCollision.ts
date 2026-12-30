/** Quick fix that splits a shared frontend/backend name into FE_ and BE_ prefixes. */

import * as vscode from "vscode";
import {
  isDocumentWorkspaceIndexCapped,
  isDocumentWorkspaceIndexIncomplete,
} from "../../symbolIndex/workspaceState";

import { DIAG_SOURCE } from "../diagnosticUtils";
import { diagnosticCodeText } from "../diagnosticSuppressions";
import { PROXY_NAME_COLLISION_CODE } from "../proxyNameCollisionDiagnostics";
import { commentStartIndex, tokenizeLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import { sectionHeaderSet } from "../../schema/layout";
import {
  findAllSites,
  findDefinitions,
  findWorkspaceDefinitions,
  findWorkspaceReferences,
  getSymbolIndex,
  getWorkspaceSymbolIndex,
  workspaceUriKey,
} from "../../symbolIndex";
import type { ProxyCapability, SymbolSite } from "../../symbolIndex/types";
import type { WorkspaceSymbolIndex, WorkspaceSymbolSite } from "../../symbolIndex/workspace";

const FRONTEND_FETCHES = new Set(["fe_conn", "fe_req_rate", "fe_sess_rate"]);
const BACKEND_FETCHES = new Set([
  "avg_queue",
  "be_conn",
  "be_conn_free",
  "be_sess_rate",
  "connslots",
  "nbsrv",
  "queue",
]);
const SERVER_FETCHES = new Set([
  "srv_conn",
  "srv_conn_free",
  "srv_is_up",
  "srv_iweight",
  "srv_queue",
  "srv_sess_rate",
  "srv_uweight",
  "srv_weight",
]);

interface TextFile {
  uri: vscode.Uri;
  uriKey: string;
  lineTexts: string[];
}

interface LocatedSite {
  uri: vscode.Uri;
  uriKey: string;
  line: number;
  start: number;
  end: number;
  role: "definition" | "reference";
  proxyCapabilities?: readonly ProxyCapability[];
}

interface TextChange {
  uri: vscode.Uri;
  uriKey: string;
  line: number;
  start: number;
  end: number;
  newText: string;
}

function isOnlyCapability(
  capabilities: readonly ProxyCapability[] | undefined,
  capability: ProxyCapability,
): boolean {
  return !!capabilities && capabilities.length === 1 && capabilities[0] === capability;
}

function isListen(capabilities: readonly ProxyCapability[] | undefined): boolean {
  return !!capabilities && capabilities.includes("frontend") && capabilities.includes("backend");
}

function collisionName(
  document: vscode.TextDocument,
  diagnostic: vscode.Diagnostic,
): string | null {
  if (diagnostic.source && diagnostic.source !== DIAG_SOURCE) {
    return null;
  }
  if (diagnosticCodeText(diagnostic.code)?.toLowerCase() !== PROXY_NAME_COLLISION_CODE) {
    return null;
  }
  if (diagnostic.range.start.line !== diagnostic.range.end.line) {
    return null;
  }
  const lineNo = diagnostic.range.start.line;
  if (lineNo < 0 || lineNo >= document.lineCount) {
    return null;
  }
  const text = document.lineAt(lineNo).text;
  const start = diagnostic.range.start.character;
  const end = diagnostic.range.end.character;
  if (start < 0 || end > text.length || start >= end) {
    return null;
  }
  const name = text.slice(start, end);
  if (/\s/.test(name)) {
    return null;
  }
  return name;
}

function locateWorkspaceSite(site: WorkspaceSymbolSite): LocatedSite {
  return {
    uri: site.uri,
    uriKey: site.uriKey,
    line: site.line,
    start: site.start,
    end: site.end,
    role: site.role,
    proxyCapabilities: site.proxyCapabilities,
  };
}

function locateLocalSite(site: SymbolSite, uri: vscode.Uri, uriKey: string): LocatedSite {
  return {
    uri,
    uriKey,
    line: site.line,
    start: site.start,
    end: site.end,
    role: site.role,
    proxyCapabilities: site.proxyCapabilities,
  };
}

function filesFromWorkspace(workspace: WorkspaceSymbolIndex): Map<string, TextFile> {
  const files = new Map<string, TextFile>();
  for (const entry of workspace.documents.values()) {
    files.set(entry.uriKey, {
      uri: entry.uri,
      uriKey: entry.uriKey,
      lineTexts: entry.lineTexts,
    });
  }
  return files;
}

function fileFromDocument(document: vscode.TextDocument): Map<string, TextFile> {
  const uriKey = workspaceUriKey(document.uri);
  const lineTexts: string[] = [];
  for (let line = 0; line < document.lineCount; line += 1) {
    lineTexts.push(document.lineAt(line).text);
  }
  return new Map([[uriKey, { uri: document.uri, uriKey, lineTexts }]]);
}

function sectionDeclaresStickTable(
  lineTexts: string[],
  headerLine: number,
  headers: Set<string>,
): boolean {
  for (let line = headerLine + 1; line < lineTexts.length; line += 1) {
    const keyword = tokenizeLine(lineTexts[line])[0]?.text.toLowerCase();
    if (!keyword) {
      continue;
    }
    if (headers.has(keyword)) {
      return false;
    }
    if (keyword === "stick-table") {
      return true;
    }
  }
  return false;
}

function declaresStickTable(
  files: Map<string, TextFile>,
  site: LocatedSite,
  headers: Set<string>,
): boolean {
  const lineTexts = files.get(site.uriKey)?.lineTexts;
  if (!lineTexts) {
    return false;
  }
  return sectionDeclaresStickTable(lineTexts, site.line, headers);
}

function previousTokenIsTable(line: string, site: LocatedSite): boolean {
  const tokens = tokenizeLine(line);
  const index = tokens.findIndex((token) => token.start === site.start && token.end === site.end);
  return index > 0 && tokens[index - 1].text.toLowerCase() === "table";
}

function isTableReference(files: Map<string, TextFile>, site: LocatedSite): boolean {
  const line = files.get(site.uriKey)?.lineTexts[site.line];
  return line !== undefined && previousTokenIsTable(line, site);
}

function rangesOverlap(left: TextChange, right: TextChange): boolean {
  return (
    left.uriKey === right.uriKey &&
    left.line === right.line &&
    left.start < right.end &&
    right.start < left.end
  );
}

function addChange(changes: TextChange[], change: TextChange): void {
  if (changes.some((existing) => rangesOverlap(existing, change))) {
    return;
  }
  changes.push(change);
}

function changeForSite(site: LocatedSite, newText: string): TextChange {
  return {
    uri: site.uri,
    uriKey: site.uriKey,
    line: site.line,
    start: site.start,
    end: site.end,
    newText,
  };
}

function tableNameFor(
  name: string,
  frontend: LocatedSite,
  backend: LocatedSite,
  files: Map<string, TextFile>,
  headers: Set<string>,
): string {
  const frontendHasTable = declaresStickTable(files, frontend, headers);
  const backendHasTable = declaresStickTable(files, backend, headers);
  if (frontendHasTable && !backendHasTable) {
    return `FE_${name}`;
  }
  return `BE_${name}`;
}

function addFetchChange(
  changes: TextChange[],
  file: TextFile,
  line: number,
  match: RegExpExecArray,
  inner: string,
  replacement: string,
  length: number,
): void {
  const leading = inner.length - inner.trimStart().length;
  const start = match.index + match[1].length + 1 + leading;
  addChange(changes, {
    uri: file.uri,
    uriKey: file.uriKey,
    line,
    start,
    end: start + length,
    newText: replacement,
  });
}

function scanFetches(changes: TextChange[], file: TextFile, name: string): void {
  const pattern = /(?<![A-Za-z0-9_.])([A-Za-z_][\w.]*)\(([^)]*)\)/g;
  file.lineTexts.forEach((lineText, line) => {
    const commentAt = commentStartIndex(lineText);
    const source = commentAt < 0 ? lineText : lineText.slice(0, commentAt);
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      const fetch = match[1].toLowerCase();
      const inner = match[2];
      const trimmed = inner.trim();
      if (FRONTEND_FETCHES.has(fetch) && trimmed === name) {
        addFetchChange(changes, file, line, match, inner, `FE_${name}`, trimmed.length);
      } else if (BACKEND_FETCHES.has(fetch) && trimmed === name) {
        addFetchChange(changes, file, line, match, inner, `BE_${name}`, trimmed.length);
      } else if (SERVER_FETCHES.has(fetch) && trimmed.startsWith(`${name}/`)) {
        addFetchChange(changes, file, line, match, inner, `BE_${name}`, name.length);
      }
    }
  });
}

function scanStatsScope(changes: TextChange[], file: TextFile, name: string): void {
  file.lineTexts.forEach((lineText, line) => {
    const tokens = tokenizeLine(lineText);
    for (let index = 2; index < tokens.length; index += 1) {
      if (tokens[index - 2].text.toLowerCase() !== "stats") {
        continue;
      }
      if (tokens[index - 1].text.toLowerCase() !== "scope") {
        continue;
      }
      const token = tokens[index];
      if (token.text !== name) {
        continue;
      }
      addChange(changes, {
        uri: file.uri,
        uriKey: file.uriKey,
        line,
        start: token.start,
        end: token.end,
        newText: `BE_${name}`,
      });
    }
  });
}

function scanTrack(changes: TextChange[], file: TextFile, name: string): void {
  const prefix = `${name}/`;
  file.lineTexts.forEach((lineText, line) => {
    const tokens = tokenizeLine(lineText);
    for (let index = 1; index < tokens.length; index += 1) {
      if (tokens[index - 1].text.toLowerCase() !== "track") {
        continue;
      }
      const token = tokens[index];
      if (!token.text.startsWith(prefix)) {
        continue;
      }
      addChange(changes, {
        uri: file.uri,
        uriKey: file.uriKey,
        line,
        start: token.start,
        end: token.start + name.length,
        newText: `BE_${name}`,
      });
    }
  });
}

function proxyTargetTaken(names: string[], defined: (target: string) => boolean): boolean {
  return names.some(defined);
}

function buildRenameChanges(
  name: string,
  files: Map<string, TextFile>,
  sites: LocatedSite[],
  peerCount: number,
  headers: Set<string>,
): TextChange[] | null {
  const definitions = sites.filter((site) => site.role === "definition");
  const frontends = definitions.filter((site) =>
    isOnlyCapability(site.proxyCapabilities, "frontend"),
  );
  const backends = definitions.filter((site) =>
    isOnlyCapability(site.proxyCapabilities, "backend"),
  );
  const listens = definitions.filter((site) => isListen(site.proxyCapabilities));
  if (frontends.length !== 1 || backends.length !== 1 || listens.length > 0) {
    return null;
  }

  const frontendName = `FE_${name}`;
  const backendName = `BE_${name}`;
  const tableName = tableNameFor(name, frontends[0], backends[0], files, headers);
  const changes: TextChange[] = [];

  for (const site of sites) {
    if (site.role === "definition") {
      if (isOnlyCapability(site.proxyCapabilities, "frontend")) {
        addChange(changes, changeForSite(site, frontendName));
      } else if (isOnlyCapability(site.proxyCapabilities, "backend")) {
        addChange(changes, changeForSite(site, backendName));
      }
      continue;
    }
    if (isOnlyCapability(site.proxyCapabilities, "backend")) {
      addChange(changes, changeForSite(site, backendName));
      continue;
    }
    if (peerCount === 0 && isTableReference(files, site)) {
      addChange(changes, changeForSite(site, tableName));
    }
  }

  for (const file of files.values()) {
    scanFetches(changes, file, name);
    scanStatsScope(changes, file, name);
    scanTrack(changes, file, name);
  }
  return changes;
}

function toWorkspaceEdit(changes: TextChange[]): vscode.WorkspaceEdit {
  const edit = new vscode.WorkspaceEdit();
  for (const change of changes) {
    edit.replace(
      change.uri,
      new vscode.Range(change.line, change.start, change.line, change.end),
      change.newText,
    );
  }
  return edit;
}

function appendRenameActions(
  actions: vscode.CodeAction[],
  document: vscode.TextDocument,
  context: vscode.CodeActionContext,
  names: string[],
  files: Map<string, TextFile>,
  headers: Set<string>,
  sitesFor: (name: string) => LocatedSite[],
  peersFor: (name: string) => number,
  targetTaken: (name: string) => boolean,
): void {
  for (const name of names) {
    if (targetTaken(name)) {
      continue;
    }
    const changes = buildRenameChanges(name, files, sitesFor(name), peersFor(name), headers);
    if (!changes) {
      continue;
    }
    const action = new vscode.CodeAction(
      `Rename frontend '${name}' to 'FE_${name}' and backend '${name}' to 'BE_${name}'`,
      vscode.CodeActionKind.QuickFix,
    );
    action.isPreferred = true;
    action.diagnostics = context.diagnostics.filter(
      (diagnostic) => collisionName(document, diagnostic) === name,
    );
    action.edit = toWorkspaceEdit(changes);
    actions.push(action);
  }
}

export function provideProxyNameCollisionCodeActions(
  document: vscode.TextDocument,
  context: vscode.CodeActionContext,
  schema: HaproxySchema,
  maxSymbolLines: number,
): vscode.CodeAction[] {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const diagnostic of context.diagnostics) {
    const name = collisionName(document, diagnostic);
    if (!name || seen.has(name)) {
      continue;
    }
    seen.add(name);
    names.push(name);
  }
  if (
    names.length === 0 ||
    isDocumentWorkspaceIndexCapped(document) ||
    isDocumentWorkspaceIndexIncomplete(document)
  ) {
    return [];
  }

  const documentKey = workspaceUriKey(document.uri);
  const workspace = getWorkspaceSymbolIndex(document);
  const headers = sectionHeaderSet(schema);
  const actions: vscode.CodeAction[] = [];
  const targets = (name: string): string[] => [`FE_${name}`, `BE_${name}`];

  if (workspace && workspace.documents.has(documentKey)) {
    appendRenameActions(
      actions,
      document,
      context,
      names,
      filesFromWorkspace(workspace),
      headers,
      (name) =>
        [
          ...findWorkspaceDefinitions(workspace, "proxy-section", name, null),
          ...findWorkspaceReferences(workspace, "proxy-section", name, null),
        ].map(locateWorkspaceSite),
      (name) => findWorkspaceDefinitions(workspace, "peers", name, null).length,
      (name) =>
        proxyTargetTaken(
          targets(name),
          (target) => findWorkspaceDefinitions(workspace, "proxy-section", target, null).length > 0,
        ),
    );
    return actions;
  }

  const local = getSymbolIndex(document, schema, maxSymbolLines);
  if (!local) {
    return actions;
  }
  appendRenameActions(
    actions,
    document,
    context,
    names,
    fileFromDocument(document),
    headers,
    (name) =>
      findAllSites(local, "proxy-section", name, null).map((site) =>
        locateLocalSite(site, document.uri, documentKey),
      ),
    (name) => findDefinitions(local, "peers", name, null).length,
    (name) =>
      proxyTargetTaken(
        targets(name),
        (target) => findDefinitions(local, "proxy-section", target, null).length > 0,
      ),
  );
  return actions;
}
