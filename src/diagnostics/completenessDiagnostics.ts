/** Warns when HAProxy would start with incomplete effective proxy or section config. */

import * as vscode from "vscode";

import { workspaceUriKey } from "../core/uriKey";
import {
  defaultsSectionName,
  parseSectionHeader,
  type ParsedSectionHeader,
} from "../language/sectionUtils";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../parser/conditionalDirectives";
import type { DocumentAnalysis } from "../parser/documentAnalysis";
import {
  resolvedSettingsForSection,
  type ResolvedSectionSettings,
} from "../parser/inheritedSettings";
import { ParsedLine } from "../parser";
import { DefaultsInheritance } from "../parser/defaultsInheritance";
import { unquoteConfigToken } from "../parser/tokenUtils";
import type { WorkspaceSymbolIndex } from "../symbolIndex";
import { sectionDependencyDiagnostics } from "./sectionDependencies";
import { makeDiagnostic } from "./diagnosticUtils";

export const MISSING_TIMEOUT_CODE = "missing-timeout";
export const MIXED_DEFAULTS_CODE = "mixed-defaults-use";
export const UNUSED_HTTP_CHECK_CODE = "unused-http-check";
export const UNUSED_TCP_CHECK_CODE = "unused-tcp-check";
export const RESOLVERS_NO_NAMESERVER_CODE = "resolvers-no-nameserver";
export const LOG_FORMAT_NO_LOG_CODE = "log-format-no-log";
export const INCOMPLETE_PEERS_CODE = "incomplete-peers";
export const MISSING_HTTP_REQUEST_TIMEOUT_CODE = "missing-http-request-timeout";

const PROXY_SECTIONS = new Set(["frontend", "backend", "listen"]);
const CHECK_PROXY_SECTIONS = new Set(["backend", "listen"]);

function headerRange(document: vscode.TextDocument, line: number): vscode.Range {
  const text = document.lineAt(line).text;
  return new vscode.Range(line, 0, line, text.length);
}

function timeoutDisabled(value: string | undefined): boolean {
  if (!value) {
    return true;
  }
  const match = /^([0-9]+)(us|ms|s|m|h|d)?$/i.exec(value);
  if (!match?.[1]) {
    return false;
  }
  return Number(match[1]) === 0;
}

function effectiveMode(settings: ResolvedSectionSettings): string {
  return settings.effective.get("mode")?.value.toLowerCase() ?? "tcp";
}

function sectionLabel(settings: ResolvedSectionSettings): string {
  return settings.header.name ?? settings.header.sectionType;
}

interface SectionBody {
  kind: string;
  name: string | null;
  headerLine: number;
  header: ParsedSectionHeader;
  lines: ParsedLine[];
}

const bodiesCache = new WeakMap<DocumentAnalysis, SectionBody[]>();

/** Diagnostics and edits share the same boundaries, including inactive headers. */
export function sectionBodies(analysis: DocumentAnalysis): SectionBody[] {
  const cached = bodiesCache.get(analysis);
  if (cached) return cached;
  const branches = conditionalBranchInfoForDocument(analysis.parsed);
  const bodies: SectionBody[] = [];
  let current: SectionBody | undefined;
  for (const line of analysis.parsed) {
    if (isInactiveConditionalBranch(branches[line.line].branchState)) continue;
    const header = parseSectionHeader(line, analysis.schema);
    if (header) {
      current = {
        kind: header.sectionType,
        name: header.name,
        headerLine: line.line,
        header,
        lines: [],
      };
      bodies.push(current);
    } else if (line.tokens.length) {
      current?.lines.push(line);
    }
  }
  bodiesCache.set(analysis, bodies);
  return bodies;
}

export function hasServers(body: SectionBody): boolean {
  return body.lines.some((line) => {
    const keyword = line.tokens[0].text.toLowerCase();
    return keyword === "server" || keyword === "server-template";
  });
}

function bodyHasKeyword(lines: ParsedLine[], ...keywords: string[]): boolean {
  return lines.some((line) => keywords.includes(line.tokens[0].text.toLowerCase()));
}

function enabled(settings: ResolvedSectionSettings): boolean {
  return (
    settings.resolved &&
    !settings.uncertain.has("disabled") &&
    settings.effective.get("disabled")?.value !== "on"
  );
}

