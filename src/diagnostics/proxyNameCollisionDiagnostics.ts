/** Flags shared section names that HAProxy warns about or rejects. */

import * as vscode from "vscode";

import { makeDiagnostic } from "./diagnosticUtils";
import { parseHaproxyVersion } from "./haproxyVersion";
import { HaproxySchema } from "../schema/types";
import type { ProxyCapability } from "../symbolIndex/types";
import {
  workspaceUriKey,
  type WorkspaceSymbolIndex,
  type WorkspaceSymbolSite,
} from "../symbolIndex/workspace";

export const PROXY_NAME_COLLISION_CODE = "proxy-name-collision";

export { parseHaproxyVersion } from "./haproxyVersion";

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
  selfLabel: string,
  otherLabel: string,
  name: string,
  where: string | null,
  severity: vscode.DiagnosticSeverity,
  support: string,
): string {
  const location = where ? ` ${where}` : "";
  return `${selfLabel} '${name}' has the same name as ${otherLabel} '${name}'${location}. ${support}`;
}

function supportPhrase(severity: vscode.DiagnosticSeverity): string {
  return severity === vscode.DiagnosticSeverity.Error
    ? "This is no longer supported as of HAProxy 3.3."
    : "This will not be supported in HAProxy 3.3.";
}

function siteLabel(site: WorkspaceSymbolSite): string {
  if (site.kind === "defaults-profile") {
    return "defaults";
  }
  if (site.kind === "log-forward") {
    return "log-forward";
  }
  if (isOnlyCapability(site.proxyCapabilities, "frontend")) {
    return "frontend";
  }
  if (isOnlyCapability(site.proxyCapabilities, "backend")) {
    return "backend";
  }
  if (site.proxyCapabilities?.includes("frontend") && site.proxyCapabilities.includes("backend")) {
    return "listen";
  }
  return "proxy";
}

function relatedLabel(site: WorkspaceSymbolSite, name: string): string {
  return `${siteLabel(site)} '${name}'`;
}

interface NameGroup {
  proxies: WorkspaceSymbolSite[];
  defaults: WorkspaceSymbolSite[];
  logForwards: WorkspaceSymbolSite[];
}

function collectNameGroups(workspaceIndex: WorkspaceSymbolIndex): Map<string, NameGroup> {
  const groups = new Map<string, NameGroup>();
  for (const definitions of workspaceIndex.definitions.values()) {
    for (const site of definitions) {
      if (
        site.kind !== "proxy-section" &&
        site.kind !== "defaults-profile" &&
        site.kind !== "log-forward"
      ) {
        continue;
      }
      let group = groups.get(site.name);
      if (!group) {
        group = { proxies: [], defaults: [], logForwards: [] };
        groups.set(site.name, group);
      }
      if (site.kind === "proxy-section") {
        group.proxies.push(site);
      } else if (site.kind === "defaults-profile") {
        group.defaults.push(site);
      } else {
        group.logForwards.push(site);
      }
    }
  }
  return groups;
}

function pushCollision(
  diagnostics: vscode.Diagnostic[],
  reported: Set<string>,
  site: WorkspaceSymbolSite,
  documentKey: string,
  others: WorkspaceSymbolSite[],
  name: string,
  severity: vscode.DiagnosticSeverity,
  message: string,
): void {
  if (site.uriKey !== documentKey) {
    return;
  }
  const key = [site.kind, site.line, site.start, site.end].join("\0");
  if (reported.has(key)) {
    return;
  }
  reported.add(key);
  const diagnostic = makeDiagnostic(siteRange(site), message, severity, PROXY_NAME_COLLISION_CODE);
  diagnostic.relatedInformation = others.map(
    (other) =>
      new vscode.DiagnosticRelatedInformation(
        new vscode.Location(other.uri, siteRange(other)),
        relatedLabel(other, name),
      ),
  );
  diagnostics.push(diagnostic);
}

function reportPairedCollisions(
  diagnostics: vscode.Diagnostic[],
  reported: Set<string>,
  documentKey: string,
  name: string,
  left: WorkspaceSymbolSite[],
  right: WorkspaceSymbolSite[],
  severity: vscode.DiagnosticSeverity,
  support: string,
  otherLabelFor: (site: WorkspaceSymbolSite, others: WorkspaceSymbolSite[]) => string,
): void {
  if (left.length === 0 || right.length === 0) {
    return;
  }
  for (const site of [...left, ...right]) {
    const others = left.includes(site) ? right : left;
    const where = otherFilePhrase(others, documentKey);
    pushCollision(
      diagnostics,
      reported,
      site,
      documentKey,
      others,
      name,
      severity,
      collisionMessage(
        siteLabel(site),
        otherLabelFor(site, others),
        name,
        where,
        severity,
        support,
      ),
    );
  }
}

export function proxyNameCollisionDiagnostics(
  document: vscode.TextDocument,
  workspaceIndex: WorkspaceSymbolIndex | null,
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  const documentKey = workspaceUriKey(document.uri);
  if (!workspaceIndex || !workspaceIndex.documents.has(documentKey)) {
    return [];
  }

  const differentCapabilitySeverity = proxyNameCollisionSeverity(schema.version);
  const diagnostics: vscode.Diagnostic[] = [];
  const reported = new Set<string>();
  const groups = collectNameGroups(workspaceIndex);

  for (const [name, group] of groups) {
    const frontends = group.proxies.filter((site) =>
      isOnlyCapability(site.proxyCapabilities, "frontend"),
    );
    const backends = group.proxies.filter((site) =>
      isOnlyCapability(site.proxyCapabilities, "backend"),
    );

    if (differentCapabilitySeverity !== null) {
      reportPairedCollisions(
        diagnostics,
        reported,
        documentKey,
        name,
        frontends,
        backends,
        differentCapabilitySeverity,
        supportPhrase(differentCapabilitySeverity),
        (site) => (isOnlyCapability(site.proxyCapabilities, "frontend") ? "backend" : "frontend"),
      );
      reportPairedCollisions(
        diagnostics,
        reported,
        documentKey,
        name,
        group.defaults,
        group.proxies,
        differentCapabilitySeverity,
        supportPhrase(differentCapabilitySeverity),
        (site, others) => (site.kind === "defaults-profile" ? siteLabel(others[0]) : "defaults"),
      );
      reportPairedCollisions(
        diagnostics,
        reported,
        documentKey,
        name,
        group.logForwards,
        group.defaults,
        vscode.DiagnosticSeverity.Warning,
        "This will not be supported in HAProxy 3.3.",
        (site) => (site.kind === "log-forward" ? "defaults" : "log-forward"),
      );
    }

    reportPairedCollisions(
      diagnostics,
      reported,
      documentKey,
      name,
      group.logForwards,
      group.proxies,
      vscode.DiagnosticSeverity.Error,
      "HAProxy rejects this name clash.",
      (site, others) => (site.kind === "log-forward" ? siteLabel(others[0]) : "log-forward"),
    );
  }

  return diagnostics;
}
