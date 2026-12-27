/** Maps HAProxy versions to language IDs and syncs TextMate grammar languages. */
import * as path from "path";
import * as vscode from "vscode";

import {
  availableHapeeVersions,
  availableVersions,
  DEFAULT_HAPROXY_EDITION,
  getConfiguredEditionForUri,
  getConfiguredVersionForUri,
  HaproxyEdition,
  hapeeSchemaAvailable,
  HaproxyVersion,
  isAvailableVersion,
  schemaArtifactId,
} from "./version";
import { parseArtifactLanguageId } from "./versionId";
import { artifactRoot } from "./versionRegistry";

export const HAPROXY_LANGUAGE_BASE = "haproxy";

export function grammarPathForVersion(
  extensionPath: string,
  version: HaproxyVersion,
  edition: HaproxyEdition = DEFAULT_HAPROXY_EDITION,
): string {
  const artifactId = schemaArtifactId(version, edition);
  return path.join(
    artifactRoot(extensionPath, artifactId),
    "syntaxes",
    `haproxy-${artifactId}.tmLanguage.json`,
  );
}

export function languageIdForVersion(
  version: HaproxyVersion,
  edition: HaproxyEdition = DEFAULT_HAPROXY_EDITION,
): string {
  return `haproxy-${schemaArtifactId(version, edition)}`;
}

export function versionForLanguageId(languageId: string): HaproxyVersion | undefined {
  const artifact = parseArtifactLanguageId(languageId);
  if (!artifact) {
    return undefined;
  }
  const available = artifact.hapee
    ? hapeeSchemaAvailable(artifact.version)
    : isAvailableVersion(artifact.version);
  return available ? artifact.version : undefined;
}

export function isHaproxyLanguageId(languageId: string): boolean {
  return (
    typeof languageId === "string" &&
    (languageId === HAPROXY_LANGUAGE_BASE || versionForLanguageId(languageId) !== undefined)
  );
}

/** Languages known now. Register providers again when version packs change. */
export function haproxyDocumentSelector(): vscode.DocumentSelector {
  return [
    { language: HAPROXY_LANGUAGE_BASE },
    ...availableVersions().map((version) => ({
      language: languageIdForVersion(version),
    })),
    ...availableHapeeVersions().map((version) => ({
      language: languageIdForVersion(version, "hapee"),
    })),
  ];
}

/** Assign the TextMate grammar language for a document from its workspace folder version. */
export async function syncDocumentGrammarLanguage(document: vscode.TextDocument): Promise<boolean> {
  // A document can still carry the language of a version pack that was just removed.
  if (!isHaproxyLanguageId(document.languageId) && !parseArtifactLanguageId(document.languageId)) {
    return false;
  }
  const targetLanguageId = languageIdForVersion(
    getConfiguredVersionForUri(document.uri),
    getConfiguredEditionForUri(document.uri),
  );
  if (document.languageId === targetLanguageId) {
    return false;
  }
  await vscode.languages.setTextDocumentLanguage(document, targetLanguageId);
  return true;
}

export async function syncAllOpenDocumentGrammarLanguages(): Promise<void> {
  await Promise.all(
    vscode.workspace.textDocuments.map((document) => syncDocumentGrammarLanguage(document)),
  );
}