function missingClientTimeout(settings: ResolvedSectionSettings): string[] | null {
  if (settings.uncertain.has("timeout client")) {
    return null;
  }
  return timeoutDisabled(settings.effective.get("timeout client")?.value) ? ["timeout client"] : [];
}

function missingBackendTimeouts(settings: ResolvedSectionSettings, mode: string): string[] | null {
  if (
    settings.uncertain.has("timeout connect") ||
    settings.uncertain.has("timeout server") ||
    settings.uncertain.has("timeout tunnel")
  ) {
    return null;
  }
  const missing: string[] = [];
  if (timeoutDisabled(settings.effective.get("timeout connect")?.value)) {
    missing.push("timeout connect");
  }
  const serverMissing = timeoutDisabled(settings.effective.get("timeout server")?.value);
  const tunnelSet = !timeoutDisabled(settings.effective.get("timeout tunnel")?.value);
  if (serverMissing && !(mode === "tcp" && tunnelSet)) {
    missing.push("timeout server");
  }
  return missing;
}

export function missingTimeoutsForSection(
  settings: ResolvedSectionSettings,
  hasServers: boolean,
  mode = effectiveMode(settings),
): string[] {
  if (
    !enabled(settings) ||
    settings.uncertain.has("mode") ||
    !PROXY_SECTIONS.has(settings.header.sectionType)
  ) {
    return [];
  }
  if (mode !== "tcp" && mode !== "http") {
    return [];
  }
  const missing: string[] = [];
  if (settings.header.sectionType === "frontend" || settings.header.sectionType === "listen") {
    const client = missingClientTimeout(settings);
    if (!client) {
      return [];
    }
    missing.push(...client);
  }
  if (
    (settings.header.sectionType === "backend" || settings.header.sectionType === "listen") &&
    hasServers
  ) {
    const backend = missingBackendTimeouts(settings, mode);
    if (!backend) {
      return [];
    }
    missing.push(...backend);
  }
  return missing;
}

interface DefaultsUseProfile {
  name: string;
  explicit: boolean;
  implicit: number[];
}

function mixedDefaultsDiagnostics(
  document: vscode.TextDocument,
  analysis: DocumentAnalysis,
  bodies: SectionBody[],
): vscode.Diagnostic[] {
  const branches = conditionalBranchInfoForDocument(analysis.parsed);
  const defaultsName = defaultsSectionName(analysis.schema);
  const defaults = new DefaultsInheritance<DefaultsUseProfile | null>(analysis.schema);
  const profiles: DefaultsUseProfile[] = [];
  for (const { header, headerLine } of bodies) {
    if (branches[headerLine].branchState === "unknown") {
      defaults.add(header, null);
      continue;
    }
    const parent = defaults.parentFor(header);
    if (parent) {
      if (header.fromIndex >= 0) parent.explicit = true;
      else parent.implicit.push(headerLine);
    }
    if (header.sectionType === defaultsName) {
      const profile = header.name ? { name: header.name, explicit: false, implicit: [] } : null;
      defaults.add(header, profile);
      if (profile) profiles.push(profile);
    }
  }
  const diagnostics: vscode.Diagnostic[] = [];
  for (const profile of profiles) {
    if (!profile.explicit) continue;
    for (const line of profile.implicit) {
      diagnostics.push(
        makeDiagnostic(
          headerRange(document, line),
          `defaults section '${profile.name}' is explicitly referenced elsewhere and implicitly used here. Add 'from ${profile.name}' to make this reference explicit.`,
          vscode.DiagnosticSeverity.Warning,
          MIXED_DEFAULTS_CODE,
        ),
      );
    }
  }
  return diagnostics;
}

