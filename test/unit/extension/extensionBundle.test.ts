import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  BundleLoadStaleError,
  createBundleLoader,
  getLoadedBundle,
  getLoadedBundleForUri,
  invalidateBundleLoad,
} from "../../../src/extension/extensionBundle";
import {
  bundleErrorMessage,
  createExtensionBundleService,
} from "../../../src/extension/extensionBundleService";
import * as languageData from "../../../src/language/languageData";
import * as outputChannel from "../../../src/extension/outputChannel";
import * as schema from "../../../src/schema/load";
import type { HaproxySchema } from "../../../src/schema/types";
import { finalizeParseCacheForClosedDocument } from "../../../src/parser/parseCache";
import { getSymbolIndex } from "../../../src/symbolIndex";
import { hasUriSymbolIndexCache } from "../../../src/symbolIndex/cache";
import { resetMockVscode, setMockConfigForUri, window } from "../../helpers/vscode";
import { createDocument } from "../../helpers/document";
import { mockExtensionContext } from "../../helpers/extensionContext";
import { loadSchemaBundle } from "../../helpers/schema";

const fixture = loadSchemaBundle("3.2");
const fixture34 = loadSchemaBundle("3.4");

function flushImmediate(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

describe("extensionBundle", () => {
  beforeEach(() => {
    resetMockVscode();
    invalidateBundleLoad();
    vi.restoreAllMocks();
  });

  afterEach(async () => {
    invalidateBundleLoad();
    await flushImmediate();
    vi.restoreAllMocks();
  });

  it("resolves a successful load once and caches the bundle per version", async () => {
    const schemaSpy = vi.spyOn(schema, "loadSchemaAsync").mockResolvedValue(fixture.schema);
    const languageSpy = vi
      .spyOn(languageData, "loadLanguageDataAsync")
      .mockResolvedValue(fixture.languageData);
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    const first = await ensureBundle("3.2");
    const second = await ensureBundle("3.2");

    expect(first).toBe(second);
    expect(first.version).toBe("3.2");
    expect(getLoadedBundle("3.2")).toBe(first);
    expect(schemaSpy).toHaveBeenCalledTimes(1);
    expect(languageSpy).toHaveBeenCalledTimes(1);
  });

  it("caches community and HAPEE bundles separately for the same version", async () => {
    const hapeeSchema = {
      ...fixture.schema,
      version: "3.2r1",
      keywords: {
        ...fixture.schema.keywords,
        "module-load": {
          name: "module-load",
          sections: ["global"],
          signatures: ["module-load <path>"],
          sources: ["hapee"],
        },
      },
    };
    vi.spyOn(schema, "loadSchemaAsync").mockImplementation((_context, artifact) =>
      Promise.resolve(artifact === "3.2r1" ? hapeeSchema : fixture.schema),
    );
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    const community = await ensureBundle("3.2", "community");
    const enterprise = await ensureBundle("3.2", "hapee");

    expect(community).not.toBe(enterprise);
    expect(community.edition).toBe("community");
    expect(enterprise.edition).toBe("hapee");
    expect(community.schema.keywords["module-load"]).toBeUndefined();
    expect(enterprise.schema.keywords["module-load"]?.name).toBe("module-load");
    expect("module-load" in fixture.schema.keywords).toBe(false);
  });

  it("loads the 3.4r1 schema when HAPEE is selected for 3.4", async () => {
    const schemaSpy = vi.spyOn(schema, "loadSchemaAsync").mockResolvedValue(fixture34.schema);
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture34.languageData);
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    const bundle = await ensureBundle("3.4", "hapee");

    expect(bundle.edition).toBe("hapee");
    expect(schemaSpy).toHaveBeenCalledWith(expect.anything(), "3.4r1");
  });

  it("fails loudly when a selected HAPEE schema file is missing", async () => {
    const missing = Object.assign(new Error("Failed to load HAProxy schema for 3.2r1"), {
      cause: { code: "ENOENT" },
    });
    vi.spyOn(schema, "loadSchemaAsync").mockImplementation((_context, artifact) => {
      if (artifact === "3.2r1") {
        return Promise.reject(missing);
      }
      return Promise.resolve(fixture.schema);
    });
    vi.spyOn(languageData, "loadLanguageDataAsync").mockImplementation((_context, artifact) => {
      if (artifact === "3.2r1") {
        return Promise.reject(missing);
      }
      return Promise.resolve(fixture.languageData);
    });
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    await expect(ensureBundle("3.2", "hapee")).rejects.toThrow("3.2r1");
    expect(getLoadedBundle("3.2", "hapee")).toBeUndefined();
  });

  it("does not silently substitute community data for a HAPEE load failure", async () => {
    const missing = new Error("Failed to load HAProxy schema for 3.2r1: no such file");
    vi.spyOn(schema, "loadSchemaAsync").mockImplementation((_context, artifact) => {
      if (artifact === "3.2r1") {
        return Promise.reject(missing);
      }
      return Promise.resolve(fixture.schema);
    });
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    await expect(ensureBundle("3.2", "hapee")).rejects.toThrow("no such file");
    expect(getLoadedBundle("3.2", "hapee")).toBeUndefined();
  });

  it("loads and caches different versions independently", async () => {
    const schemaSpy = vi
      .spyOn(schema, "loadSchemaAsync")
      .mockImplementation((_context, version) =>
        Promise.resolve(version === "3.4" ? fixture34.schema : fixture.schema),
      );
    vi.spyOn(languageData, "loadLanguageDataAsync").mockImplementation((_context, version) =>
      Promise.resolve(version === "3.4" ? fixture34.languageData : fixture.languageData),
    );
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    const bundle32 = await ensureBundle("3.2");
    const bundle34 = await ensureBundle("3.4");

    expect(bundle32.version).toBe("3.2");
    expect(bundle34.version).toBe("3.4");
    expect(getLoadedBundle("3.2")).toBe(bundle32);
    expect(getLoadedBundle("3.4")).toBe(bundle34);
    expect(schemaSpy).toHaveBeenCalledTimes(2);
  });

  it("shares one in-flight promise across concurrent ensureBundle calls", async () => {
    let resolveSchema!: (value: HaproxySchema) => void;
    const schemaSpy = vi.spyOn(schema, "loadSchemaAsync").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSchema = resolve;
        }),
    );
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    const pendingA = ensureBundle("3.2");
    const pendingB = ensureBundle("3.2");
    await flushImmediate();

    expect(pendingA).toBe(pendingB);
    expect(schemaSpy).toHaveBeenCalledTimes(1);

    resolveSchema(fixture.schema);
    const [resultA, resultB] = await Promise.all([pendingA, pendingB]);
    expect(resultA).toBe(resultB);
  });

  it("rejects an in-flight load immediately when invalidated", async () => {
    let resolveSchema!: (value: HaproxySchema) => void;
    vi.spyOn(schema, "loadSchemaAsync").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSchema = resolve;
        }),
    );
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const { ensureBundle, invalidate } = createBundleLoader(mockExtensionContext() as never);

    const pending = ensureBundle("3.2");
    await flushImmediate();
    invalidate("3.2");

    await expect(pending).rejects.toBeInstanceOf(BundleLoadStaleError);
    expect(getLoadedBundle("3.2")).toBeUndefined();

    resolveSchema(fixture.schema);
    await flushImmediate();
    expect(getLoadedBundle("3.2")).toBeUndefined();
  });

  it("rejects an in-flight bundle when all versions are invalidated", async () => {
    let finish!: (value: HaproxySchema) => void;
    vi.spyOn(schema, "loadSchemaAsync").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const { ensureBundle, invalidate } = createBundleLoader(mockExtensionContext() as never);
    const pending = ensureBundle("3.2").catch((error: unknown) => error);
    await flushImmediate();
    invalidate();
    finish(fixture.schema);
    expect(await pending).toBeInstanceOf(BundleLoadStaleError);
    expect(getLoadedBundle("3.2")).toBeUndefined();
  });

  it("invalidates only the targeted version", async () => {
    vi.spyOn(schema, "loadSchemaAsync").mockImplementation((_context, version) =>
      Promise.resolve(version === "3.4" ? fixture34.schema : fixture.schema),
    );
    vi.spyOn(languageData, "loadLanguageDataAsync").mockImplementation((_context, version) =>
      Promise.resolve(version === "3.4" ? fixture34.languageData : fixture.languageData),
    );
    const { ensureBundle, invalidate } = createBundleLoader(mockExtensionContext() as never);

    const bundle32 = await ensureBundle("3.2");
    const bundle34 = await ensureBundle("3.4");
    invalidate("3.2");

    expect(getLoadedBundle("3.2")).toBeUndefined();
    expect(getLoadedBundle("3.4")).toBe(bundle34);

    const reloaded = await ensureBundle("3.2");
    expect(reloaded).not.toBe(bundle32);
    expect(reloaded.version).toBe("3.2");
  });

  it("rejects an in-flight load when invalidated after schema resolves", async () => {
    let resolveSchema!: (value: HaproxySchema) => void;
    vi.spyOn(schema, "loadSchemaAsync").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSchema = resolve;
        }),
    );
    let resolveLanguage!: (value: languageData.HaproxyLanguageData) => void;
    vi.spyOn(languageData, "loadLanguageDataAsync").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveLanguage = resolve;
        }),
    );
    const { ensureBundle, invalidate } = createBundleLoader(mockExtensionContext() as never);

    const pending = ensureBundle("3.2");
    await flushImmediate();
    resolveSchema(fixture.schema);
    await flushImmediate();
    invalidate("3.2");

    await expect(pending).rejects.toBeInstanceOf(BundleLoadStaleError);

    resolveLanguage(fixture.languageData);
    await flushImmediate();
    expect(getLoadedBundle("3.2")).toBeUndefined();
  });

  it("allows a fresh load after stale invalidation", async () => {
    let resolveSchema!: (value: HaproxySchema) => void;
    const schemaSpy = vi.spyOn(schema, "loadSchemaAsync").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSchema = resolve;
        }),
    );
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const { ensureBundle, invalidate } = createBundleLoader(mockExtensionContext() as never);

    const stale = ensureBundle("3.4");
    await flushImmediate();
    invalidate("3.4");
    await expect(stale).rejects.toBeInstanceOf(BundleLoadStaleError);

    const fresh = ensureBundle("3.4");
    await flushImmediate();
    resolveSchema(fixture.schema);
    const loaded = await fresh;

    expect(loaded.version).toBe("3.4");
    expect(schemaSpy).toHaveBeenCalledTimes(2);
    expect(getLoadedBundle("3.4")).toBe(loaded);
  });

  it("stores bundle load errors and rejects subsequent calls until invalidate", async () => {
    const schemaSpy = vi
      .spyOn(schema, "loadSchemaAsync")
      .mockRejectedValue(new Error("schema load failed"));
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const { ensureBundle, invalidate } = createBundleLoader(mockExtensionContext() as never);

    await flushImmediate();
    await expect(ensureBundle("3.2")).rejects.toThrow("schema load failed");
    await flushImmediate();
    await expect(ensureBundle("3.2")).rejects.toThrow("schema load failed");
    expect(schemaSpy).toHaveBeenCalledTimes(1);
    expect(getLoadedBundle("3.2")).toBeUndefined();

    invalidate("3.2");
    schemaSpy.mockResolvedValue(fixture.schema);
    const loaded = await ensureBundle("3.2");
    await flushImmediate();
    expect(loaded.version).toBe("3.2");
    expect(schemaSpy).toHaveBeenCalledTimes(2);
  });

  it("discards stale load errors without caching bundleLoadError", async () => {
    let rejectSchema!: (error: Error) => void;
    const schemaSpy = vi.spyOn(schema, "loadSchemaAsync").mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectSchema = reject;
        }),
    );
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const { ensureBundle, invalidate } = createBundleLoader(mockExtensionContext() as never);

    const pending = ensureBundle("3.2");
    await flushImmediate();
    invalidate("3.2");
    rejectSchema(new Error("late schema failure"));

    await expect(pending).rejects.toBeInstanceOf(BundleLoadStaleError);
    schemaSpy.mockResolvedValue(fixture.schema);
    const recovered = await ensureBundle("3.2");
    expect(recovered).toEqual(expect.objectContaining({ version: "3.2", schema: fixture.schema }));
  });

  it("rejects when language data load fails", async () => {
    vi.spyOn(schema, "loadSchemaAsync").mockResolvedValue(fixture.schema);
    vi.spyOn(languageData, "loadLanguageDataAsync").mockRejectedValue(new Error("language failed"));
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    await expect(ensureBundle("3.2")).rejects.toThrow("language failed");
    expect(getLoadedBundle("3.2")).toBeUndefined();
  });

  it("wraps non-Error language load failures", async () => {
    vi.spyOn(schema, "loadSchemaAsync").mockResolvedValue(fixture.schema);
    vi.spyOn(languageData, "loadLanguageDataAsync").mockRejectedValue("language string failure");
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    await expect(ensureBundle("3.2")).rejects.toThrow("language string failure");
  });

  it("loads bundle for a document URI version", async () => {
    const uri = { toString: () => "file:///workspace/app.cfg" };
    setMockConfigForUri(uri, "haproxy", "version", "3.4");
    vi.spyOn(schema, "loadSchemaAsync").mockImplementation((_context, version) =>
      Promise.resolve(version === "3.4" ? fixture34.schema : fixture.schema),
    );
    vi.spyOn(languageData, "loadLanguageDataAsync").mockImplementation((_context, version) =>
      Promise.resolve(version === "3.4" ? fixture34.languageData : fixture.languageData),
    );
    const { ensureBundleForUri } = createBundleLoader(mockExtensionContext() as never);

    const bundle = await ensureBundleForUri(uri as never);
    expect(bundle.version).toBe("3.4");
    expect(getLoadedBundleForUri(uri as never)).toBe(bundle);
  });

  it("clears all cached bundles when invalidate is called without a version", async () => {
    vi.spyOn(schema, "loadSchemaAsync").mockImplementation((_context, version) =>
      Promise.resolve(version === "3.4" ? fixture34.schema : fixture.schema),
    );
    vi.spyOn(languageData, "loadLanguageDataAsync").mockImplementation((_context, version) =>
      Promise.resolve(version === "3.4" ? fixture34.languageData : fixture.languageData),
    );
    const { ensureBundle, invalidate } = createBundleLoader(mockExtensionContext() as never);

    await ensureBundle("3.2");
    await ensureBundle("3.4");
    expect(getLoadedBundle("3.2")).toBeDefined();
    expect(getLoadedBundle("3.4")).toBeDefined();

    invalidate();
    expect(getLoadedBundle("3.2")).toBeUndefined();
    expect(getLoadedBundle("3.4")).toBeUndefined();
    expect(getLoadedBundle()).toBeUndefined();
  });

  it("clears symbol index caches when invalidate is called without a version", () => {
    const { invalidate } = createBundleLoader(mockExtensionContext() as never);
    const document = createDocument(
      "backend api\n    server s1 127.0.0.1:80",
      "file:///bundle-symbol-cache.cfg",
    );
    const first = getSymbolIndex(document, fixture.schema, 4000);
    expect(first).not.toBeNull();
    finalizeParseCacheForClosedDocument(document);
    expect(hasUriSymbolIndexCache(document)).toBe(true);

    invalidate();

    expect(hasUriSymbolIndexCache(document)).toBe(false);
    expect(getSymbolIndex(document, fixture.schema, 4000)).not.toBe(first);
  });

  it("clears symbol index caches when a version is invalidated", () => {
    const { invalidate } = createBundleLoader(mockExtensionContext() as never);
    const document = createDocument(
      "backend api\n    server s1 127.0.0.1:80",
      "file:///bundle-version-symbol-cache.cfg",
    );
    const first = getSymbolIndex(document, fixture.schema, 4000);
    expect(first).not.toBeNull();
    finalizeParseCacheForClosedDocument(document);
    expect(hasUriSymbolIndexCache(document)).toBe(true);

    invalidate("3.2");

    expect(hasUriSymbolIndexCache(document)).toBe(false);
    expect(getSymbolIndex(document, fixture.schema, 4000)).not.toBe(first);
  });

  it("returns undefined from getLoadedBundle when multiple versions are cached", async () => {
    vi.spyOn(schema, "loadSchemaAsync").mockImplementation((_context, version) =>
      Promise.resolve(version === "3.4" ? fixture34.schema : fixture.schema),
    );
    vi.spyOn(languageData, "loadLanguageDataAsync").mockImplementation((_context, version) =>
      Promise.resolve(version === "3.4" ? fixture34.languageData : fixture.languageData),
    );
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    await ensureBundle("3.2");
    await ensureBundle("3.4");
    expect(getLoadedBundle()).toBeUndefined();
  });

  it("wraps unexpected non-Error failures during bundle load", async () => {
    vi.spyOn(schema, "loadSchemaAsync").mockResolvedValue(fixture.schema);
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    vi.spyOn(outputChannel, "logBundleLoadSucceeded").mockImplementation(() => {
      throw new Error("post-load failure");
    });
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    await expect(ensureBundle("3.2")).rejects.toThrow("post-load failure");
    await flushImmediate();
  });

  it("wraps string post-load failures during bundle load", async () => {
    vi.spyOn(schema, "loadSchemaAsync").mockResolvedValue(fixture.schema);
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    vi.spyOn(outputChannel, "logBundleLoadSucceeded").mockImplementation(() => {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- exercises non-Error sync failure path
      throw "string post-load failure";
    });
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    await expect(ensureBundle("3.2")).rejects.toThrow("string post-load failure");
    await flushImmediate();
  });

  it("wraps non-Error failures thrown before schema load", async () => {
    vi.spyOn(outputChannel, "logBundleLoadStarted").mockImplementation(() => {
      throw new Error("startup string failure");
    });
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    await expect(ensureBundle("3.2")).rejects.toThrow("startup string failure");
    await flushImmediate();
  });

  it("wraps non-Error failures cached by the outer load promise catch", async () => {
    vi.spyOn(schema, "loadSchemaAsync").mockRejectedValue("string schema failure");
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const { ensureBundle } = createBundleLoader(mockExtensionContext() as never);

    await flushImmediate();
    await expect(ensureBundle("3.2")).rejects.toThrow("string schema failure");
    await flushImmediate();
    await expect(ensureBundle("3.2")).rejects.toThrow("string schema failure");
  });

  it("rejects stale loads from the outer async catch", async () => {
    vi.spyOn(schema, "loadSchemaAsync").mockResolvedValue(fixture.schema);
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const { ensureBundle, invalidate } = createBundleLoader(mockExtensionContext() as never);
    vi.spyOn(outputChannel, "logBundleLoadSucceeded").mockImplementation(() => {
      invalidate("3.2");
      throw new Error("late failure");
    });

    await expect(ensureBundle("3.2")).rejects.toBeInstanceOf(BundleLoadStaleError);
  });

  it("reports non-Error bundle failures from the safe service loader", async () => {
    vi.spyOn(schema, "loadSchemaAsync").mockRejectedValue("string schema failure");
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const service = createExtensionBundleService(mockExtensionContext() as never);

    await expect(service.safeEnsureBundle()).resolves.toBeUndefined();

    expect(window.showErrorMessage).toHaveBeenCalledWith(
      "HAProxy extension failed to load schema: string schema failure",
    );
  });

  it("formats Error and non-Error bundle failure messages", () => {
    expect(bundleErrorMessage(new Error("typed failure"))).toBe("typed failure");
    expect(bundleErrorMessage("string failure")).toBe("string failure");
  });

  it("throws a clear workspace schema error when the safe bundle loader cannot recover", async () => {
    vi.spyOn(schema, "loadSchemaAsync").mockRejectedValue(new Error("schema unavailable"));
    vi.spyOn(languageData, "loadLanguageDataAsync").mockResolvedValue(fixture.languageData);
    const service = createExtensionBundleService(mockExtensionContext() as never);

    await expect(service.resolveWorkspaceSchema(undefined)).rejects.toThrow(
      "HAProxy schema bundle is unavailable",
    );
  });

  it("reports bundle errors only once until reset or dispose", () => {
    const service = createExtensionBundleService(mockExtensionContext() as never);

    service.reportBundleError("first");
    service.reportBundleError("second");
    expect(window.showErrorMessage).toHaveBeenCalledTimes(1);
    expect(window.showErrorMessage).toHaveBeenLastCalledWith(
      "HAProxy extension failed to load schema: first",
    );

    service.resetErrorReporting();
    service.reportBundleError("after reset");
    expect(window.showErrorMessage).toHaveBeenCalledTimes(2);
    expect(window.showErrorMessage).toHaveBeenLastCalledWith(
      "HAProxy extension failed to load schema: after reset",
    );

    service.dispose();
    service.reportBundleError("after dispose");
    expect(window.showErrorMessage).toHaveBeenCalledTimes(3);
    expect(window.showErrorMessage).toHaveBeenLastCalledWith(
      "HAProxy extension failed to load schema: after dispose",
    );
  });
});
