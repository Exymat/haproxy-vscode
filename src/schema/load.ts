/** Loads and caches versioned HAProxy schema JSON from the extension. */
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";

import { DEFAULT_HAPROXY_VERSION, HaproxyVersion } from "../extension/version";
import { artifactRoot } from "../extension/versionRegistry";
import { normalizeSchemaData } from "./contract";
import type { HaproxySchema } from "./types";

let schemaCache = new Map<HaproxyVersion, HaproxySchema>();

export function clearSchemaCache(): void {
  schemaCache = new Map();
}

function schemaFilePath(context: vscode.ExtensionContext, version: HaproxyVersion): string {
  return path.join(
    artifactRoot(context.extensionPath, version),
    "schemas",
    `haproxy-${version}.schema.json`,
  );
}

export function loadSchema(
  context: vscode.ExtensionContext,
  version: HaproxyVersion = DEFAULT_HAPROXY_VERSION,
): HaproxySchema {
  const cached = schemaCache.get(version);
  if (cached) {
    return cached;
  }
  const schemaPath = schemaFilePath(context, version);
  try {
    const raw = fs.readFileSync(schemaPath, "utf-8");
    const data = normalizeSchemaData(JSON.parse(raw) as unknown);
    schemaCache.set(version, data);
    return data;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to load HAProxy schema for ${version} from ${schemaPath}: ${message}`, {
      cause: error,
    });
  }
}

export async function loadSchemaAsync(
  context: vscode.ExtensionContext,
  version: HaproxyVersion = DEFAULT_HAPROXY_VERSION,
): Promise<HaproxySchema> {
  const cache = schemaCache;
  const cached = cache.get(version);
  if (cached) {
    return cached;
  }
  const schemaPath = schemaFilePath(context, version);
  try {
    const raw = await fs.promises.readFile(schemaPath, "utf-8");
    const data = cache.get(version) ?? normalizeSchemaData(JSON.parse(raw) as unknown);
    cache.set(version, data);
    return data;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to load HAProxy schema for ${version} from ${schemaPath}: ${message}`, {
      cause: error,
    });
  }
}
