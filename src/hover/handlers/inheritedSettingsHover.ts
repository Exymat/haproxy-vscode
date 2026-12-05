/** Shows inherited settings on the section keyword and name. */
import * as vscode from "vscode";

import { parseSectionHeader, sectionHeaderSupportsFromModifier } from "../../language/sectionUtils";
import type { DocumentAnalysis } from "../../parser/documentAnalysis";
import { inheritedSettingsForSection } from "../../parser/inheritedSettings";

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
  if (position.character < first.start || position.character >= last.end) {
    return null;
  }
  const settings = inheritedSettingsForSection(analysis, line.line);
  if (settings.length === 0) {
    return null;
  }

  const md = new vscode.MarkdownString("**Inherited from defaults**\n\n");
  md.isTrusted = { enabledCommands: ["vscode.open"] };
  for (const setting of settings) {
    const origin = { line: setting.line, character: setting.column };
    const args = encodeURIComponent(
      JSON.stringify([document.uri, { selection: { start: origin, end: origin } }]),
    );
    md.appendMarkdown("- ");
    md.appendText(`${setting.keyword} ${setting.value}`);
    md.appendMarkdown(" — [");
    md.appendText(
      `${setting.profileName ? `defaults ${setting.profileName}` : "defaults"}, line ${setting.line + 1}`,
    );
    md.appendMarkdown(`](<command:vscode.open?${args}>)\n`);
  }
  return new vscode.Hover(md, new vscode.Range(line.line, first.start, line.line, last.end));
}
