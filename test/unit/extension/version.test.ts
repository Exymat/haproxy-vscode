import { computeDiagnostics } from "../../../src/diagnostics";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
import { mockTextDocuments, Uri } from "../../helpers/vscode";
import {
  DEFAULT_HAPROXY_VERSION,
  effectiveEditionForVersion,
  getConfiguredEdition,
  getConfiguredEditionForUri,
  getConfiguredVersion,
  getConfiguredVersionForUri,
  HAPEE_SCHEMA_VERSIONS,
  onVersionConfigurationChanged,
  schemaArtifactId,
  setConfiguredVersion,
  SUPPORTED_HAPROXY_VERSIONS,
} from "../../../src/extension/version";
import {
  ConfigurationTarget,
  resetMockVscode,
  setMockConfig,
  setMockConfigForUri,
  setMockWorkspaceFolders,
  triggerMockConfigurationChange,
  triggerMockFolderConfigurationChange,
  workspace,
} from "../../helpers/vscode";

describe("version", () => {
  it("uses the longest association in either order and the latest equal-length match", () => {
    resetMockVscode();
    const uri = Uri.parse("file:///repo/legacy/site.cfg") as never;
    const specific = { "**/legacy/*.cfg": "haproxy-2.6" };
    const general = { "*.cfg": "haproxy-3.4" };
    for (const associations of [
      { ...specific, ...general },
      { ...general, ...specific },
    ]) {
      setMockConfig("files", "associations", associations);
      expect(getConfiguredVersionForUri(uri)).toBe("2.6");
    }
    setMockConfig("files", "associations", { "s*.cfg": "haproxy-3.2", "*e.cfg": "haproxy-2.8" });
    expect(getConfiguredVersionForUri(uri)).toBe("2.8");
  });

  it("resolves matching explicit versioned file associations", () => {
    const uri = Uri.parse("file:///test.cfg") as never;
    mockTextDocuments.push({ uri, languageId: "haproxy", getText: () => "" } as never);
    for (const [language, version, edition] of [
      ["haproxy-2.8r1", "2.8", "hapee"],
      ["haproxy-3.0", "3.0", "community"],
      ["haproxy-9.9", "3.2", "community"],
      ["plaintext", "3.2", "community"],
    ]) {
      setMockConfig("files", "associations", { "*.cfg": language });
      expect(getConfiguredVersionForUri(uri)).toBe(version);
      expect(getConfiguredEditionForUri(uri)).toBe(edition);
    }
    setMockConfig("files", "associations", { "*.cfg": "haproxy-2.8r1" });
    vi.spyOn(HAPEE_SCHEMA_VERSIONS, "includes").mockReturnValueOnce(false);
    expect(getConfiguredVersionForUri(uri)).toBe("3.2");
    setMockConfig("files", "associations", { "*.conf": "haproxy-2.8r1" });
    expect(getConfiguredVersionForUri(uri)).toBe("3.2");
  });

  it("ignores an invalid character range and continues to valid associations", () => {
    const uri = Uri.parse("file:///test.cfg") as never;
    setMockConfig("files", "associations", {
      "[z-a]*.cfg": "haproxy-3.4",
      "*.cfg": "haproxy-2.8",
    });
    expect(getConfiguredVersionForUri(uri)).toBe("2.8");
    expect(getConfiguredVersionForUri(Uri.parse("file:///other.txt") as never)).toBe(
      DEFAULT_HAPROXY_VERSION,
    );
  });

  it("resolves file associations for a URI that is not open", () => {
    const uri = Uri.parse("file:///closed.cfg") as unknown as import("vscode").Uri;
    setMockConfig("files", "associations", { "*.cfg": "haproxy-3.4r1" });
    expect(getConfiguredVersionForUri(uri)).toBe("3.4");
    expect(getConfiguredEditionForUri(uri)).toBe("hapee");
    setMockConfig("files", "associations", {
      "**/*.cfg": "haproxy-2.8",
      "file?.cfg": "haproxy-3.0",
    });
    expect(getConfiguredVersionForUri(Uri.parse("file:///nested/app.cfg") as never)).toBe("2.8");
    expect(getConfiguredVersionForUri(Uri.parse("file:///file1.cfg") as never)).toBe("3.0");
    setMockWorkspaceFolders([{ uri: Uri.parse("file:///repo"), name: "repo" }]);
    setMockConfig("files", "associations", { "haproxy.d/*.cfg": "haproxy-2.6" });
    expect(getConfiguredVersionForUri(Uri.parse("file:///repo/haproxy.d/app.cfg") as never)).toBe(
      "2.6",
    );
    setMockConfig("files", "associations", { "**.cfg": "haproxy-3.2" });
    expect(getConfiguredVersionForUri(Uri.parse("file:///deep/nested.cfg") as never)).toBe("3.2");
    setMockConfig("files", "associations", { "[a-z]*.cfg": "haproxy-3.4" });
    expect(getConfiguredVersionForUri(Uri.parse("file:///test.cfg") as never)).toBe("3.4");
    expect(getConfiguredVersionForUri(Uri.parse("file:///1test.cfg") as never)).toBe(
      DEFAULT_HAPROXY_VERSION,
    );
    setMockConfig("files", "associations", { "[!0-9]*.cfg": "haproxy-3.4" });
    expect(getConfiguredVersionForUri(Uri.parse("file:///test.cfg") as never)).toBe("3.4");
    setMockConfig("files", "associations", { "foo[.cfg": "haproxy-3.4" });
    expect(getConfiguredVersionForUri(Uri.parse("file:///foo[.cfg") as never)).toBe("3.4");
    expect(getConfiguredVersionForUri(Uri.parse("file:///foo[.cfg") as never)).toBe("3.4");
  });

  it("keeps a 3.4 association on a 2.6 folder before, during, and after opening the file", () => {
    resetMockVscode();
    mockTextDocuments.length = 0;
    const uri = Uri.parse("file:///repo/special.cfg") as unknown as import("vscode").Uri;
    setMockWorkspaceFolders([{ uri: Uri.parse("file:///repo"), name: "repo" }]);
    setMockConfig("haproxy", "version", "2.6");
    setMockConfig("files", "associations", { "special.cfg": "haproxy-3.4" });
    expect(getConfiguredVersionForUri(uri)).toBe("3.4");

    mockTextDocuments.push({ uri, languageId: "haproxy-3.4", getText: () => "" } as never);
    expect(getConfiguredVersionForUri(uri)).toBe("3.4");

    mockTextDocuments.length = 0;
    expect(getConfiguredVersionForUri(uri)).toBe("3.4");
    expect(getConfiguredVersionForUri(Uri.parse("file:///repo/other.cfg") as never)).toBe("2.6");

    const content = "global\n    acme.scheduler default";
    const associated = createDocument(content, "file:///repo/special.cfg");
    const folderDefault = createDocument(content, "file:///repo/other.cfg");
    const bundle34 = loadSchemaBundle("3.4");
    const bundle26 = loadSchemaBundle("2.6");
    expect(
      computeDiagnostics(associated, bundle34.schema, { languageData: bundle34.languageData }).some(
        (diagnostic) => diagnostic.code === "unknown-keyword",
      ),
    ).toBe(false);
    expect(
      computeDiagnostics(folderDefault, bundle26.schema, {
        languageData: bundle26.languageData,
      }).some((diagnostic) => diagnostic.code === "unknown-keyword"),
    ).toBe(true);
  });

  it("matches brace associations the same way before, during, and after opening", () => {
    resetMockVscode();
    mockTextDocuments.length = 0;
    const uri = Uri.parse("file:///repo/app.cfg") as unknown as import("vscode").Uri;
    setMockWorkspaceFolders([{ uri: Uri.parse("file:///repo"), name: "repo" }]);
    setMockConfig("haproxy", "version", "2.6");
    setMockConfig("files", "associations", { "**/*.{cfg,conf}": "haproxy-3.4" });
    expect(getConfiguredVersionForUri(uri)).toBe("3.4");
    mockTextDocuments.push({ uri, languageId: "haproxy-3.4", getText: () => "" } as never);
    expect(getConfiguredVersionForUri(uri)).toBe("3.4");
    mockTextDocuments.length = 0;
    expect(getConfiguredVersionForUri(uri)).toBe("3.4");
    expect(getConfiguredVersionForUri(Uri.parse("file:///repo/app.conf") as never)).toBe("3.4");
    expect(getConfiguredVersionForUri(Uri.parse("file:///repo/app.txt") as never)).toBe("2.6");
    setMockConfig("files", "associations", { "**/*.{cfg}": "haproxy-3.4" });
    expect(getConfiguredVersionForUri(uri)).toBe("2.6");
    setMockConfig("files", "associations", { "**/*.{cfg,}": "haproxy-3.4" });
    expect(getConfiguredVersionForUri(uri)).toBe("2.6");
  });

  it("keeps globstar directory boundaries in file associations", () => {
    resetMockVscode();
    setMockWorkspaceFolders([{ uri: Uri.parse("file:///repo"), name: "repo" }]);
    setMockConfig("haproxy", "version", "2.6");
    setMockConfig("files", "associations", { "prod/**/*.cfg": "haproxy-3.4" });
    expect(getConfiguredVersionForUri(Uri.parse("file:///repo/prod/web.cfg") as never)).toBe("3.4");
    expect(getConfiguredVersionForUri(Uri.parse("file:///repo/prod/app/web.cfg") as never)).toBe(
      "3.4",
    );
    expect(getConfiguredVersionForUri(Uri.parse("file:///repo/production/web.cfg") as never)).toBe(
      "2.6",
    );
  });

  it("leaves malformed brace associations unexpanded", () => {
    const uri = Uri.parse("file:///repo/app.cfg") as unknown as import("vscode").Uri;
    setMockConfig("haproxy", "version", "2.6");
    setMockConfig("files", "associations", { "**/*.{cfg}": "haproxy-3.4" });
    expect(getConfiguredVersionForUri(uri)).toBe("2.6");
    setMockConfig("files", "associations", { "**/*.{cfg,}": "haproxy-3.4" });
    expect(getConfiguredVersionForUri(uri)).toBe("2.6");
    setMockConfig("files", "associations", { "**/*.{,conf}": "haproxy-3.4" });
    expect(getConfiguredVersionForUri(uri)).toBe("2.6");
  });

  beforeEach(() => {
    resetMockVscode();
    vi.restoreAllMocks();
  });

  it("returns configured version when valid", () => {
    for (const version of SUPPORTED_HAPROXY_VERSIONS) {
      setMockConfig("haproxy", "version", version);
      expect(getConfiguredVersion()).toBe(version);
    }
  });

  it("returns default when version is missing or invalid", () => {
    expect(getConfiguredVersion()).toBe(DEFAULT_HAPROXY_VERSION);
    setMockConfig("haproxy", "version", "9.9");
    expect(getConfiguredVersion()).toBe(DEFAULT_HAPROXY_VERSION);
    setMockConfig("haproxy", "version", "");
    expect(getConfiguredVersion()).toBe(DEFAULT_HAPROXY_VERSION);
  });

  it("returns default community edition when missing or invalid", () => {
    expect(getConfiguredEdition()).toBe("community");
    setMockConfig("haproxy", "edition", "enterprise");
    expect(getConfiguredEdition()).toBe("community");
  });

  it("discovers OSS schema versions and ignores HAPEE r1 filenames", () => {
    expect(SUPPORTED_HAPROXY_VERSIONS).toEqual(["2.6", "2.8", "3.0", "3.2", "3.4"]);
    expect(SUPPORTED_HAPROXY_VERSIONS.every((version) => /^\d+\.\d+$/.test(version))).toBe(true);
    expect(HAPEE_SCHEMA_VERSIONS).toEqual(["2.6", "2.8", "3.0", "3.2", "3.4"]);
  });

  it("maps HAPEE edition selections onto r1 artifacts", () => {
    expect(effectiveEditionForVersion("3.4", "hapee")).toBe("hapee");
    expect(effectiveEditionForVersion("3.2", "hapee")).toBe("hapee");
    expect(effectiveEditionForVersion("3.2", "community")).toBe("community");
    expect(schemaArtifactId("3.2", "hapee")).toBe("3.2r1");
    expect(schemaArtifactId("3.4", "hapee")).toBe("3.4r1");
    expect(schemaArtifactId("3.4", "community")).toBe("3.4");
    expect(effectiveEditionForVersion("9.9", "hapee")).toBe("community");
    expect(schemaArtifactId("9.9", "hapee")).toBe("9.9");
  });

  it("notifies onVersionConfigurationChanged when edition changes", async () => {
    const listener = vi.fn();
    onVersionConfigurationChanged(listener);
    setMockConfig("haproxy", "edition", "hapee");
    triggerMockConfigurationChange("haproxy.edition");
    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledWith({
        versions: [DEFAULT_HAPROXY_VERSION],
        affectedFolderUris: [undefined],
      }),
    );
  });

  it("reads version scoped to a workspace resource", () => {
    const uri = { toString: () => "file:///workspace-a/app.cfg" };
    setMockConfig("haproxy", "version", "3.2");
    setMockConfigForUri(uri, "haproxy", "version", "2.6");
    expect(getConfiguredVersionForUri(uri as never)).toBe("2.6");
    expect(getConfiguredVersion()).toBe("3.2");
  });

  it("updates version at workspace-folder target when resource is in a folder", async () => {
    const uri = { toString: () => "file:///workspace/app.cfg" };
    setMockWorkspaceFolders([{ uri: { toString: () => "file:///workspace" } }]);
    const baseConfig = workspace.getConfiguration("haproxy", uri);
    let capturedTarget: number | undefined;
    vi.spyOn(workspace, "getConfiguration").mockReturnValue({
      get: baseConfig.get.bind(baseConfig),
      update: (key: string, value: unknown, target?: number) => {
        capturedTarget = target;
        baseConfig.update(key, value, target);
      },
    });

    await setConfiguredVersion("3.4", uri as never);
    expect(capturedTarget).toBe(ConfigurationTarget.WorkspaceFolder);
    expect(getConfiguredVersionForUri(uri as never)).toBe("3.4");
  });

  it("updates version at workspace target when folders exist but no resource is given", async () => {
    setMockWorkspaceFolders([{ uri: { fsPath: "/workspace" } }]);
    const baseConfig = workspace.getConfiguration("haproxy");
    let capturedTarget: number | undefined;
    vi.spyOn(workspace, "getConfiguration").mockReturnValue({
      get: baseConfig.get.bind(baseConfig),
      update: (key: string, value: unknown, target?: number) => {
        capturedTarget = target;
        baseConfig.update(key, value, target);
      },
    });

    await setConfiguredVersion("3.4");
    expect(capturedTarget).toBe(ConfigurationTarget.Workspace);
    expect(getConfiguredVersion()).toBe("3.4");
  });

  it("updates version at global target without workspace folders", async () => {
    setMockWorkspaceFolders(undefined);
    const baseConfig = workspace.getConfiguration("haproxy");
    let capturedTarget: number | undefined;
    vi.spyOn(workspace, "getConfiguration").mockReturnValue({
      get: baseConfig.get.bind(baseConfig),
      update: (key: string, value: unknown, target?: number) => {
        capturedTarget = target;
        baseConfig.update(key, value, target);
      },
    });

    await setConfiguredVersion("2.8");
    expect(capturedTarget).toBe(ConfigurationTarget.Global);
  });

  it("notifies onVersionConfigurationChanged with affected versions and folders", async () => {
    const listener = vi.fn();
    onVersionConfigurationChanged(listener);
    setMockConfig("haproxy", "version", "3.0");
    triggerMockConfigurationChange("haproxy.version");
    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledWith({
        versions: ["3.0"],
        affectedFolderUris: [undefined],
      }),
    );
  });

  it("ignores unrelated configuration changes", () => {
    const listener = vi.fn();
    onVersionConfigurationChanged(listener);
    triggerMockConfigurationChange("editor.tabSize");
    expect(listener).not.toHaveBeenCalled();
  });

  it("notifies onVersionConfigurationChanged when file associations change the profile", async () => {
    resetMockVscode();
    mockTextDocuments.length = 0;
    const listener = vi.fn();
    onVersionConfigurationChanged(listener);
    setMockConfig("haproxy", "version", "2.6");
    mockTextDocuments.push({
      uri: Uri.parse("file:///test.cfg"),
      languageId: "haproxy",
      getText: () => "",
    } as never);
    setMockConfig("files", "associations", { "*.cfg": "haproxy-3.4" });
    triggerMockConfigurationChange("files.associations");
    await vi.waitFor(() => expect(listener).toHaveBeenCalled());
    const change = listener.mock.calls[0]?.[0] as { versions: string[] } | undefined;
    expect(change?.versions).toEqual(expect.arrayContaining(["3.4"]));
  });

  it("collects affected workspace folders for folder-scoped version changes", async () => {
    setMockWorkspaceFolders([
      { uri: { toString: () => "file:///folder-a", fsPath: "/folder-a" }, name: "a" },
      { uri: { toString: () => "file:///folder-b", fsPath: "/folder-b" }, name: "b" },
    ]);
    setMockConfigForUri({ toString: () => "file:///folder-b" }, "haproxy", "version", "3.4");

    const listener = vi.fn();
    onVersionConfigurationChanged(listener);
    setMockConfigForUri({ toString: () => "file:///folder-a" }, "haproxy", "version", "2.6");
    triggerMockFolderConfigurationChange("haproxy.version", {
      folderUris: ["file:///folder-a"],
    });

    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledWith({
        versions: ["2.6"],
        affectedFolderUris: ["file:///folder-a"],
      }),
    );
  });

  it("deduplicates repeated workspace folders in version change events", async () => {
    setMockWorkspaceFolders([
      { uri: { toString: () => "file:///folder-a", fsPath: "/folder-a" }, name: "a" },
      { uri: { toString: () => "file:///folder-a", fsPath: "/folder-a" }, name: "a-copy" },
    ]);

    const listener = vi.fn();
    onVersionConfigurationChanged(listener);
    setMockConfigForUri({ toString: () => "file:///folder-a" }, "haproxy", "version", "2.6");
    triggerMockFolderConfigurationChange("haproxy.version", {
      folderUris: ["file:///folder-a"],
    });

    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledWith({
        versions: ["2.6"],
        affectedFolderUris: ["file:///folder-a"],
      }),
    );
  });

  it("does not turn a change outside current roots into a global profile reload", () => {
    vi.useFakeTimers();
    const listener = vi.fn();
    setMockWorkspaceFolders([{ uri: Uri.parse("file:///current") }]);
    const subscription = onVersionConfigurationChanged(listener);
    try {
      triggerMockFolderConfigurationChange("haproxy.version", {
        global: true,
        folderUris: ["file:///removed"],
      });
      vi.runAllTimers();
      expect(listener).not.toHaveBeenCalled();
    } finally {
      subscription.dispose();
      vi.useRealTimers();
    }
  });

  it("reloads the first profile change for a root added after activation", () => {
    vi.useFakeTimers();
    const first = Uri.parse("file:///original");
    const added = Uri.parse("file:///added");
    setMockWorkspaceFolders([{ uri: first }]);
    const listener = vi.fn();
    const subscription = onVersionConfigurationChanged(listener);
    try {
      setMockWorkspaceFolders([{ uri: first }, { uri: added }]);
      setMockConfigForUri(added, "haproxy", "version", "2.6");
      triggerMockFolderConfigurationChange("haproxy.version", { folderUris: [added.toString()] });
      vi.runAllTimers();
      expect(listener).toHaveBeenCalledExactlyOnceWith({
        versions: ["2.6"],
        affectedFolderUris: [added.toString()],
      });
    } finally {
      subscription.dispose();
      vi.useRealTimers();
    }
  });

  it("ignores unchanged profiles and refreshes only roots whose effective profile changed", () => {
    vi.useFakeTimers();
    setMockWorkspaceFolders([{ uri: Uri.parse("file:///a") }, { uri: Uri.parse("file:///b") }]);
    const listener = vi.fn();
    const subscription = onVersionConfigurationChanged(listener);
    try {
      triggerMockConfigurationChange("haproxy.version");
      vi.runAllTimers();
      expect(listener).not.toHaveBeenCalled();
      setMockConfigForUri(Uri.parse("file:///a"), "haproxy", "edition", "hapee");
      triggerMockConfigurationChange("haproxy.edition");
      vi.runAllTimers();
      expect(listener).toHaveBeenCalledExactlyOnceWith({
        versions: [DEFAULT_HAPROXY_VERSION],
        affectedFolderUris: ["file:///a"],
      });
    } finally {
      subscription.dispose();
      vi.useRealTimers();
    }
  });

  it("coalesces adjacent version and edition events into one profile change", async () => {
    const listener = vi.fn();
    onVersionConfigurationChanged(listener);
    setMockConfig("haproxy", "version", "3.0");
    triggerMockConfigurationChange("haproxy.version");
    setMockConfig("haproxy", "edition", "hapee");
    triggerMockConfigurationChange("haproxy.edition");
    await vi.waitFor(() =>
      expect(listener).toHaveBeenCalledExactlyOnceWith({
        versions: ["3.0"],
        affectedFolderUris: [undefined],
      }),
    );
  });

  it("cancels a pending profile change when disposed", () => {
    vi.useFakeTimers();
    try {
      const listener = vi.fn();
      const disposable = onVersionConfigurationChanged(listener);
      setMockConfig("haproxy", "edition", "hapee");
      triggerMockConfigurationChange("haproxy.edition");

      disposable.dispose();
      vi.runAllTimers();

      expect(listener).not.toHaveBeenCalled();
      triggerMockConfigurationChange("haproxy.edition");
      vi.runAllTimers();
      expect(listener).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("disposes an idle profile-change subscription", () => {
    const listener = vi.fn();
    const disposable = onVersionConfigurationChanged(listener);

    disposable.dispose();
    triggerMockConfigurationChange("haproxy.version");

    expect(listener).not.toHaveBeenCalled();
  });
});
