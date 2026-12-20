import * as fs from "node:fs";

import {
  clearLanguageDataCache,
  findKeywordByPrefix,
  loadLanguageData,
  loadLanguageDataAsync,
} from "../../../src/language/languageData";
import { resetMockVscode } from "../../helpers/vscode";
import { mockExtensionContext } from "../../helpers/extensionContext";
import {
  HAPEE_SCHEMA_VERSIONS,
  loadLanguageData as loadFixtureLanguageData,
  loadSchemaBundle,
  SUPPORTED_VERSIONS,
} from "../../helpers/schema";
import { createTempSchemaFixture } from "../../helpers/tempSchema";

describe("loadLanguageData", () => {
  beforeEach(() => {
    resetMockVscode();
    clearLanguageDataCache();
  });

  it("loads and caches language data by version", () => {
    const context = mockExtensionContext();
    const first = loadLanguageData(context as never, "3.2");
    const second = loadLanguageData(context as never, "3.2");
    expect(first).toBe(second);
    expect(first.version).toBe("3.2");
    expect(first.keywords.mode).toBeDefined();
  });

  it("returns cached language data from the async loader", async () => {
    const context = mockExtensionContext();
    const first = await loadLanguageDataAsync(context as never, "3.2");
    const second = await loadLanguageDataAsync(context as never, "3.2");
    expect(first).toBe(second);
    expect(first.version).toBe("3.2");
  });

  it("returns fresh data after cache clear", () => {
    const context = mockExtensionContext();
    const before = loadLanguageData(context as never, "3.4");
    clearLanguageDataCache();
    const after = loadLanguageData(context as never, "3.4");
    expect(after).not.toBe(before);
    expect(after.version).toBe("3.4");
  });

  it("keeps the freshly loaded language data when a pre-invalidation read finishes last", async () => {
    let finish!: (raw: string) => void;
    const oldData = JSON.stringify(loadFixtureLanguageData("3.4"));
    const read = vi.spyOn(fs.promises, "readFile").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    try {
      const context = mockExtensionContext() as never;
      const old = loadLanguageDataAsync(context, "3.4");
      clearLanguageDataCache();
      const fresh = loadLanguageData(context, "3.4");
      finish(oldData);
      await old;
      expect(loadLanguageData(context, "3.4")).toBe(fresh);
    } finally {
      read.mockRestore();
    }
  });

  it("throws when language data file is missing", () => {
    expect(() => loadLanguageData({ extensionPath: "/nonexistent" } as never, "3.4")).toThrow(
      /Failed to load HAProxy language data for 3\.4/,
    );
  });

  it("throws when async language data load fails", async () => {
    await expect(
      loadLanguageDataAsync({ extensionPath: "/nonexistent" } as never, "3.4"),
    ).rejects.toThrow(/Failed to load HAProxy language data for 3\.4/);
  });

  it("wraps non-Error throws from async language data load", async () => {
    const context = mockExtensionContext();
    const readSpy = vi.spyOn(fs.promises, "readFile").mockRejectedValue("async-boom");
    await expect(loadLanguageDataAsync(context as never, "3.4")).rejects.toThrow(
      /Failed to load HAProxy language data.*async-boom/,
    );
    readSpy.mockRestore();
  });

  it("throws when sync language data file contains invalid JSON", () => {
    clearLanguageDataCache();
    const fixture = createTempSchemaFixture("haproxy-language-error-", {
      "haproxy-3.4.language.json": "{not-json",
    });
    try {
      expect(() =>
        loadLanguageData({ extensionPath: fixture.extensionPath } as never, "3.4"),
      ).toThrow(/Failed to load HAProxy language data for 3\.4/);
    } finally {
      fixture.cleanup();
    }
  });
});

describe("sample group names", () => {
  it("keeps language sample fetches and converters inside the schema", () => {
    const versions = [
      ...SUPPORTED_VERSIONS,
      ...HAPEE_SCHEMA_VERSIONS.map((version) => `${version}r1`),
    ];
    for (const version of versions) {
      const { schema, languageData } = loadSchemaBundle(version);
      for (const group of ["sample_fetches", "sample_converters"] as const) {
        const names = languageData.groups[group].map((item) => item.name);
        const unknown = names
          .filter((name) => !(name in schema[group]))
          .map((name) => `${version} ${group} ${name}`);
        expect(unknown).toEqual([]);
      }
    }
  });
});

describe("findKeywordByPrefix", () => {
  const data = loadFixtureLanguageData("3.4");

  it("returns exact keyword match", () => {
    const hit = findKeywordByPrefix(data, "mode");
    expect(hit?.name).toBe("mode");
  });

  it("returns longest prefix match", () => {
    const hit = findKeywordByPrefix(data, "tcp-request connection accept");
    expect(hit?.name).toBe("tcp-request connection");
  });

  it("returns undefined when no keyword matches", () => {
    expect(findKeywordByPrefix(data, "zzzznotakeyword")).toBeUndefined();
    expect(findKeywordByPrefix(data, "")).toBeUndefined();
  });
});
