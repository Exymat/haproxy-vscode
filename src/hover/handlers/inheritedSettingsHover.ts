/** Shows inherited settings on the section keyword and name. */
import * as vscode from "vscode";

import { parseSectionHeader, sectionHeaderSupportsFromModifier } from "../../language/sectionUtils";
import type { DocumentAnalysis } from "../../parser/documentAnalysis";
import { CHECK_SELECTOR, type DependencySetting } from "../../language/sectionDependencies";
import {
  dependenciesAt,
  inheritedSettingsForSection,
  type InheritedSetting,
} from "../../parser/inheritedSettings";
import { getWorkspaceSymbolIndex, workspaceUriKey } from "../../symbolIndex";

export function tryInheritedSettingsHover(
  document: vscode.TextDocument,
  position: vscode.Position,
  analysis: DocumentAnalysis,
): vscode.Hover | null {
  const line = analysis.parsed[position.line];
  if (!line?.isSectionHeader) {
    return null;
  }
  const header = parseSectionHeader(line, analysis.schema);
  if (!header || !sectionHeaderSupportsFromModifier(analysis.schema, header.sectionType)) {
    return null;
  }

  const first = line.tokens[0];
  const last = header.name ? line.tokens[1] : first;
  if (position.character < first.start || position.character > last.end) {
    return null;
  }
  const settings = inheritedSettingsForSection(
    document.uri,
    analysis,
    line.line,
    getWorkspaceSymbolIndex(document),
  );
  const checks =
    header.sectionType === "frontend"
      ? new Map<string, DependencySetting | null>()
      : dependenciesAt(document.uri, analysis, line.line, getWorkspaceSymbolIndex(document), true);
  const md = new vscode.MarkdownString();
  md.isTrusted = { enabledCommands: ["vscode.open"] };
  if (settings.length) {
    md.appendMarkdown("**Inherited from defaults**\n\n");
    for (const setting of settings) {
      appendOrigin(md, document, setting, setting.keyword + " " + setting.value, "defaults");
    }
  }
  let hasChecks = false;
  for (const [key, setting] of checks) {
    if (!setting) continue;
    if (!hasChecks) md.appendMarkdown("**Health checks and server defaults at section end**\n\n");
    hasChecks = true;
    const label =
      key === CHECK_SELECTOR
        ? "option " + setting.name
        : "default-server " + [setting.name, setting.value].filter(Boolean).join(" ");
    const local =
      workspaceUriKey(setting.uri) === workspaceUriKey(document.uri) && setting.line > line.line;
    appendOrigin(
      md,
      document,
      setting,
      label,
      local ? header.sectionType + " " + header.name : "defaults",
    );
  }
  if (!settings.length && !hasChecks) return null;
  return new vscode.Hover(md, new vscode.Range(line.line, first.start, line.line, last.end));
}

function appendOrigin(
  md: vscode.MarkdownString,
  document: vscode.TextDocument,
  setting: Pick<InheritedSetting, "uri" | "line" | "column" | "profileName">,
  label: string,
  owner: string,
) {
  const origin = { line: setting.line, character: setting.column };
  const args = encodeURIComponent(
    JSON.stringify([setting.uri, { selection: { start: origin, end: origin } }]),
  );
  md.appendMarkdown("- ");
  md.appendText(label);
  md.appendMarkdown(" — [");
  md.appendText(
    `${setting.profileName ? `defaults ${setting.profileName}` : owner}, line ${setting.line + 1}`,
  );
  if (workspaceUriKey(setting.uri) !== workspaceUriKey(document.uri)) {
    md.appendText(` in ${vscode.workspace.asRelativePath(setting.uri)}`);
  }
  md.appendMarkdown(`](<command:vscode.open?${args}>)\n`);
}