function unusedCheckDiagnostics(
  document: vscode.TextDocument,
  settings: ResolvedSectionSettings,
  body: SectionBody,
): vscode.Diagnostic[] {
  const diagnostics: vscode.Diagnostic[] = [];
  for (const [rule, option, code] of [
    ["http-check", "option httpchk", UNUSED_HTTP_CHECK_CODE],
    ["tcp-check", "option tcp-check", UNUSED_TCP_CHECK_CODE],
  ]) {
    if (settings.uncertain.has(option) || settings.effective.get(option)?.value === "on") continue;
    const local = body.lines.find(
      ({ tokens }) =>
        tokens[0].text.toLowerCase() === rule ||
        (rule === "http-check" &&
          tokens[0].text.toLowerCase() === "option" &&
          tokens[1]?.text.toLowerCase() === rule &&
          tokens[2]?.text.toLowerCase() === "send-state"),
    );
    if (!local && !settings.effective.has(rule)) continue;
    diagnostics.push(
      makeDiagnostic(
        headerRange(document, local?.line ?? body.headerLine),
        `${body.kind} '${sectionLabel(settings)}' uses ${rule} rules without '${option}', so the rules are ignored.`,
        vscode.DiagnosticSeverity.Warning,
        code,
      ),
    );
  }
  return diagnostics;
}

function logFormatDiagnostic(
  document: vscode.TextDocument,
  settings: ResolvedSectionSettings,
  body: SectionBody,
): vscode.Diagnostic | undefined {
  if (
    body.kind === "backend" ||
    settings.uncertain.has("log") ||
    settings.effective.get("log")?.value === "on" ||
    !["tcp", "http"].includes(effectiveMode(settings))
  )
    return;
  if (!settings.effective.has("log-format") && !settings.effective.has("log-format-sd")) return;
  const localFormat = settings.local.get("log-format") ?? settings.local.get("log-format-sd");
  return makeDiagnostic(
    headerRange(document, localFormat?.line ?? body.headerLine),
    `log format ignored for ${body.kind} '${sectionLabel(settings)}' since it has no log address.`,
    vscode.DiagnosticSeverity.Warning,
    LOG_FORMAT_NO_LOG_CODE,
  );
}

function globalLocalpeer(
  analysis: DocumentAnalysis,
  workspaceIndex: WorkspaceSymbolIndex | null,
  documentUriKey: string,
): string | null | undefined {
  const branches = conditionalBranchInfoForDocument(analysis.parsed);
  const local = analysis.parsed.find(
    ({ line, tokens }) =>
      branches[line].branchState === "active" &&
      branches[line].effectiveSection === "global" &&
      tokens[0]?.text.toLowerCase() === "localpeer" &&
      tokens[1],
  );
  if (local) return unquoteConfigToken(local.tokens[1].text);
  if (!workspaceIndex || workspaceIndex.incomplete) return;
  let found: string | undefined;
  for (const [key, entry] of workspaceIndex.documents) {
    if (key === documentUriKey || !entry.localpeer) continue;
    if (found && found !== entry.localpeer) return null;
    found = entry.localpeer;
  }
  return found;
}

function peersDiagnostics(
  document: vscode.TextDocument,
  analysis: DocumentAnalysis,
  bodies: SectionBody[],
  workspaceIndex: WorkspaceSymbolIndex | null,
): vscode.Diagnostic[] {
  if (!bodies.some((body) => body.kind === "peers")) return [];
  const localpeer = globalLocalpeer(analysis, workspaceIndex, workspaceUriKey(document.uri));
  if (localpeer === null) {
    return [];
  }
  const diagnostics: vscode.Diagnostic[] = [];
  for (const body of bodies) {
    if (body.kind !== "peers" || !body.name) {
      continue;
    }
    const lines = body.lines;
    if (
      lines
        .findLast((line) => ["disabled", "enabled"].includes(line.tokens[0].text.toLowerCase()))
        ?.tokens[0].text.toLowerCase() === "disabled"
    ) {
      continue;
    }
    const members = lines.filter((line) => {
      const keyword = line.tokens[0]?.text.toLowerCase();
      return keyword === "peer" || keyword === "server";
    });
    const hasBind = bodyHasKeyword(lines, "bind");
    if (localpeer) {
      const localMember = members.find(
        (line) => line.tokens[1] && unquoteConfigToken(line.tokens[1].text) === localpeer,
      );
      if (!localMember) {
        diagnostics.push(
          makeDiagnostic(
            headerRange(document, body.headerLine),
            `Incomplete section 'peers ${body.name}' (no peer named '${localpeer}').`,
            vscode.DiagnosticSeverity.Warning,
            INCOMPLETE_PEERS_CODE,
          ),
        );
        continue;
      }
      const localHasAddress = Boolean(localMember.tokens[2]);
      if (!hasBind && !localHasAddress) {
        diagnostics.push(
          makeDiagnostic(
            headerRange(document, body.headerLine),
            `Incomplete section 'peers ${body.name}' (missing listen/bind information for local peer named '${localpeer}').`,
            vscode.DiagnosticSeverity.Error,
            INCOMPLETE_PEERS_CODE,
          ),
        );
      }
      continue;
    }
    if (members.length === 0 && !hasBind) {
      diagnostics.push(
        makeDiagnostic(
          headerRange(document, body.headerLine),
          `Incomplete section 'peers ${body.name}' (no peer or bind configured).`,
          vscode.DiagnosticSeverity.Warning,
          INCOMPLETE_PEERS_CODE,
        ),
      );
    }
  }
  return diagnostics;
}

