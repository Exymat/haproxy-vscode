import { describe, test } from "vitest";
import type { ExtensionContext } from "vscode";

import {
  clearLanguageDataCache,
  clearSchemaCache,
  HAPEE_SCHEMA_VERSIONS,
  loadLanguageDataAsync as loadLanguageDataAsyncImpl,
  loadSchemaAsync as loadSchemaAsyncImpl,
  schemaArtifactId,
  SUPPORTED_HAPROXY_VERSIONS,
} from "./generated/featureBundle";
import { extensionRoot } from "./helpers";

// Avoid Vite export getters on the cached path.
const loadSchemaAsync = loadSchemaAsyncImpl;
const loadLanguageDataAsync = loadLanguageDataAsyncImpl;
const context = { extensionPath: extensionRoot } as ExtensionContext;

async function loadBundle(version?: string) {
  await Promise.all([loadSchemaAsync(context, version), loadLanguageDataAsync(context, version)]);
}

describe("startup", () => {
  const versions = [
    ...SUPPORTED_HAPROXY_VERSIONS,
    ...HAPEE_SCHEMA_VERSIONS.map((version) => schemaArtifactId(version, "hapee")),
  ];
  for (const version of versions) {
    test(`loadSchemaBundle cold (${version})`, async ({ bench, task }) => {
      const name = task.name;
      await bench(
        name,
        {
          beforeEach() {
            clearSchemaCache();
            clearLanguageDataCache();
          },
        },
        () => loadBundle(version),
      ).run();
    });
  }

  test("loadSchemaBundle warm", async ({ bench }) => {
    await loadBundle();
    await bench("loadSchemaBundle warm", () => loadBundle()).run();
  });
});
