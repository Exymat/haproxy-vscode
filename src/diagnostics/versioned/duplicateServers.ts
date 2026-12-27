/** Reports duplicate server names in the same backend or listen section. */

import * as vscode from "vscode";

import { makeDiagnostic } from "../diagnosticUtils";
import { legacyApplies } from "./compatibility";
import { ParsedLine } from "../../parser";
import { unquoteConfigToken } from "../../parser/tokenUtils";
import { conditionalBranchInfoForDocument } from "../../parser/conditionalDirectives";
import { HaproxySchema } from "../../schema/types";
import type { DocumentVersionedRule } from "./types";

export const DUPLICATE_SERVER_CODE = "duplicate-server";

export interface ServerSite {
  name: string;
  range?: { first: number; last: number };
  line: number;
  start: number;
  end: number;
  hasExplicitId: boolean;
  sectionKey: string;
  branchKey: string;
}

/** True when two conditional paths can be active in the same HAProxy run. */
export function branchKeysCanCoexist(left: string, right: string): boolean {
  if (left === right) {
    return true;
  }
  const leftParts = left ? left.split("/") : [];
  const rightParts = right ? right.split("/") : [];
  const shared = Math.min(leftParts.length, rightParts.length);
  for (let i = 0; i < shared; i += 1) {
    const leftPart = leftParts[i] ?? "";
    const rightPart = rightParts[i] ?? "";
    if (leftPart === rightPart) {
      continue;
    }
    const leftFrame = leftPart.split(":")[0];
    const rightFrame = rightPart.split(":")[0];
    return leftFrame !== rightFrame;
  }
  return true;
}

function serverHasExplicitId(line: ParsedLine): boolean {
  for (let i = 3; i < line.tokens.length; i += 1) {
    if (line.tokens[i].text.toLowerCase() === "id") {
      return true;
    }
  }
  return false;
}

function templateRange(raw: string): ServerSite["range"] {
  const match = /^(?:(\d+)-)?(\d+)$/.exec(raw);
  if (!match) return undefined;
  const first = Number(match[1] ?? 1);
  const last = Number(match[2]);
  return first <= last && last <= 2147483647 ? { first, last } : undefined;
}

/** Find a concrete name shared by two declarations without expanding large ranges. */
export function sharedServerName(left: ServerSite, right: ServerSite): string | undefined {
  if (!left.range && !right.range) return left.name === right.name ? left.name : undefined;
  if (!left.range || (right.range && right.name.length < left.name.length)) {
    return sharedServerName(right, left);
  }
  if (!right.name.startsWith(left.name)) return undefined;
  const suffix = right.name.slice(left.name.length);
  if (!right.range) {
    if (!/^(0|[1-9]\d*)$/.test(suffix)) return undefined;
    const index = Number(suffix);
    return index >= left.range.first && index <= left.range.last ? right.name : undefined;
  }
  // Prefixes can themselves end in digits, e.g. web1 + 2 and web + 12.
  if (suffix && !/^[1-9]\d*$/.test(suffix)) return undefined;
  for (let scale = 10; scale === 10 || scale / 10 <= right.range.last; scale *= 10) {
    const offset = Number(suffix) * scale;
    const first = Math.max(
      right.range.first,
      scale === 10 ? 0 : scale / 10,
      left.range.first - offset,
    );
    const last = Math.min(right.range.last, scale - 1, left.range.last - offset);
    if (first <= last) return right.name + first;
  }
  return undefined;
}

export function collectServers(parsed: ParsedLine[]): ServerSite[] {
  const servers: ServerSite[] = [];
  let sectionKey: string | null = null;
  const branches = conditionalBranchInfoForDocument(parsed);

  for (const line of parsed) {
    if (branches[line.line]?.branchState === "inactive") {
      continue;
    }
    if (line.isSectionHeader) {
      const keyword = line.tokens[0]?.text.toLowerCase();
      if ((keyword === "backend" || keyword === "listen") && line.tokens[1]) {
        sectionKey = `${keyword}:${line.tokens[1].text}:${line.line}`;
      } else {
        sectionKey = null;
      }
      continue;
    }
    const branchKey = branches[line.line]?.branchKey ?? "";
    if (!sectionKey || line.tokens.length < 2) {
      continue;
    }
    const keyword = line.tokens[0].text.toLowerCase();
    if (keyword !== "server" && keyword !== "server-template") {
      continue;
    }
    const nameToken = line.tokens[1];
    const range =
      keyword === "server-template"
        ? templateRange(unquoteConfigToken(line.tokens[2]?.text ?? ""))
        : undefined;
    if (keyword === "server-template" && !range) continue;
    servers.push({
      range,
      name: unquoteConfigToken(nameToken.text),
      line: line.line,
      start: nameToken.start,
      end: nameToken.end,
      hasExplicitId: serverHasExplicitId(line),
      sectionKey,
      branchKey,
    });
  }
  return servers;
}

