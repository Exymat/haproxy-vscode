/** Resolves supported and configured HAProxy versions from settings and disk. */
import * as fs from "fs";
import * as path from "path";

import * as vscode from "vscode";

import { compareVersions, parseArtifactLanguageId } from "./versionId";
import { onVersionPacksChanged, packCommunityVersions, packHapeeVersions } from "./versionRegistry";

export type HaproxyVersion = string;
export type HaproxyEdition = "community" | "hapee";

const workspace = vscode.workspace;

const CONFIG_SECTION = "haproxy";
const CONFIG_VERSION = "version";
const CONFIG_EDITION = "edition";

export const DEFAULT_HAPROXY_EDITION: HaproxyEdition = "community";
const FALLBACK_HAPEE_SCHEMA_VERSIONS = ["2.6", "2.8", "3.0", "3.2", "3.4"] as const;
export type HapeeSchemaVersion = string;

function discoverSupportedVersions(): readonly HaproxyVersion[] {
  const schemasDir = path.join(__dirname, "..", "schemas");
  const syntaxesDir = path.join(__dirname, "..", "syntaxes");
  try {
    const schemaFiles = new Set(fs.readdirSync(schemasDir));
    const grammarFiles = new Set(fs.readdirSync(syntaxesDir));
    const versions = [...schemaFiles]
      .map((name) => /^haproxy-(\d+\.\d+)\.schema\.json$/.exec(name))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => match[1])
      .filter(
        (version) =>
          schemaFiles.has(`haproxy-${version}.language.json`) &&
          grammarFiles.has(`haproxy-${version}.tmLanguage.json`),
      )
      .sort(compareVersions);
    if (versions.length > 0) {
      return versions;
    }
  } catch {
    // Fall back when schemas are unavailable (e.g. isolated unit tests).
  }
  return ["2.6", "2.8", "3.0", "3.2", "3.4"];
}

function discoverHapeeSchemaVersions(): readonly HapeeSchemaVersion[] {
  const schemasDir = path.join(__dirname, "..", "schemas");
  const syntaxesDir = path.join(__dirname, "..", "syntaxes");
  try {
    const schemaFiles = new Set(fs.readdirSync(schemasDir));
    const grammarFiles = new Set(fs.readdirSync(syntaxesDir));
    const versions = [...schemaFiles]
      .map((name) => /^haproxy-(\d+\.\d+)r1\.schema\.json$/.exec(name))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => match[1])
      .filter(
        (version) =>
          schemaFiles.has(`haproxy-${version}r1.language.json`) &&
          grammarFiles.has(`haproxy-${version}r1.tmLanguage.json`),
      )
      .sort(compareVersions);
    return versions.length > 0 ? versions : FALLBACK_HAPEE_SCHEMA_VERSIONS;
  } catch {
    // Fall back when schemas are unavailable (e.g. isolated unit tests).
    return FALLBACK_HAPEE_SCHEMA_VERSIONS;
  }
}

/** Built-in LTS releases. Use `availableVersions()` to include version packs. */
export const SUPPORTED_HAPROXY_VERSIONS = discoverSupportedVersions();
/** Built-in HAPEE releases. Use `availableHapeeVersions()` to include version packs. */
export const HAPEE_SCHEMA_VERSIONS = discoverHapeeSchemaVersions();

export const DEFAULT_HAPROXY_VERSION: HaproxyVersion =
  (SUPPORTED_HAPROXY_VERSIONS.includes("3.2")
    ? "3.2"
    : SUPPORTED_HAPROXY_VERSIONS[SUPPORTED_HAPROXY_VERSIONS.length - 1]) ?? "3.2";

/** Community releases usable now: the built-in LTS set plus installed version packs. */
export function availableVersions(): readonly HaproxyVersion[] {
  return [...SUPPORTED_HAPROXY_VERSIONS, ...packCommunityVersions()].sort(compareVersions);
}

/** Releases with a HAPEE artifact, built in or from an installed version pack. */
export function availableHapeeVersions(): readonly HapeeSchemaVersion[] {
  return [...HAPEE_SCHEMA_VERSIONS, ...packHapeeVersions()].sort(compareVersions);
}

