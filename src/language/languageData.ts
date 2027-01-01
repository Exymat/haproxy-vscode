/** Loads and caches versioned HAProxy language documentation data. */
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";

import { clearLanguageDataIndexCache } from "./languageDataIndexes";
import { DEFAULT_HAPROXY_VERSION, HaproxyVersion } from "../extension/version";
import { restoreArtifact } from "../schema/artifact";
import { artifactRoot } from "../extension/versionRegistry";

export interface LanguageExample {
  title: string;
  code: string;
}

export interface LanguageGroupItem {
  name: string;
  description: string;
  signature: string;
  rulesets: string[];
  docsUrl?: string;
  examples?: LanguageExample[];
}

export interface LanguageArgumentValue {
  name: string;
  description: string;
}

export interface LanguageArgumentParam {
  parameter: string;
  description: string;
  values: LanguageArgumentValue[];
}

export interface LanguageKeywordVariant {
  chapter: string;
  sections: string[];
  signatures: string[];
  description: string;
  docsUrl: string;
  arguments?: LanguageArgumentParam[];
  contexts?: string[];
  examples?: LanguageExample[];
}

export interface LanguageKeyword {
  name: string;
  sections: string[];
  signatures: string[];
  description: string;
  docsUrl: string;
  arguments?: LanguageArgumentParam[];
  variants?: LanguageKeywordVariant[];
  examples?: LanguageExample[];
}

export interface HaproxyLanguageData {
  version: string;
  docsBaseUrl: string;
  keywords: Record<string, LanguageKeyword>;
  groups: Record<string, LanguageGroupItem[]>;
  conditionalDirectives?: ConditionalDirectiveInfo[];
}

export interface ConditionalDirectiveInfo {
  name: string;
  signature: string;
  description: string;
  docsChapter?: string;
}

let languageDataCache = new Map<HaproxyVersion, HaproxyLanguageData>();

function assertLanguageDataContract(data: HaproxyLanguageData): void {
  if (!data.version || typeof data.version !== "string") {
    throw new Error("HAProxy language data is missing a version string");
  }
  if (!data.keywords || typeof data.keywords !== "object") {
    throw new Error("HAProxy language data is missing keywords");
  }
  if (!data.groups || typeof data.groups !== "object") {
    throw new Error("HAProxy language data is missing groups");
  }
}

function normalizeLanguageData(data: HaproxyLanguageData): HaproxyLanguageData {
  restoreArtifact(data, "language");
  assertLanguageDataContract(data);
  return data;
}

export function clearLanguageDataCache(): void {
  languageDataCache = new Map();
  clearLanguageDataIndexCache();
}

function languageFilePath(context: vscode.ExtensionContext, version: HaproxyVersion): string {
  return path.join(
    artifactRoot(context.extensionPath, version),
    "schemas",
    `haproxy-${version}.language.json`,
  );
}

export function loadLanguageData(
  context: vscode.ExtensionContext,
  version: HaproxyVersion = DEFAULT_HAPROXY_VERSION,
): HaproxyLanguageData {
  const cached = languageDataCache.get(version);
  if (cached) {
    return cached;
  }
  const filePath = languageFilePath(context, version);
  try {
    const raw = fs.readFileSync(filePath, "utf-8");
    const data = normalizeLanguageData(JSON.parse(raw) as HaproxyLanguageData);
    languageDataCache.set(version, data);
    return data;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to load HAProxy language data for ${version} from ${filePath}: ${message}`,
      { cause: error },
    );
  }
}

export async function loadLanguageDataAsync(
  context: vscode.ExtensionContext,
  version: HaproxyVersion = DEFAULT_HAPROXY_VERSION,
): Promise<HaproxyLanguageData> {
  const cache = languageDataCache;
  const cached = cache.get(version);
  if (cached) {
    return cached;
  }
  const filePath = languageFilePath(context, version);
  try {
    const raw = await fs.promises.readFile(filePath, "utf-8");
    const data =
      cache.get(version) ?? normalizeLanguageData(JSON.parse(raw) as HaproxyLanguageData);
    cache.set(version, data);
    return data;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to load HAProxy language data for ${version} from ${filePath}: ${message}`,
      { cause: error },
    );
  }
}

export function findKeywordByPrefix(
  data: HaproxyLanguageData,
  prefix: string,
): LanguageKeyword | undefined {
  const lower = prefix.toLowerCase();
  if (data.keywords[lower]) {
    return data.keywords[lower];
  }
  const parts = lower.split(/\s+/);
  for (let length = parts.length; length > 0; length -= 1) {
    const candidate = parts.slice(0, length).join(" ");
    const hit = data.keywords[candidate];
    if (hit) {
      return hit;
    }
  }
  return undefined;
}
