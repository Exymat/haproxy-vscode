/** Status bar UI for selecting and displaying the configured HAProxy version. */
import * as vscode from "vscode";

import { isHaproxyLanguageId } from "./grammar";
import {
  associatedProfile,
  availableVersions,
  getConfiguredEditionForUri,
  getConfiguredVersionForUri,
  HaproxyEdition,
  hapeeSchemaAvailable,
  HaproxyVersion,
  onVersionConfigurationChanged,
  setConfiguredProfile,
  unavailableConfiguredVersion,
} from "./version";

const SELECT_VERSION_COMMAND = "haproxy.selectVersion";

interface VersionPickItem extends vscode.QuickPickItem {
  version: HaproxyVersion;
  edition: HaproxyEdition;
}

function isHaproxyEditor(editor: vscode.TextEditor | undefined): boolean {
  return editor !== undefined && isHaproxyLanguageId(editor.document.languageId);
}

function statusBarText(version: HaproxyVersion, edition: HaproxyEdition): string {
  if (edition === "hapee" && hapeeSchemaAvailable(version)) {
    return `$(versions) HAProxy ${version} HAPEE`;
  }
  return `$(versions) HAProxy ${version}${edition === "hapee" ? " Community" : ""}`;
}

function statusBarTooltip(version: HaproxyVersion, unavailable: string | undefined): string {
  const hint =
    "Click to change the version and edition for completion, diagnostics, and highlighting";
  return unavailable
    ? `HAProxy ${unavailable} is not available, using ${version}. The HAProxy Extra Versions extension adds non-LTS and development releases.\n${hint}`
    : hint;
}

function versionPickItems(): VersionPickItem[] {
  const versions = availableVersions();
  const community = versions.map((version) => ({
    label: version,
    description: "Community",
    version,
    edition: "community" as const,
  }));
  const hapee = versions
    .filter((version) => hapeeSchemaAvailable(version))
    .map((version) => ({
      label: `${version} HAPEE`,
      description: "HAProxy Enterprise",
      version,
      edition: "hapee" as const,
    }));
  return [...community, ...hapee];
}

export function registerVersionStatusBar(context: vscode.ExtensionContext): void {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  item.command = SELECT_VERSION_COMMAND;
  context.subscriptions.push(item);

  const refresh = (): void => {
    const editor = vscode.window.activeTextEditor;
    const version = getConfiguredVersionForUri(editor?.document.uri);
    const edition = getConfiguredEditionForUri(editor?.document.uri);
    item.text = statusBarText(version, edition);
    const pinned = associatedProfile(editor?.document.uri);
    const unavailable = unavailableConfiguredVersion(editor?.document.uri);
    const hints = pinned
      ? [
          "This file's version is set by files.associations. Edit the matching rule to change the release.",
        ]
      : [statusBarTooltip(version, unavailable)];
    if (edition === "hapee" && !hapeeSchemaAvailable(version)) {
      hints.unshift(
        `HAProxy Enterprise is unavailable for ${version}. Using Community ${version}.`,
      );
    }
    item.tooltip = hints.join("\n");
    if (isHaproxyEditor(vscode.window.activeTextEditor)) {
      item.show();
    } else {
      item.hide();
    }
  };

  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => refresh()),
    onVersionConfigurationChanged(() => refresh()),
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(SELECT_VERSION_COMMAND, async () => {
      const editor = vscode.window.activeTextEditor;
      if (associatedProfile(editor?.document.uri)) {
        await vscode.window.showInformationMessage(
          "This file's HAProxy version and edition are pinned by files.associations. Edit the matching association to change them.",
        );
        return;
      }
      const currentVersion = getConfiguredVersionForUri(editor?.document.uri);
      const currentEdition = getConfiguredEditionForUri(editor?.document.uri);
      const picked = await vscode.window.showQuickPick(versionPickItems(), {
        title: "HAProxy version and edition",
        placeHolder: "Select the HAProxy release and edition",
      });
      if (!picked) {
        return;
      }
      if (picked.version === currentVersion && picked.edition === currentEdition) {
        return;
      }
      await setConfiguredProfile(picked.version, picked.edition, editor?.document.uri);
    }),
  );

  refresh();
}
