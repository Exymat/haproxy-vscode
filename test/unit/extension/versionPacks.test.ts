import { rmSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { computeDiagnostics } from "../../../src/diagnostics";
import {
  runDocumentVersionedRules,
  runLineVersionedRules,
  runWorkspaceVersionedRules,
  VersionedRule,
} from "../../../src/diagnostics/versioned/registry";
import { activate, deactivate } from "../../../src/extension";
import { getLoadedBundle } from "../../../src/extension/extensionBundle";
import {
  grammarPathForVersion,
  haproxyDocumentSelector,
  isHaproxyLanguageId,
  languageIdForVersion,
  syncDocumentGrammarLanguage,
} from "../../../src/extension/grammar";
import { detectHaproxyConfig } from "../../../src/extension/languageDetection";
import {
  availableHapeeVersions,
  availableVersions,
  getConfiguredEditionForUri,
  getConfiguredVersion,
  getConfiguredVersionForUri,
  HAPEE_SCHEMA_VERSIONS,
  onVersionConfigurationChanged,
  SUPPORTED_HAPROXY_VERSIONS,
  unavailableConfiguredVersion,
} from "../../../src/extension/version";
import {
  createExtensionApi,
  HaproxyExtensionApi,
  refreshInstalledVersionPacks,
  VERSION_PACK_API_VERSION,
} from "../../../src/extension/versionPacks";
import {
  artifactRoot,
  clearVersionPacks,
  onVersionPacksChanged,
  registeredVersionPacks,
  removeVersionPack,
  setVersionPack,
} from "../../../src/extension/versionRegistry";
import { clearLanguageDataCache, loadLanguageData } from "../../../src/language/languageData";
import { clearSchemaCache, loadSchema, loadSchemaAsync } from "../../../src/schema/load";
import { createDocument } from "../../helpers/document";
import { mockExtensionContext } from "../../helpers/extensionContext";
import { loadSchemaBundle } from "../../helpers/schema";
import {
  createVersionPackFixture,
  FIXTURE_KEYWORD,
  FIXTURE_PACK_ID,
  installVersionPack,
  VersionPackFixture,
} from "../../helpers/versionPack";
import * as mock from "../../helpers/vscode";

const LTS = ["2.6", "2.8", "3.0", "3.2", "3.4"];
const fixtures: VersionPackFixture[] = [];

function pack(options?: Parameters<typeof createVersionPackFixture>[0]): VersionPackFixture {
  const fixture = createVersionPackFixture(options);
  fixtures.push(fixture);
  return fixture;
}

let activeContext: ReturnType<typeof mockExtensionContext> | undefined;

function activateCore(): HaproxyExtensionApi {
  activeContext = mockExtensionContext();
  return activate(activeContext as never);
}

function lastOutput(): string {
  return mock.lastOutputChannel?.lines.join("\n") ?? "";
}

async function pickerLabels(): Promise<string[]> {
  await mock.getRegisteredCommand("haproxy.selectVersion")?.();
  return (mock.lastQuickPickItems as Array<{ label: string }>).map((item) => item.label);
}

beforeEach(() => {
  mock.resetMockVscode();
  deactivate();
  clearVersionPacks();
  clearSchemaCache();
  clearLanguageDataCache();
});

afterEach(() => {
  // VS Code disposes these on deactivation; the mock does not.
  mock.Disposable.from(...(activeContext?.subscriptions ?? [])).dispose();
  activeContext = undefined;
  deactivate();
  vi.restoreAllMocks();
  for (const fixture of fixtures.splice(0)) {
    fixture.cleanup();
  }
});

describe("without a version pack", () => {
  it("offers only the built-in LTS versions", async () => {
    const api = activateCore();
    expect(availableVersions()).toEqual(LTS);
    expect(availableHapeeVersions()).toEqual(LTS);
    expect(api.apiVersion).toBe(VERSION_PACK_API_VERSION);
    expect(api.supportedVersions()).toEqual([...LTS, ...LTS.map((version) => `${version}r1`)]);
    expect(await pickerLabels()).toEqual([...LTS, ...LTS.map((version) => `${version} HAPEE`)]);
  });

  it.each(["2.4", "3.5", "3.6-dev"])("falls back to the default for %s", (version) => {
    activateCore();
    mock.setMockConfig("haproxy", "version", version);
    expect(getConfiguredVersion()).toBe("3.2");
    expect(unavailableConfiguredVersion()).toBe(version);
  });

  it("does not claim pack language IDs", () => {
    activateCore();
    for (const id of ["haproxy-2.4", "haproxy-3.5", "haproxy-3.3r1", "haproxy-3.6-dev"]) {
      expect(isHaproxyLanguageId(id)).toBe(false);
    }
    expect(haproxyDocumentSelector()).toHaveLength(11);
    expect(detectHaproxyConfig(["fixture-section one", "    mode http"])).toBe(false);
  });

  it("explains an unavailable version in the status bar", () => {
    const item = new mock.StatusBarItem();
    vi.spyOn(mock.window, "createStatusBarItem").mockReturnValue(item);
    mock.setMockConfig("haproxy", "version", "3.5");
    activateCore();
    expect(item.tooltip).toContain("HAProxy 3.5 is not available, using 3.2");
  });
});

describe("with an installed version pack", () => {
  it("discovers community, HAPEE, and development versions from the manifest", async () => {
    installVersionPack(pack());
    const api = activateCore();
    expect(availableVersions()).toEqual([
      "2.4",
      "2.6",
      "2.8",
      "3.0",
      "3.2",
      "3.3",
      "3.4",
      "3.5",
      "3.6-dev",
    ]);
    expect(availableHapeeVersions()).toEqual(["2.6", "2.8", "3.0", "3.2", "3.3", "3.4"]);
    expect(api.supportedVersions()).toEqual(expect.arrayContaining(["3.5", "3.3r1", "3.6-dev"]));
    const labels = await pickerLabels();
    expect(labels).toEqual(expect.arrayContaining(["2.4", "3.5", "3.6-dev", "3.3 HAPEE"]));
    expect(labels).not.toContain("3.5 HAPEE");
    expect(lastOutput()).toContain(`Version pack ${FIXTURE_PACK_ID} adds: 2.4, 3.3, 3.3r1`);
  });

  it("leaves the exported LTS lists unchanged", () => {
    installVersionPack(pack());
    activateCore();
    expect(SUPPORTED_HAPROXY_VERSIONS).toEqual(LTS);
    expect(HAPEE_SCHEMA_VERSIONS).toEqual(LTS);
  });

  it("resolves settings, editions, and file associations", () => {
    installVersionPack(pack());
    activateCore();
    mock.setMockConfig("haproxy", "version", "3.6-dev");
    expect(getConfiguredVersion()).toBe("3.6-dev");
    expect(unavailableConfiguredVersion()).toBeUndefined();

    const uri = mock.Uri.parse("file:///repo/haproxy.cfg") as never;
    for (const [language, version, edition] of [
      ["haproxy-2.4", "2.4", "community"],
      ["haproxy-3.3r1", "3.3", "hapee"],
      ["haproxy-3.6-dev", "3.6-dev", "community"],
      // No 3.5r1 artifact exists, so the association is ignored.
      ["haproxy-3.5r1", "3.6-dev", "community"],
    ]) {
      mock.setMockConfig("files", "associations", { "*.cfg": language });
      expect(getConfiguredVersionForUri(uri)).toBe(version);
      expect(getConfiguredEditionForUri(uri)).toBe(edition);
    }
  });

  it("maps versions to pack languages and grammars", () => {
    const fixture = pack();
    installVersionPack(fixture);
    activateCore();
    expect(languageIdForVersion("3.6-dev")).toBe("haproxy-3.6-dev");
    expect(languageIdForVersion("3.3", "hapee")).toBe("haproxy-3.3r1");
    expect(languageIdForVersion("3.5", "hapee")).toBe("haproxy-3.5");
    expect(isHaproxyLanguageId("haproxy-3.6-dev")).toBe(true);
    expect(haproxyDocumentSelector()).toEqual(
      expect.arrayContaining([{ language: "haproxy-3.6-dev" }, { language: "haproxy-3.3r1" }]),
    );
    expect(grammarPathForVersion("/core", "3.5")).toBe(
      join(fixture.root, "syntaxes", "haproxy-3.5.tmLanguage.json"),
    );
    expect(grammarPathForVersion("/core", "3.4")).toBe(
      join("/core", "syntaxes", "haproxy-3.4.tmLanguage.json"),
    );
  });

  it("loads schema and language data from the pack directory", async () => {
    installVersionPack(pack());
    activateCore();
    const context = mockExtensionContext() as never;
    expect(loadSchema(context, "3.5").version).toBe("3.5");
    expect(loadSchema(context, "3.5").keywords[FIXTURE_KEYWORD]).toBeDefined();
    expect((await loadSchemaAsync(context, "3.3r1")).version).toBe("3.3r1");
    expect(loadLanguageData(context, "3.6-dev").version).toBe("3.6-dev");
    expect(loadSchema(context, "3.4").keywords[FIXTURE_KEYWORD]).toBeUndefined();
  });

  it("accepts a pack-only keyword that the LTS schema rejects", () => {
    installVersionPack(pack());
    activateCore();
    const context = mockExtensionContext() as never;
    const document = createDocument(`global\n    ${FIXTURE_KEYWORD} 10\n`);
    const codes = (version: string): unknown[] =>
      computeDiagnostics(document, loadSchema(context, version), {
        languageData: loadLanguageData(context, version),
      }).map((diagnostic) => diagnostic.code);
    expect(codes("3.5")).toEqual([]);
    expect(codes("3.4")).toContain("unknown-keyword");
  });

  it("promotes plaintext that opens with a pack section", () => {
    installVersionPack(pack());
    activateCore();
    expect(detectHaproxyConfig(["fixture-section one", "    mode http"])).toBe(true);
  });

  it("never replaces a built-in artifact", () => {
    installVersionPack(pack({ versions: ["3.4", "3.4r1", "3.5"] }));
    activateCore();
    expect(registeredVersionPacks()[0].artifacts).toEqual(["3.5"]);
    expect(artifactRoot("/core", "3.4")).toBe("/core");
    expect(availableVersions().filter((version) => version === "3.4")).toHaveLength(1);
  });

  it("keeps the first pack when two packs ship the same version", () => {
    const first = pack({ versions: ["3.5"] });
    const second = pack({ versions: ["3.5", "3.3"], id: "Other.pack" });
    installVersionPack(first, second);
    activateCore();
    expect(artifactRoot("/core", "3.5")).toBe(first.root);
    expect(artifactRoot("/core", "3.3")).toBe(second.root);
    expect(availableVersions().filter((version) => version === "3.5")).toHaveLength(1);
  });
});

describe("rejected version packs", () => {
  it.each([
    ["a newer API", { apiVersion: VERSION_PACK_API_VERSION + 1 }, "Update the HAProxy extension"],
    ["an older API", { apiVersion: 1 }, "Update the version pack"],
    ["a missing API version", { apiVersion: undefined }, "targets version pack API NaN"],
    ["no versions", { versions: [] }, "does not declare any HAProxy version"],
    ["an invalid version", { versions: ["3.6-dev2"] }, "is not a valid HAProxy version ID"],
  ])("refuses a pack with %s", (_label, options, message) => {
    installVersionPack(pack(options));
    activateCore();
    expect(availableVersions()).toEqual(LTS);
    expect(mock.window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(message),
    );
    expect(lastOutput()).toContain(message);
  });

  it("refuses the whole pack when an artifact is missing", () => {
    const fixture = pack();
    rmSync(join(fixture.root, "schemas", "haproxy-3.5.language.json"));
    installVersionPack(fixture);
    activateCore();
    expect(availableVersions()).toEqual(LTS);
    expect(mock.window.showErrorMessage).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining("HAProxy 3.5 is missing"),
    );
  });

  it("reports the same problem once across refreshes", () => {
    installVersionPack(pack({ apiVersion: VERSION_PACK_API_VERSION + 1 }));
    activateCore();
    mock.triggerMockExtensionsChange();
    expect(mock.window.showErrorMessage).toHaveBeenCalledTimes(1);
  });

  it("ignores extensions without a pack manifest", () => {
    mock.setMockExtensions([
      { id: "a.b", extensionPath: "/a", packageJSON: undefined },
      { id: "c.d", extensionPath: "/c", packageJSON: { haproxyVersionPack: "3.5" } },
    ]);
    activateCore();
    expect(registeredVersionPacks()).toEqual([]);
    expect(mock.window.showErrorMessage).not.toHaveBeenCalled();
  });
});