export function isAvailableVersion(raw: string | undefined): raw is HaproxyVersion {
  return (
    raw !== undefined &&
    (SUPPORTED_HAPROXY_VERSIONS.includes(raw) || packCommunityVersions().includes(raw))
  );
}

function readConfiguredVersion(config: vscode.WorkspaceConfiguration): HaproxyVersion {
  const raw = config.get<string>(CONFIG_VERSION);
  if (isAvailableVersion(raw)) {
    return raw;
  }
  return DEFAULT_HAPROXY_VERSION;
}

/** The configured version when no built-in or pack artifact supports it. */
export function unavailableConfiguredVersion(resource?: vscode.Uri): string | undefined {
  if (associatedProfile(resource)) {
    return undefined;
  }
  const raw = workspace.getConfiguration(CONFIG_SECTION, resource).get<string>(CONFIG_VERSION);
  return raw && !isAvailableVersion(raw) ? raw : undefined;
}

export function getConfiguredVersion(): HaproxyVersion {
  return readConfiguredVersion(workspace.getConfiguration(CONFIG_SECTION));
}

function expandBracePatterns(pattern: string): string[] {
  const start = pattern.indexOf("{");
  const end = start >= 0 ? pattern.indexOf("}", start + 1) : -1;
  if (start < 0 || end < 0) {
    return [pattern];
  }
  const options = pattern.slice(start + 1, end).split(",");
  if (options.length < 2 || options.some((option) => option.length === 0)) {
    return [pattern];
  }
  return options.flatMap((option) =>
    expandBracePatterns(`${pattern.slice(0, start)}${option}${pattern.slice(end + 1)}`),
  );
}

const globRegexCache = new Map<string, RegExp | null>();

