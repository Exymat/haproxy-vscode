/** Quick fixes that rename or delete later duplicate server definitions. */

import * as vscode from "vscode";

import { DIAG_SOURCE } from "../diagnosticUtils";
import { diagnosticCodeText } from "../diagnosticSuppressions";
import {
  branchKeysCanCoexist,
  collectServers,
  sharedServerName,
  DUPLICATE_SERVER_CODE,
  type ServerSite,
} from "../versioned/duplicateServers";
import { parseDocument, tokenizeLine } from "../../parser";
import { deleteLineRange } from "./helpers";

const SECTION_HEADERS = new Set([
  "global",
  "defaults",
  "frontend",
  "backend",
  "listen",
  "peers",
  "userlist",
  "resolvers",
  "mailers",
  "program",
  "healthcheck",
  "http-errors",
  "ring",
  "cache",
  "crt-list",
  "crt-store",
  "traces",
  "acme",
  "log-forward",
  "log-profile",
  "fcgi-app",
]);

interface DuplicateGroup {
  name: string;
  sites: ServerSite[];
  taken: Set<string>;
  inSection: ServerSite[];
}

function isDuplicateServerDiagnostic(diagnostic: vscode.Diagnostic): boolean {
  if (diagnostic.source && diagnostic.source !== DIAG_SOURCE) {
    return false;
  }
  return diagnosticCodeText(diagnostic.code)?.toLowerCase() === DUPLICATE_SERVER_CODE;
}

function siteForDiagnostic(
  servers: ServerSite[],
  diagnostic: vscode.Diagnostic,
): ServerSite | null {
  return (
    servers.find(
      (site) =>
        site.line === diagnostic.range.start.line &&
        site.start === diagnostic.range.start.character &&
        site.end === diagnostic.range.end.character,
    ) ?? null
  );
}

function groupForSite(servers: ServerSite[], site: ServerSite): DuplicateGroup | null {
  const inSection = servers.filter((candidate) => candidate.sectionKey === site.sectionKey);
  const sites = inSection.filter(
    (candidate) =>
      sharedServerName(candidate, site) !== undefined &&
      branchKeysCanCoexist(candidate.branchKey, site.branchKey),
  );
  if (sites.length < 2) {
    return null;
  }
  return {
    name: site.name,
    sites,
    taken: new Set(inSection.map((candidate) => candidate.name)),
    inSection,
  };
}

function nextFreeServerName(site: ServerSite, group: DuplicateGroup): string {
  const name = site.name;
  const templates = group.inSection.filter((other) => other.range);
  const isTaken = (candidate: string): boolean =>
    group.taken.has(candidate) ||
    templates.some((other) => sharedServerName({ ...site, name: candidate }, other) !== undefined);
  const match = /^(.*?)(\d+)$/.exec(name);
  // Avoid walking through a large reserved interval one suffix at a time.
  if (match && !templates.some((server) => name.startsWith(server.name))) {
    const prefix = match[1] ?? "";
    const digits = match[2] ?? "";
    let value = BigInt(digits);
    for (;;) {
      value += 1n;
      const candidate = `${prefix}${String(value).padStart(digits.length, "0")}`;
      if (!isTaken(candidate)) {
        return candidate;
      }
    }
  }
  let suffix = 2;
  for (;;) {
    const candidate = `${name}_${suffix}`;
    if (!isTaken(candidate)) {
      return candidate;
    }
    suffix += 1;
  }
}

function laterSites(group: DuplicateGroup): ServerSite[] {
  return group.sites.slice(1);
}

function lineTokensMatch(document: vscode.TextDocument, left: number, right: number): boolean {
  const leftTokens = tokenizeLine(document.lineAt(left).text).map((token) => token.text);
  const rightTokens = tokenizeLine(document.lineAt(right).text).map((token) => token.text);
  return (
    leftTokens.length === rightTokens.length &&
    leftTokens.every((token, index) => token === rightTokens[index])
  );
}

function renameEdit(
  document: vscode.TextDocument,
  site: ServerSite,
  newName: string,
): vscode.WorkspaceEdit {
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(site.line, site.start, site.line, site.end), newName);
  return edit;
}

function makeAction(
  title: string,
  diagnostic: vscode.Diagnostic,
  edit: vscode.WorkspaceEdit,
  preferred: boolean,
): vscode.CodeAction {
  const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
  action.diagnostics = [diagnostic];
  action.edit = edit;
  action.isPreferred = preferred;
  return action;
}

function renameLaterActions(
  document: vscode.TextDocument,
  diagnostic: vscode.Diagnostic,
  site: ServerSite,
  group: DuplicateGroup,
): vscode.CodeAction[] {
  const first = group.sites[0];
  const later = laterSites(group);
  const actions: vscode.CodeAction[] = [];
  const currentIsLater = site.line !== first.line;
  const target = currentIsLater ? site : later[0];

  const newName = nextFreeServerName(target, group);
  const identical = currentIsLater && lineTokensMatch(document, first.line, site.line);
  const renameTitle = currentIsLater
    ? `Rename server '${group.name}' to '${newName}'`
    : `Rename later server '${group.name}' to '${newName}'`;
  actions.push(
    makeAction(renameTitle, diagnostic, renameEdit(document, target, newName), !identical),
  );

  if (later.length >= 2 && group.sites.every((server) => !server.range)) {
    const taken = new Set(group.taken);
    const edit = new vscode.WorkspaceEdit();
    for (const laterSite of later) {
      const assigned = nextFreeServerName(laterSite, { ...group, taken });
      taken.add(assigned);
      edit.replace(
        document.uri,
        new vscode.Range(laterSite.line, laterSite.start, laterSite.line, laterSite.end),
        assigned,
      );
    }
    actions.push(makeAction(`Rename later servers named '${group.name}'`, diagnostic, edit, false));
  }

  if (identical) {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, deleteLineRange(document, site.line), "");
    actions.push(makeAction("Delete duplicate server line", diagnostic, edit, true));
  }

  return actions;
}

export function provideDuplicateServerCodeActions(
  document: vscode.TextDocument,
  context: vscode.CodeActionContext,
): vscode.CodeAction[] {
  const diagnostics = context.diagnostics.filter(isDuplicateServerDiagnostic);
  if (diagnostics.length === 0) {
    return [];
  }

  const servers = collectServers(parseDocument(document, { sectionHeaders: SECTION_HEADERS }));
  const actions: vscode.CodeAction[] = [];
  const seen = new Set<string>();

  for (const diagnostic of diagnostics) {
    const site = siteForDiagnostic(servers, diagnostic);
    if (!site) {
      continue;
    }
    const group = groupForSite(servers, site);
    if (!group) {
      continue;
    }
    const key = `${site.sectionKey}:${site.line}:${site.name}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    actions.push(...renameLaterActions(document, diagnostic, site, group));
  }

  return actions;
}
