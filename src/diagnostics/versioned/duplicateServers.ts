/** Reports duplicate server names in the same backend or listen section. */

import * as vscode from "vscode";

import { makeDiagnostic } from "../diagnosticUtils";
import { parseHaproxyVersion } from "../haproxyVersion";
import { ParsedLine } from "../../parser";
import { conditionalBranchInfoForDocument } from "../../parser/conditionalDirectives";
import { HaproxySchema } from "../../schema/types";
import type { DocumentVersionedRule } from "./types";

export const DUPLICATE_SERVER_CODE = "duplicate-server";

export interface ServerSite {
  name: string;
  line: number;
  start: number;
  end: number;
  hasExplicitId: boolean;
  sectionKey: string;
}

function serverHasExplicitId(line: ParsedLine): boolean {
  for (let i = 3; i < line.tokens.length; i += 1) {
    if (line.tokens[i].text.toLowerCase() === "id") {
      return true;
    }
  }
  return false;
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
    servers.push({
      name: nameToken.text,
      line: line.line,
      start: nameToken.start,
      end: nameToken.end,
      hasExplicitId: serverHasExplicitId(line),
      sectionKey: `${sectionKey}:${branchKey}`,
    });
  }
  return servers;
}

function duplicateSeverity(
  version: string,
  left: ServerSite,
  right: ServerSite,
): vscode.DiagnosticSeverity | null {
  const parsed = parseHaproxyVersion(version);
  if (!parsed) {
    return vscode.DiagnosticSeverity.Error;
  }
  if (parsed.major > 3 || (parsed.major === 3 && parsed.minor >= 3)) {
    return vscode.DiagnosticSeverity.Error;
  }
  const neitherHasId = !left.hasExplicitId && !right.hasExplicitId;
  if (parsed.major < 3 || (parsed.major === 3 && parsed.minor < 2)) {
    return neitherHasId ? vscode.DiagnosticSeverity.Error : null;
  }
  return neitherHasId ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning;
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
    const byName = new Map<string, ServerSite[]>();
    for (const server of group) {
      const list = byName.get(server.name);
      if (list) {
        list.push(server);
      } else {
        byName.set(server.name, [server]);
      }
    }
    for (const named of byName.values()) {
      if (named.length < 2) {
        continue;
      }
      for (let i = 0; i < named.length; i += 1) {
        const site = named[i];
        let severity: vscode.DiagnosticSeverity | null = null;
        const others: ServerSite[] = [];
        for (let j = 0; j < named.length; j += 1) {
          if (i === j) {
            continue;
          }
          const otherSeverity = duplicateSeverity(schema.version, site, named[j]);
          if (otherSeverity === null) {
            continue;
          }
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
          `Another server named '${site.name}' was already defined at line ${firstOther.line + 1}.${support} Please use distinct names.`,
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
              `server '${other.name}'`,
            ),
        );
        diagnostics.push(diagnostic);
      }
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