describe("runtime changes", () => {
  it("registers providers again for the new language set", () => {
    const registered: unknown[] = [];
    const dispose = vi.fn();
    vi.spyOn(mock.languages, "registerHoverProvider").mockImplementation((selector) => {
      registered.push(selector);
      return { provider: undefined, dispose };
    });
    const workspaceSymbols = vi.spyOn(mock.languages, "registerWorkspaceSymbolProvider");
    activateCore();
    expect(registered).toHaveLength(1);

    installVersionPack(pack());
    mock.triggerMockExtensionsChange();
    expect(registered).toHaveLength(2);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(registered[0]).not.toContainEqual({ language: "haproxy-3.5" });
    expect(registered[1]).toContainEqual({ language: "haproxy-3.5" });
    // Global providers have no selector and must not be duplicated.
    expect(workspaceSymbols).toHaveBeenCalledTimes(1);

    mock.triggerMockExtensionsChange();
    expect(registered).toHaveLength(2);
  });

  it("switches an open document when a pack appears and back when it goes away", async () => {
    mock.setMockConfig("haproxy", "version", "3.5");
    const base = createDocument("global\n", "file:///repo/a.cfg");
    const document = Object.assign(base, { languageId: "haproxy" });
    mock.mockTextDocuments.push(document as never);
    activateCore();
    await vi.waitFor(() => expect(document.languageId).toBe("haproxy-3.2"));

    installVersionPack(pack());
    mock.triggerMockExtensionsChange();
    await vi.waitFor(() => expect(document.languageId).toBe("haproxy-3.5"));
    await vi.waitFor(() => expect(getLoadedBundle("3.5")).toBeDefined());

    mock.setMockExtensions([]);
    mock.triggerMockExtensionsChange();
    expect(availableVersions()).toEqual(LTS);
    expect(getLoadedBundle("3.5")).toBeUndefined();
    await vi.waitFor(() => expect(document.languageId).toBe("haproxy-3.2"));
  });

  it("reloads every workspace folder when the available versions change", async () => {
    mock.setMockWorkspaceFolders([
      { uri: mock.Uri.parse("file:///a") },
      { uri: mock.Uri.parse("file:///b") },
    ]);
    mock.setMockConfigForUri(mock.Uri.parse("file:///a"), "haproxy", "version", "3.5");
    const listener = vi.fn();
    const subscription = onVersionConfigurationChanged(listener);
    installVersionPack(pack());
    refreshInstalledVersionPacks();
    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledExactlyOnceWith({
        versions: ["3.5", "3.2"],
        affectedFolderUris: ["file:///a", "file:///b"],
      }),
    );

    // The new profile becomes the baseline, so moving back to an LTS version is a change.
    mock.setMockConfigForUri(mock.Uri.parse("file:///a"), "haproxy", "version", "3.2");
    mock.triggerMockConfigurationChange("haproxy.version");
    await vi.waitFor(() => expect(listener).toHaveBeenCalledTimes(2));
    subscription.dispose();
  });

  it("does not warn about the setting when a file association picks the version", () => {
    mock.setMockConfig("haproxy", "version", "3.5");
    mock.setMockConfig("files", "associations", { "*.cfg": "haproxy-3.4" });
    expect(unavailableConfiguredVersion(mock.Uri.parse("file:///a.cfg") as never)).toBeUndefined();
  });

  it("moves a document off a removed pack language", async () => {
    const document = Object.assign(createDocument("global\n"), { languageId: "haproxy-3.5" });
    await expect(syncDocumentGrammarLanguage(document)).resolves.toBe(true);
    expect(document.languageId).toBe("haproxy-3.2");
  });
});