function globRegex(pattern: string): RegExp | null {
  const cached = globRegexCache.get(pattern);
  if (cached !== undefined) {
    return cached;
  }
  const normalizedPattern = pattern.replace(/\\/g, "/");
  let source = "^";
  for (let i = 0; i < normalizedPattern.length; i += 1) {
    const ch = normalizedPattern[i];
    if (ch === "*" && normalizedPattern[i + 1] === "*") {
      i += 1;
      if (normalizedPattern[i + 1] === "/") {
        source += "(?:.*/)?";
        i += 1;
      } else {
        source += ".*";
      }
    } else if (ch === "*") {
      source += "[^/]*";
    } else if (ch === "?") {
      source += "[^/]";
    } else if (ch === "[") {
      const close = normalizedPattern.indexOf("]", i + 1);
      if (close < 0) {
        source += "\\[";
      } else {
        let cls = normalizedPattern.slice(i + 1, close);
        const negate = cls.startsWith("!") || cls.startsWith("^");
        if (negate) {
          cls = cls.slice(1);
        }
        source += `[${negate ? "^" : ""}${cls.replace(/\\/g, "\\\\")}]`;
        i = close;
      }
    } else {
      source += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  let regex: RegExp | null;
  try {
    regex = new RegExp(`${source}$`, "i");
  } catch {
    // Invalid character ranges in files.associations must not block other patterns.
    regex = null;
  }
  globRegexCache.set(pattern, regex);
  return regex;
}

function globMatch(pattern: string, value: string): boolean {
  return globRegex(pattern)?.test(value.replace(/\\/g, "/")) ?? false;
}

function associationMatchesUri(pattern: string, resource: vscode.Uri): boolean {
  const path = (resource.path ?? resource.fsPath ?? resource.toString()).replace(/\\/g, "/");
  const base = path.split("/").filter(Boolean).at(-1) ?? path;
  const folder = workspace.getWorkspaceFolder?.(resource);
  const relative = folder
    ? path.slice((folder.uri.path ?? folder.uri.fsPath ?? "").replace(/\\/g, "/").length)
    : path;
  return expandBracePatterns(pattern).some(
    (expanded) =>
      globMatch(expanded, path) ||
      globMatch(expanded, path.replace(/^\//, "")) ||
      globMatch(expanded, base) ||
      globMatch(expanded, relative.replace(/^\//, "")),
  );
}

/** Resolve explicit versioned file associations before extension defaults. */
export function associatedProfile(
  resource?: vscode.Uri,
): { version: string; edition: HaproxyEdition } | undefined {
  if (!resource) return undefined;
  const associations = workspace
    .getConfiguration("files", resource)
    .get<Record<string, string>>("associations", {});
  let language: string | undefined;
  // VS Code prefers the longest matching pattern, then the last registration.
  let longest = 0;
  for (const [pattern, value] of Object.entries(associations)) {
    if (pattern.length >= longest && associationMatchesUri(pattern, resource)) {
      language = value;
      longest = pattern.length;
    }
  }
  const artifact = parseArtifactLanguageId(language ?? "");
  if (!artifact || !isAvailableVersion(artifact.version)) return undefined;
  if (artifact.hapee && !hapeeSchemaAvailable(artifact.version)) return undefined;
  return { version: artifact.version, edition: artifact.hapee ? "hapee" : "community" };
}

export function getConfiguredVersionForUri(resource?: vscode.Uri): HaproxyVersion {
  return (
    associatedProfile(resource)?.version ??
    readConfiguredVersion(workspace.getConfiguration(CONFIG_SECTION, resource))
  );
}

function isHaproxyEdition(raw: string | undefined): raw is HaproxyEdition {
  return raw === "community" || raw === "hapee";
}

function readConfiguredEdition(config: vscode.WorkspaceConfiguration): HaproxyEdition {
  const raw = config.get<string>(CONFIG_EDITION);
  if (isHaproxyEdition(raw)) {
    return raw;
  }
  return DEFAULT_HAPROXY_EDITION;
}

export function getConfiguredEdition(): HaproxyEdition {
  return readConfiguredEdition(workspace.getConfiguration(CONFIG_SECTION));
}

export function getConfiguredEditionForUri(resource?: vscode.Uri): HaproxyEdition {
  return (
    associatedProfile(resource)?.edition ??
    readConfiguredEdition(workspace.getConfiguration(CONFIG_SECTION, resource))
  );
}

function configurationTarget(resource?: vscode.Uri): vscode.ConfigurationTarget {
  const folder = resource ? workspace.getWorkspaceFolder(resource) : undefined;
  if (folder) {
    return vscode.ConfigurationTarget.WorkspaceFolder;
  }
  return workspace.workspaceFolders?.length
    ? vscode.ConfigurationTarget.Workspace
    : vscode.ConfigurationTarget.Global;
}

export async function setConfiguredVersion(
  version: HaproxyVersion,
  resource?: vscode.Uri,
): Promise<void> {
  const config = workspace.getConfiguration(CONFIG_SECTION, resource);
  await config.update(CONFIG_VERSION, version, configurationTarget(resource));
}

export async function setConfiguredEdition(
  edition: HaproxyEdition,
  resource?: vscode.Uri,
): Promise<void> {
  const config = workspace.getConfiguration(CONFIG_SECTION, resource);
  await config.update(CONFIG_EDITION, edition, configurationTarget(resource));
}

export async function setConfiguredProfile(
  version: HaproxyVersion,
  edition: HaproxyEdition,
  resource?: vscode.Uri,
): Promise<void> {
  await Promise.all([
    setConfiguredVersion(version, resource),
    setConfiguredEdition(edition, resource),
  ]);
}

export function hapeeSchemaAvailable(version: string): boolean {
  return HAPEE_SCHEMA_VERSIONS.includes(version) || packHapeeVersions().includes(version);
}

export function schemaArtifactId(
  version: HaproxyVersion,
  edition: HaproxyEdition = DEFAULT_HAPROXY_EDITION,
): string {
  if (edition === "hapee" && hapeeSchemaAvailable(version)) {
    return `${version}r1`;
  }
  return version;
}

export function effectiveEditionForVersion(
  version: HaproxyVersion,
  edition: HaproxyEdition,
): HaproxyEdition {
  if (edition === "hapee" && hapeeSchemaAvailable(version)) {
    return "hapee";
  }
  return "community";
}

export function bundleCacheKey(
  version: HaproxyVersion,
  edition: HaproxyEdition = DEFAULT_HAPROXY_EDITION,
): string {
  return `${version}::${effectiveEditionForVersion(version, edition)}`;
}

export interface VersionConfigurationChange {
  versions: HaproxyVersion[];
  affectedFolderUris: (string | undefined)[];
}

interface CollectedVersionChange {
  affectedFolderUris: (string | undefined)[];
  forceReload: boolean;
}

function collectVersionConfigurationChange(
  event: vscode.ConfigurationChangeEvent,
): CollectedVersionChange | undefined {
  const versionSection = `${CONFIG_SECTION}.${CONFIG_VERSION}`;
  const editionSection = `${CONFIG_SECTION}.${CONFIG_EDITION}`;
  const associationsChanged = event.affectsConfiguration("files.associations");
  if (associationsChanged) {
    globRegexCache.clear();
  }
  if (
    !event.affectsConfiguration(versionSection) &&
    !event.affectsConfiguration(editionSection) &&
    !associationsChanged
  ) {
    return undefined;
  }

  const affectedFolderUris: (string | undefined)[] = [];
  const seenFolderUris = new Set<string | undefined>();

  for (const folder of workspace.workspaceFolders ?? []) {
    if (
      associationsChanged ||
      event.affectsConfiguration(versionSection, folder.uri) ||
      event.affectsConfiguration(editionSection, folder.uri)
    ) {
      const folderUri = folder.uri.toString();
      if (!seenFolderUris.has(folderUri)) {
        seenFolderUris.add(folderUri);
        affectedFolderUris.push(folderUri);
      }
    }
  }

  if (affectedFolderUris.length === 0) {
    if (workspace.workspaceFolders?.length) {
      return undefined;
    }
    affectedFolderUris.push(undefined);
  }

  return { affectedFolderUris, forceReload: associationsChanged };
}

function configuredFolderProfiles(): Map<string | undefined, string> {
  const folders = workspace.workspaceFolders ?? [];
  const resources = folders.length > 0 ? folders.map((folder) => folder.uri) : [undefined];
  return new Map(
    resources.map((uri) => [
      uri?.toString(),
      bundleCacheKey(getConfiguredVersionForUri(uri), getConfiguredEditionForUri(uri)),
    ]),
  );
}

export function onVersionConfigurationChanged(
  listener: (change: VersionConfigurationChange) => void,
): vscode.Disposable {
  let profiles = configuredFolderProfiles();
  let pendingVersions = new Set<HaproxyVersion>();
  let pendingFolderUris = new Set<string | undefined>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const handleChange = (change: CollectedVersionChange | undefined): void => {
    if (change) {
      const currentProfiles = configuredFolderProfiles();
      const changedFolders = change.forceReload
        ? change.affectedFolderUris
        : change.affectedFolderUris.filter((uri) => profiles.get(uri) !== currentProfiles.get(uri));
      profiles = currentProfiles;
      if (changedFolders.length === 0) {
        return;
      }
      for (const folderUri of changedFolders) {
        const uri = folderUri ? vscode.Uri.parse(folderUri) : undefined;
        pendingVersions.add(getConfiguredVersionForUri(uri));
        pendingFolderUris.add(folderUri);
      }
      if (change.forceReload) {
        for (const document of workspace.textDocuments) {
          pendingVersions.add(getConfiguredVersionForUri(document.uri));
        }
      }
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = undefined;
        const merged = {
          versions: [...pendingVersions],
          affectedFolderUris: [...pendingFolderUris],
        };
        pendingVersions = new Set();
        pendingFolderUris = new Set();
        listener(merged);
      }, 0);
    }
  };
  const subscription = workspace.onDidChangeConfiguration((event) => {
    handleChange(collectVersionConfigurationChange(event));
  });
  // A pack can make a configured version available or unavailable without any setting changing.
  const packSubscription = onVersionPacksChanged(() => {
    const folders = workspace.workspaceFolders ?? [];
    handleChange({
      affectedFolderUris:
        folders.length > 0
          ? [...new Set(folders.map((folder) => folder.uri.toString()))]
          : [undefined],
      forceReload: true,
    });
  });
  return {
    dispose: () => {
      if (timer) {
        clearTimeout(timer);
      }
      subscription.dispose();
      packSubscription.dispose();
    },
  };
}