function duplicateSeverity(
  version: string,
  left: ServerSite,
  right: ServerSite,
): vscode.DiagnosticSeverity | null {
  if (!left.hasExplicitId && !right.hasExplicitId) {
    return vscode.DiagnosticSeverity.Error;
  }
  if (legacyApplies(version, "duplicate-server-explicit-id-allowed")) {
    return null;
  }
  return legacyApplies(version, "duplicate-server-explicit-id-warning")
    ? vscode.DiagnosticSeverity.Warning
    : vscode.DiagnosticSeverity.Error;
}

/** Index ordinary servers once. Only templates need prefix and range comparisons. */
function serverCandidates(group: ServerSite[]): (site: ServerSite) => ServerSite[] {
  const byName = new Map<string, ServerSite[]>();
  for (const server of group) {
    if (server.range) continue;
    const list = byName.get(server.name);
    if (list) {
      list.push(server);
    } else {
      byName.set(server.name, [server]);
    }
  }
  const templates = group.filter((site) => site.range);
  return (site) => {
    if (site.range) return group;
    const matches = byName.get(site.name) ?? [];
    return templates.length ? matches.concat(templates) : matches;
  };
}

export function duplicateServerDiagnostics(
  document: vscode.TextDocument,
  parsed: ParsedLine[],
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  const servers = collectServers(parsed);
  const bySection = new Map<string, ServerSite[]>();
  for (const server of servers) {
    const list = bySection.get(server.sectionKey);
    if (list) {
      list.push(server);
    } else {
      bySection.set(server.sectionKey, [server]);
    }
  }

  const diagnostics: vscode.Diagnostic[] = [];
  for (const group of bySection.values()) {
    const candidatesFor = serverCandidates(group);
    for (const site of group) {
      const named = candidatesFor(site);
      let collision: string | undefined;
      let severity: vscode.DiagnosticSeverity | null = null;
      const others: ServerSite[] = [];
      for (let j = 0; j < named.length; j += 1) {
        if (site === named[j]) {
          continue;
        }
        if (!branchKeysCanCoexist(site.branchKey, named[j].branchKey)) {
          continue;
        }
        const shared = sharedServerName(site, named[j]);
        if (!shared) continue;
        const otherSeverity = duplicateSeverity(schema.version, site, named[j]);
        if (otherSeverity === null) {
          continue;
        }
        collision ??= shared;
        others.push(named[j]);
        if (severity === null || otherSeverity === vscode.DiagnosticSeverity.Error) {
          severity = otherSeverity;
        }
      }
      if (severity === null || others.length === 0) {
        continue;
      }
      const firstOther = others[0];
      const support =
        severity === vscode.DiagnosticSeverity.Warning
          ? " This is dangerous and will not be supported anymore in version 3.3."
          : "";
      const diagnostic = makeDiagnostic(
        new vscode.Range(site.line, site.start, site.line, site.end),
        `Another server named '${collision}' was already defined at line ${firstOther.line + 1}.${support} Please use distinct names.`,
        severity,
        DUPLICATE_SERVER_CODE,
      );
      diagnostic.relatedInformation = others.map(
        (other) =>
          new vscode.DiagnosticRelatedInformation(
            new vscode.Location(
              document.uri,
              new vscode.Range(other.line, other.start, other.line, other.end),
            ),
            `server '${sharedServerName(site, other)}'`,
          ),
      );
      diagnostics.push(diagnostic);
    }
  }
  return diagnostics;
}

export const duplicateServersRule: DocumentVersionedRule = {
  id: "duplicate-servers",
  codes: [DUPLICATE_SERVER_CODE],
  appliesTo: {},
  scope: "document",
  run: (document, parsed, schema) => duplicateServerDiagnostics(document, parsed, schema),
};