describe("extension API", () => {
  it("re-runs diagnostics when a pack registers rules after activation", async () => {
    const document = createDocument("global\n", "file:///repo/a.cfg");
    mock.mockTextDocuments.push(Object.assign(document, { languageId: "haproxy-3.2" }) as never);
    const api = activateCore();
    const run = vi.fn(() => []);
    const registration = api.registerVersionedRules([
      { id: "pack", codes: ["pack"], appliesTo: {}, scope: "document", run },
    ]);
    await vi.waitFor(() => expect(run).toHaveBeenCalled());
    registration.dispose();
  });

  it("stops notifying a disposed pack listener", () => {
    const listener = vi.fn();
    const subscription = onVersionPacksChanged(listener);
    const fixture = pack({ versions: ["3.5"] });
    setVersionPack({ id: "a", rootPath: fixture.root, artifacts: ["3.5"], sections: [] });
    subscription.dispose();
    expect(removeVersionPack("a")).toBe(true);
    expect(removeVersionPack("a")).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("registers and disposes a pack that has no manifest", () => {
    const fixture = pack();
    const api = activateCore();
    const registration = api.registerVersionPack({
      extensionUri: mock.Uri.file(fixture.root) as never,
      versions: ["3.5", "3.3r1", "3.3"],
    });
    expect(api.supportedVersions()).toEqual(expect.arrayContaining(["3.5", "3.3r1"]));
    refreshInstalledVersionPacks();
    expect(availableVersions()).toContain("3.5");
    registration.dispose();
    expect(availableVersions()).toEqual(LTS);
  });

  it("keeps a discovered pack registered after its registration is disposed", () => {
    const fixture = pack();
    installVersionPack(fixture);
    const api = activateCore();
    const registration = api.registerVersionPack({
      extensionUri: mock.Uri.file(fixture.root) as never,
      versions: ["2.4", "3.3", "3.3r1", "3.5", "3.6-dev"],
      sections: ["fixture-section"],
      apiVersion: VERSION_PACK_API_VERSION,
    });
    registration.dispose();
    expect(availableVersions()).toContain("3.5");
    expect(registeredVersionPacks()).toHaveLength(1);
  });

  it("treats a pack that was already discovered as unchanged", () => {
    const fixture = pack();
    installVersionPack(fixture);
    const hover = vi.spyOn(mock.languages, "registerHoverProvider");
    const api = activateCore();
    api.registerVersionPack({
      extensionUri: mock.Uri.file(fixture.root) as never,
      versions: ["2.4", "3.3", "3.3r1", "3.5", "3.6-dev"],
      sections: ["fixture-section"],
      apiVersion: VERSION_PACK_API_VERSION,
    });
    expect(registeredVersionPacks()).toHaveLength(1);
    expect(hover).toHaveBeenCalledTimes(1);
  });

  it("recognizes a discovered pack when only the drive letter case differs", () => {
    const fixture = pack();
    installVersionPack(fixture);
    const file = mock.Uri.file.bind(mock.Uri);
    vi.spyOn(mock.Uri, "file").mockImplementation((value: string) =>
      file(value.replace(/^[A-Z]:/, (drive) => drive.toLowerCase())),
    );
    const api = activateCore();
    const changed = vi.fn();
    onVersionPacksChanged(changed);
    api.registerVersionPack({
      extensionUri: mock.Uri.file(fixture.root) as never,
      versions: ["2.4", "3.3", "3.3r1", "3.5", "3.6-dev"],
      sections: ["fixture-section"],
    });
    expect(registeredVersionPacks()).toHaveLength(1);
    expect(changed).not.toHaveBeenCalled();
  });

  it("throws for an incompatible pack", () => {
    const fixture = pack();
    const api = activateCore();
    expect(() =>
      api.registerVersionPack({
        extensionUri: mock.Uri.file(fixture.root) as never,
        versions: ["3.5"],
        apiVersion: VERSION_PACK_API_VERSION + 1,
      }),
    ).toThrow("Update the HAProxy extension");
    expect(availableVersions()).toEqual(LTS);
  });

  it("runs pack rules only in their version window and until disposed", () => {
    const onRulesChanged = vi.fn();
    const api = createExtensionApi({ onRulesChanged });
    const finding = [{ message: "from pack" }] as never;
    const appliesTo = { from: "3.4" };
    const rules: VersionedRule[] = [
      { id: "l", codes: ["l"], appliesTo, scopes: ["line"], run: () => finding },
      { id: "d", codes: ["d"], appliesTo, scope: "document", run: () => finding },
      { id: "w", codes: ["w"], appliesTo, scope: "workspace", run: () => finding },
    ];
    const count = (version: string): number => {
      const { schema } = loadSchemaBundle(version);
      const document = createDocument("");
      const line = { line: 0, section: null, tokens: [], isSectionHeader: false } as never;
      return [
        ...runLineVersionedRules("line", { schema } as never, line, undefined),
        ...runDocumentVersionedRules(document, [], schema, undefined),
        ...runWorkspaceVersionedRules(document, null, schema),
      ].filter((diagnostic) => diagnostic.message === "from pack").length;
    };
    expect(count("3.4")).toBe(0);
    const registration = api.registerVersionedRules(rules);
    expect(count("3.4")).toBe(3);
    expect(count("3.2")).toBe(0);
    registration.dispose();
    expect(count("3.4")).toBe(0);
    expect(onRulesChanged).toHaveBeenCalledTimes(2);
  });
});
