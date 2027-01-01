/** Discovers installed version packs and exposes the API they register through. */
import * as fs from "fs";
import * as path from "path";
import { ARTIFACT_FORMAT } from "../schema/metadata.generated";
import * as vscode from "vscode";

import { registerPackVersionedRules, VersionedRule } from "../diagnostics/versioned/registry";
import { logVersionPackRegistered, logVersionPackRejected } from "./outputChannel";
import { HAPEE_SCHEMA_VERSIONS, SUPPORTED_HAPROXY_VERSIONS } from "./version";
import { parseArtifactId } from "./versionId";
import { registeredVersionPacks, removeVersionPack, setVersionPack } from "./versionRegistry";

/**
 * Version of the pack contract: this API, the `haproxyVersionPack` manifest
 * field, and the schema shape. Bump it when a published pack would break.
 */
export const VERSION_PACK_API_VERSION = ARTIFACT_FORMAT;

/** Manifest field a pack declares so its versions exist before its code runs. */
const MANIFEST_FIELD = "haproxyVersionPack";

export interface VersionPackRegistration {
  extensionUri: vscode.Uri;
  /** Artifact IDs such as `3.5`, `3.3r1`, or `3.6-dev`. */
  versions: readonly string[];
  /** Section headers used for plaintext detection. */
  sections?: readonly string[];
  /** Pack API version the pack was built for. Defaults to the current one. */
  apiVersion?: number;
}

export interface HaproxyExtensionApi {
  readonly apiVersion: number;
  /** Throws when the pack is incompatible or an artifact is missing. */
  registerVersionPack: (registration: VersionPackRegistration) => vscode.Disposable;
  registerVersionedRules: (rules: readonly VersionedRule[]) => vscode.Disposable;
  /** Artifact IDs that are usable now, both built-in and from packs. */
  supportedVersions: () => string[];
}

interface PackManifest {
  apiVersion: number;
  versions: string[];
  sections: string[];
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function readPackManifest(packageJson: unknown): PackManifest | null {
  const field = (packageJson as Record<string, unknown> | undefined)?.[MANIFEST_FIELD];
  if (typeof field !== "object" || field === null) {
    return null;
  }
  const manifest = field as Record<string, unknown>;
  return {
    apiVersion: typeof manifest.apiVersion === "number" ? manifest.apiVersion : Number.NaN,
    versions: stringList(manifest.versions),
    sections: stringList(manifest.sections),
  };
}

function isBuiltInArtifact(artifactId: string): boolean {
  const builtIn = [
    ...SUPPORTED_HAPROXY_VERSIONS,
    ...HAPEE_SCHEMA_VERSIONS.map((version) => `${version}r1`),
  ];
  return builtIn.includes(artifactId);
}

function missingArtifactFile(rootPath: string, artifactId: string): string | undefined {
  return [
    path.join("schemas", `haproxy-${artifactId}.schema.json`),
    path.join("schemas", `haproxy-${artifactId}.language.json`),
    path.join("syntaxes", `haproxy-${artifactId}.tmLanguage.json`),
  ].find((file) => !fs.existsSync(path.join(rootPath, file)));
}

/** Explains why a pack cannot be used, or returns undefined when it can. */
function packProblem(
  rootPath: string,
  versions: readonly string[],
  apiVersion: number,
): string | undefined {
  if (apiVersion !== VERSION_PACK_API_VERSION) {
    const advice =
      apiVersion > VERSION_PACK_API_VERSION
        ? "Update the HAProxy extension."
        : "Update the version pack.";
    return `it targets version pack API ${apiVersion}, but this HAProxy extension provides ${VERSION_PACK_API_VERSION}. ${advice}`;
  }
  if (versions.length === 0) {
    return "it does not declare any HAProxy version.";
  }
  for (const version of versions) {
    if (!parseArtifactId(version)) {
      return `"${version}" is not a valid HAProxy version ID.`;
    }
    const missing = missingArtifactFile(rootPath, version);
    if (missing) {
      return `HAProxy ${version} is missing ${missing}.`;
    }
  }
  return undefined;
}

function registerPack(id: string, rootPath: string, manifest: PackManifest): void {
  const problem = packProblem(rootPath, manifest.versions, manifest.apiVersion);
  if (problem) {
    throw new Error(`HAProxy version pack ${id} was not loaded: ${problem}`);
  }
  // The core owns the LTS versions, so a pack cannot replace a built-in schema.
  const artifacts = manifest.versions.filter((version) => !isBuiltInArtifact(version));
  if (setVersionPack({ id, rootPath, artifacts, sections: manifest.sections })) {
    logVersionPackRegistered(id, artifacts);
  }
}

const reportedProblems = new Set<string>();

function reportPackProblem(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  if (reportedProblems.has(message)) {
    return;
  }
  reportedProblems.add(message);
  logVersionPackRejected(message);
  void vscode.window.showErrorMessage(message);
}

/** Packs found through their manifest, as opposed to runtime-only registrations. */
const discoveredPackIds = new Set<string>();

/** Same form as `extensionUri.fsPath`, which lowercases a Windows drive letter. */
function packRootPath(extension: vscode.Extension<unknown>): string {
  return vscode.Uri.file(extension.extensionPath).fsPath;
}

function packIdForPath(rootPath: string): string {
  const owner = vscode.extensions.all.find((extension) => packRootPath(extension) === rootPath);
  return owner?.id ?? rootPath;
}

/** Syncs the registry with the extensions VS Code currently has enabled. */
export function refreshInstalledVersionPacks(): void {
  const present = new Set<string>();
  for (const extension of vscode.extensions.all) {
    const manifest = readPackManifest(extension.packageJSON);
    if (!manifest) {
      continue;
    }
    try {
      registerPack(extension.id, packRootPath(extension), manifest);
      present.add(extension.id);
      discoveredPackIds.add(extension.id);
    } catch (error) {
      reportPackProblem(error);
    }
  }
  for (const id of [...discoveredPackIds]) {
    if (!present.has(id)) {
      discoveredPackIds.delete(id);
      removeVersionPack(id);
    }
  }
}

export function registerVersionPackDiscovery(context: vscode.ExtensionContext): void {
  reportedProblems.clear();
  discoveredPackIds.clear();
  refreshInstalledVersionPacks();
  context.subscriptions.push(vscode.extensions.onDidChange(refreshInstalledVersionPacks));
}

export function createExtensionApi(options: { onRulesChanged: () => void }): HaproxyExtensionApi {
  return {
    apiVersion: VERSION_PACK_API_VERSION,
    registerVersionPack(registration) {
      const rootPath = registration.extensionUri.fsPath;
      const id = packIdForPath(rootPath);
      registerPack(id, rootPath, {
        apiVersion: registration.apiVersion ?? VERSION_PACK_API_VERSION,
        versions: [...registration.versions],
        sections: [...(registration.sections ?? [])],
      });
      return new vscode.Disposable(() => {
        if (discoveredPackIds.has(id)) {
          return;
        }
        removeVersionPack(id);
      });
    },
    registerVersionedRules(rules) {
      const remove = registerPackVersionedRules(rules);
      options.onRulesChanged();
      return new vscode.Disposable(() => {
        remove();
        options.onRulesChanged();
      });
    },
    supportedVersions() {
      return [
        ...SUPPORTED_HAPROXY_VERSIONS,
        ...HAPEE_SCHEMA_VERSIONS.map((version) => `${version}r1`),
        ...registeredVersionPacks().flatMap((pack) => pack.artifacts),
      ];
    },
  };
}