export function needsHttpRequestTimeout(settings: ResolvedSectionSettings): boolean {
  return (
    enabled(settings) &&
    settings.header.sectionType !== "backend" &&
    settings.local.get("mode")?.value.toLowerCase() === "http" &&
    !settings.uncertain.has("timeout http-request") &&
    timeoutDisabled(settings.effective.get("timeout http-request")?.value)
  );
}

function timeoutDiagnostic(
  document: vscode.TextDocument,
  settings: ResolvedSectionSettings,
  body: SectionBody,
) {
  const missing = missingTimeoutsForSection(settings, hasServers(body));
  if (missing.length) {
    return makeDiagnostic(
      headerRange(document, body.headerLine),
      `${body.kind} '${sectionLabel(settings)}' has no ${missing.join(", ")}. HAProxy treats a missing timeout as infinite.`,
      vscode.DiagnosticSeverity.Warning,
      MISSING_TIMEOUT_CODE,
    );
  }
  if (needsHttpRequestTimeout(settings)) {
    return makeDiagnostic(
      headerRange(document, body.headerLine),
      `${body.kind} '${sectionLabel(settings)}' has no timeout http-request. HAProxy documentation recommends setting it to protect against slow HTTP requests.`,
      vscode.DiagnosticSeverity.Information,
      MISSING_HTTP_REQUEST_TIMEOUT_CODE,
    );
  }
}

export function completenessDiagnostics(
  document: vscode.TextDocument,
  analysis: DocumentAnalysis,
  workspaceIndex: WorkspaceSymbolIndex | null,
  lineDiagnostics: vscode.Diagnostic[][],
): vscode.Diagnostic[] {
  const bodies = sectionBodies(analysis);
  const diagnostics = mixedDefaultsDiagnostics(document, analysis, bodies);
  const defaultsName = defaultsSectionName(analysis.schema);
  for (const body of bodies) {
    if (
      body.kind === "resolvers" &&
      body.name &&
      !bodyHasKeyword(body.lines, "nameserver", "parse-resolv-conf")
    ) {
      diagnostics.push(
        makeDiagnostic(
          headerRange(document, body.headerLine),
          `resolvers '${body.name}' has no nameservers configured.`,
          vscode.DiagnosticSeverity.Warning,
          RESOLVERS_NO_NAMESERVER_CODE,
        ),
      );
    }
    if (!PROXY_SECTIONS.has(body.kind) && body.kind !== defaultsName) continue;
    const settings = resolvedSettingsForSection(
      document.uri,
      analysis,
      body.headerLine,
      workspaceIndex,
    );
    if (!settings?.resolved) continue;
    const active = enabled(settings);
    if (active && body.kind !== defaultsName) {
      const timeout = timeoutDiagnostic(document, settings, body);
      if (timeout) diagnostics.push(timeout);
      const log = logFormatDiagnostic(document, settings, body);
      if (log) diagnostics.push(log);
    }
    if (CHECK_PROXY_SECTIONS.has(body.kind) || body.kind === defaultsName) {
      if (active && !analysis.schema.validation_rules.check_dependencies)
        diagnostics.push(...unusedCheckDiagnostics(document, settings, body));
      diagnostics.push(
        ...sectionDependencyDiagnostics(
          analysis,
          body.lines,
          settings.dependencyDefaults,
          document.uri,
          active && body.kind !== defaultsName,
          lineDiagnostics,
          body.kind + " '" + sectionLabel(settings) + "'",
        ),
      );
    }
  }
  diagnostics.push(...peersDiagnostics(document, analysis, bodies, workspaceIndex));
  return diagnostics;
}
