/** Flags a frontend and a backend that share a name on HAProxy 3.2+. */

import * as vscode from "vscode";

import { makeDiagnostic } from "./diagnosticUtils";
import { HaproxySchema } from "../schema/types";
import type { ProxyCapability } from "../symbolIndex/types";
import {
  workspaceUriKey,
  type WorkspaceSymbolIndex,
  type WorkspaceSymbolSite,
} from "../symbolIndex/workspace";

export const PROXY_NAME_COLLISION_CODE = "proxy-name-collision";

function parseHaproxyVersion(version: string): { major: number; minor: number } | null {
  const match = /^(\d+)\.(\d+)/.exec(version);
  if (!match) {
    return null;
  }
  return { major: Number(match[1]), minor: Number(match[2]) };
}

/** Warning on 3.2, error from 3.3, and silent before 3.2. */
export function proxyNameCollisionSeverity(version: string): vscode.DiagnosticSeverity | null {
  const parsed = parseHaproxyVersion(version);
  if (!parsed || parsed.major < 3 || (parsed.major === 3 && parsed.minor < 2)) {
    return null;
  }
  if (parsed.major === 3 && parsed.minor < 3) {
    return vscode.DiagnosticSeverity.Warning;
  }
  return vscode.DiagnosticSeverity.Error;
}

function isOnlyCapability(
  capabilities: readonly ProxyCapability[] | undefined,
  capability: ProxyCapability,
): boolean {
  return capabilities?.length === 1 && capabilities[0] === capability;
}

function siteRange(site: WorkspaceSymbolSite): vscode.Range {
  return new vscode.Range(site.line, site.start, site.line, site.end);
}

function otherFilePhrase(others: WorkspaceSymbolSite[], currentKey: string): string | null {
  const otherFileCount = new Set(
    others.filter((site) => site.uriKey !== currentKey).map((site) => site.uriKey),
  ).size;
  if (otherFileCount === 0) {
    return null;
  }
  if (otherFileCount === 1) {
    return "in another workspace file";
  }
  return `in ${otherFileCount} other workspace files`;
}

function collisionMessage(
  selfLabel: "frontend" | "backend",
  otherLabel: "frontend" | "backend",
  name: string,
  where: string | null,
  severity: vscode.DiagnosticSeverity,
): string {
  const location = where ? ` ${where}` : "";
  const support =
    severity === vscode.DiagnosticSeverity.Error
      ? "This is no longer supported as of HAProxy 3.3."
      : "This will not be supported in HAProxy 3.3.";
  return `${selfLabel} '${name}' has the same name as ${otherLabel} '${name}'${location}. ${support}`;
}

export function proxyNameCollisionDiagnostics(
  document: vscode.TextDocument,
  workspaceIndex: WorkspaceSymbolIndex | null,
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  const severity = proxyNameCollisionSeverity(schema.version);
  const documentKey = workspaceUriKey(document.uri);
  if (severity === null || !workspaceIndex || !workspaceIndex.documents.has(documentKey)) {
    return [];
  }

  const diagnostics: vscode.Diagnostic[] = [];
  const reported = new Set<string>();

  for (const definitions of workspaceIndex.definitions.values()) {
    if (definitions.length < 2 || definitions[0].kind !== "proxy-section") {
      continue;
    }

    const frontends = definitions.filter((site) =>
      isOnlyCapability(site.proxyCapabilities, "frontend"),
    );
    const backends = definitions.filter((site) =>
      isOnlyCapability(site.proxyCapabilities, "backend"),
    );
    if (frontends.length === 0 || backends.length === 0) {
      continue;
    }

    const name = frontends[0].name;
    for (const site of [...frontends, ...backends]) {
      if (site.uriKey !== documentKey) {
        continue;
      }
      const key = [site.line, site.start, site.end].join("\0");
      if (reported.has(key)) {
        continue;
      }
      reported.add(key);

      const isFrontend = isOnlyCapability(site.proxyCapabilities, "frontend");
      const selfLabel = isFrontend ? "frontend" : "backend";
      const otherLabel = isFrontend ? "backend" : "frontend";
      const others = isFrontend ? backends : frontends;
      const where = otherFilePhrase(others, documentKey);
      const diagnostic = makeDiagnostic(
        siteRange(site),
        collisionMessage(selfLabel, otherLabel, name, where, severity),
        severity,
        PROXY_NAME_COLLISION_CODE,
      );
      diagnostic.relatedInformation = others.map(
        (other) =>
          new vscode.DiagnosticRelatedInformation(
            new vscode.Location(other.uri, siteRange(other)),
            `${otherLabel} '${name}'`,
          ),
      );
      diagnostics.push(diagnostic);
    }
  }

  return diagnostics;
}
