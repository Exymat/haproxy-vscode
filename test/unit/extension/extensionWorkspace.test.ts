import * as symbolIndex from "../../../src/symbolIndex";
import { activate, deactivate } from "../../../src/extension";
import { getLoadedBundle } from "../../../src/extension/extensionBundle";
import * as grammar from "../../../src/extension/grammar";
import {
  getLastDiagnosticCollection,
  mockTextDocuments,
  resetMockVscode,
  setMockConfig,
  setMockConfigForUri,
  setMockWorkspaceFile,
  setMockWorkspaceFolders,
  triggerMockCloseTextDocument,
  triggerMockConfigurationChange,
  triggerMockFolderConfigurationChange,
  triggerMockWorkspaceFoldersChange,
  workspace,
  Uri,
} from "../../helpers/vscode";
import { mockExtensionContext } from "../../helpers/extensionContext";
import { createDocument, updateDocument } from "../../helpers/document";
import { loadSchema } from "../../helpers/schema";
import { workspaceFolder, defaultWorkspaceSymbolSettings } from "../workspaceSymbolIndex/helpers";

const schema = loadSchema("3.4");
type MockDoc = (typeof mockTextDocuments)[number];

function diagnosticSetUris(collection: ReturnType<typeof getLastDiagnosticCollection>): string[] {
  return (
    collection?.set.mock.calls.map((call) => {
      const uri = call[0] as { toString?: () => string };
      return typeof uri?.toString === "function" ? uri.toString() : String(uri);
    }) ?? []
  );
}

async function pumpRebuildTimers(): Promise<void> {
  await Promise.resolve();
  await vi.runAllTimersAsync();
  await Promise.resolve();
  await vi.runAllTimersAsync();
}

async function waitUntilIndexed(uri: string): Promise<void> {
  await vi.waitFor(
    async () => {
      await pumpRebuildTimers();
      expect(hasIndexedUri(uri)).toBe(true);
    },
    { timeout: 2000 },
  );
}

function hasIndexedUri(uri: string): boolean {
  return symbolIndex.getWorkspaceSymbolIndexes().some((index) => index.documents.has(uri));
}

describe("extension workspace symbol integration", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetMockVscode();
    deactivate();
  });

  afterEach(() => {
    deactivate();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("replaces discarded buffer symbols with on-disk symbols when a document closes", async () => {
    setMockConfig("haproxy", "workspaceSymbols.enabled", true);
    const uri = "file:///repo/backend.cfg";
    setMockWorkspaceFolders([workspaceFolder("file:///repo")]);
    setMockWorkspaceFile(uri, "backend saved");
    const document = createDocument("backend discarded", uri);
    mockTextDocuments.push(document as never);
    activate(mockExtensionContext() as never);
    await waitUntilIndexed(uri);
    expect(
      symbolIndex.getWorkspaceSymbolIndex(document)?.definitions.has("proxy-section:discarded"),
    ).toBe(true);

    mockTextDocuments.length = 0;
    triggerMockCloseTextDocument(document as never);
    await pumpRebuildTimers();
    const index = symbolIndex.getWorkspaceSymbolIndex(document);
    expect(index?.definitions.has("proxy-section:saved")).toBe(true);
    expect(index?.definitions.has("proxy-section:discarded")).toBe(false);
  });

  it("ignores excluded watcher events", async () => {
    setMockConfig("haproxy", "workspaceSymbols.exclude", ["**/vendor/**"]);
    setMockConfig("haproxy", "workspaceSymbols.debounceMs", 100);
    setMockWorkspaceFolders([workspaceFolder("file:///repo")]);

    const watchers: Array<{
      triggerCreate: (uri: unknown) => void;
      triggerChange: (uri: unknown) => void;
      triggerDelete: (uri: unknown) => void;
    }> = [];
    vi.spyOn(workspace, "createFileSystemWatcher").mockImplementation(() => {
      const watcher = {
        onDidCreate: (listener: (uri: unknown) => void) => {
          watcher.triggerCreate = listener;
          return { dispose: () => {} };
        },
        onDidChange: (listener: (uri: unknown) => void) => {
          watcher.triggerChange = listener;
          return { dispose: () => {} };
        },
        onDidDelete: (listener: (uri: unknown) => void) => {
          watcher.triggerDelete = listener;
          return { dispose: () => {} };
        },
        dispose: vi.fn(),
        triggerCreate: (_uri: unknown) => {},
        triggerChange: (_uri: unknown) => {},
        triggerDelete: (_uri: unknown) => {},
      };
      watchers.push(watcher);
      return watcher as never;
    });

    const findFilesSpy = vi.spyOn(workspace, "findFiles");
    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();
    findFilesSpy.mockClear();

    watchers[0]?.triggerCreate(Uri.file("file:///repo/vendor/x.cfg"));
    await vi.runAllTimersAsync();
    expect(findFilesSpy).not.toHaveBeenCalled();
  });

  it("does not create workspace watchers when workspace symbols are disabled", () => {
    setMockConfig("haproxy", "workspaceSymbols.enabled", false);
    const watcherSpy = vi.spyOn(workspace, "createFileSystemWatcher");

    activate(mockExtensionContext() as never);

    expect(watcherSpy).not.toHaveBeenCalled();
    expect(symbolIndex.getWorkspaceSymbolIndex()).toBeNull();
  });

  it("disposes prior workspace watchers on settings change without leaking subscriptions", async () => {
    setMockWorkspaceFolders([workspaceFolder("file:///repo")]);
    setMockConfig("haproxy", "workspaceSymbols.include", ["**/*.cfg", "**/*.conf"]);

    const createdWatchers: Array<{ dispose: ReturnType<typeof vi.fn> }> = [];
    const watcherSpy = vi.spyOn(workspace, "createFileSystemWatcher").mockImplementation(() => {
      const watcher = {
        onDidCreate: () => ({ dispose: () => {} }),
        onDidChange: () => ({ dispose: () => {} }),
        onDidDelete: () => ({ dispose: () => {} }),
        dispose: vi.fn(),
      };
      createdWatchers.push(watcher);
      return watcher as never;
    });

    const context = mockExtensionContext();
    activate(context as never);
    await vi.runAllTimersAsync();

    const subscriptionsAfterActivate = context.subscriptions.length;
    const watchersPerConfigure = 2;
    expect(watcherSpy.mock.calls.length).toBe(watchersPerConfigure);

    const settingsChangeCount = 5;
    for (let i = 0; i < settingsChangeCount; i++) {
      setMockConfig("haproxy", "workspaceSymbols.include", [`**/*-${i}.cfg`, `**/*-${i}.conf`]);
      triggerMockConfigurationChange("haproxy");
      await vi.runAllTimersAsync();
    }

    expect(watcherSpy.mock.calls.length).toBe(watchersPerConfigure * (settingsChangeCount + 1));

    const activeWatcherCount = createdWatchers.length - watchersPerConfigure;
    for (let i = 0; i < activeWatcherCount; i++) {
      expect(createdWatchers[i]?.dispose).toHaveBeenCalled();
    }
    for (let i = activeWatcherCount; i < createdWatchers.length; i++) {
      expect(createdWatchers[i]?.dispose).not.toHaveBeenCalled();
    }

    expect(context.subscriptions.length).toBe(subscriptionsAfterActivate);

    deactivate();
    for (let i = activeWatcherCount; i < createdWatchers.length; i++) {
      expect(createdWatchers[i]?.dispose).toHaveBeenCalled();
    }
  });

  it("rebuilds workspace symbols for non-excluded watcher events", async () => {
    setMockConfig("haproxy", "workspaceSymbols.exclude", ["**/vendor/**"]);
    setMockConfig("haproxy", "workspaceSymbols.debounceMs", 100);
    setMockWorkspaceFolders([workspaceFolder("file:///repo")]);
    setMockWorkspaceFile("file:///repo/haproxy.cfg", "backend api");
    mockTextDocuments.push(createDocument("backend api", "file:///repo/existing.cfg") as never);

    const watchers: Array<{
      triggerCreate: (uri: unknown) => void;
      triggerChange: (uri: unknown) => void;
      triggerDelete: (uri: unknown) => void;
    }> = [];
    vi.spyOn(workspace, "createFileSystemWatcher").mockImplementation(() => {
      const watcher = {
        onDidCreate: (listener: (uri: unknown) => void) => {
          watcher.triggerCreate = listener;
          return { dispose: () => {} };
        },
        onDidChange: (listener: (uri: unknown) => void) => {
          watcher.triggerChange = listener;
          return { dispose: () => {} };
        },
        onDidDelete: (listener: (uri: unknown) => void) => {
          watcher.triggerDelete = listener;
          return { dispose: () => {} };
        },
        dispose: vi.fn(),
        triggerCreate: (_uri: unknown) => {},
        triggerChange: (_uri: unknown) => {},
        triggerDelete: (_uri: unknown) => {},
      };
      watchers.push(watcher);
      return watcher as never;
    });

    activate(mockExtensionContext() as never);
    await waitUntilIndexed("file:///repo/haproxy.cfg");

    watchers[0]?.triggerCreate(Uri.file("file:///repo/haproxy.cfg"));
    await waitUntilIndexed("file:///repo/haproxy.cfg");

    watchers[0]?.triggerChange(Uri.file("file:///repo/haproxy.cfg"));
    await waitUntilIndexed("file:///repo/haproxy.cfg");

    watchers[0]?.triggerDelete(Uri.file("file:///repo/haproxy.cfg"));
    await pumpRebuildTimers();
    expect(symbolIndex.getWorkspaceSymbolIndexes().length).toBeGreaterThan(0);
  });

  it("skips workspace rebuild when reopening unchanged indexed content", async () => {
    const openListeners: Array<(doc: MockDoc) => void> = [];
    vi.spyOn(workspace, "onDidOpenTextDocument").mockImplementation((listener) => {
      openListeners.push(listener);
      return { dispose: () => {} };
    });

    setMockWorkspaceFile("file:///test.cfg", "backend api");
    const doc = createDocument("backend api", "file:///test.cfg") as MockDoc;
    mockTextDocuments.push(doc);

    activate(mockExtensionContext() as never);
    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings({ debounceMs: 100 }),
      4000,
      { scope: "full", document: doc as never },
    );
    await waitUntilIndexed("file:///test.cfg");

    const rebuildSpy = vi.spyOn(symbolIndex, "scheduleWorkspaceSymbolIndexRebuild");
    openListeners.at(-1)?.(createDocument("backend api", "file:///test.cfg") as MockDoc);
    await Promise.resolve();

    expect(symbolIndex.resolveWorkspaceRebuildScopeOnOpen(doc as never)).toBe("none");
    expect(
      rebuildSpy.mock.calls.some((call) => {
        const options = call[3] as
          { scope?: string; document?: { uri: { toString: () => string } } } | undefined;
        return options?.document?.uri.toString() === "file:///test.cfg";
      }),
    ).toBe(false);
    expect(symbolIndex.isWorkspaceRebuildPending()).toBe(false);
  });

  it("schedules incremental workspace rebuild when a haproxy document changes", async () => {
    const changeListeners: Array<(event: { document: MockDoc }) => void> = [];
    vi.spyOn(workspace, "onDidChangeTextDocument").mockImplementation((listener) => {
      changeListeners.push(listener);
      return {
        dispose: () => {},
        trigger(doc: MockDoc) {
          listener({ document: doc });
        },
      };
    });

    setMockWorkspaceFile("file:///test.cfg", "backend api");
    const doc = createDocument("backend api", "file:///test.cfg") as MockDoc;
    mockTextDocuments.push(doc);

    activate(mockExtensionContext() as never);
    await waitUntilIndexed("file:///test.cfg");
    const rebuild = vi.spyOn(symbolIndex, "scheduleWorkspaceSymbolIndexRebuild");
    const metadataEvent = { document: doc, contentChanges: [] };
    changeListeners.at(-1)?.(metadataEvent);
    await pumpRebuildTimers();
    expect(rebuild).not.toHaveBeenCalled();

    updateDocument(doc as never, "backend renamed");
    changeListeners.at(-1)?.({ document: doc });
    await Promise.resolve();

    await vi.waitFor(() => {
      expect(symbolIndex.isWorkspaceRebuildPending()).toBe(true);
    });
  });

  it("does not schedule workspace rebuild when a non-haproxy document changes", async () => {
    const changeListeners: Array<(event: { document: MockDoc }) => void> = [];
    vi.spyOn(workspace, "onDidChangeTextDocument").mockImplementation((listener) => {
      changeListeners.push(listener);
      return {
        dispose: () => {},
        trigger(doc: MockDoc) {
          listener({ document: doc });
        },
      };
    });

    const doc = createDocument("hello", "file:///notes.txt") as MockDoc;
    Object.defineProperty(doc, "languageId", { value: "plaintext" });
    mockTextDocuments.push(doc);

    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();

    changeListeners.at(-1)?.({ document: doc });
    await Promise.resolve();

    expect(symbolIndex.isWorkspaceRebuildPending()).toBe(false);
  });

  it("restores a capped folder when a saved buffer fits the line limit again", async () => {
    const saves: Array<(doc: MockDoc) => void> = [];
    vi.spyOn(workspace, "onDidSaveTextDocument").mockImplementation((listener) => {
      saves.push(listener);
      return { dispose: () => {} };
    });
    setMockConfig("haproxy", "workspaceSymbols.enabled", true);
    setMockConfig("haproxy", "workspaceSymbols.maxTotalLines", 100);
    const uri = "file:///repo/backend.cfg";
    setMockWorkspaceFolders([workspaceFolder("file:///repo")]);
    setMockWorkspaceFile(uri, "backend api");
    const document = createDocument("backend api" + "\n# filler".repeat(100), uri);
    mockTextDocuments.push(document as never);
    activate(mockExtensionContext() as never);
    await vi.waitFor(async () => {
      await pumpRebuildTimers();
      expect(symbolIndex.isDocumentWorkspaceIndexCapped(document)).toBe(true);
    });

    updateDocument(document, "backend api");
    saves.at(-1)?.(document as never);
    await waitUntilIndexed(uri);
    expect(symbolIndex.isDocumentWorkspaceIndexCapped(document)).toBe(false);
  });

  it("schedules diagnostics and an incremental workspace update when a haproxy document is saved", async () => {
    const saveListeners: Array<(doc: MockDoc) => void> = [];
    vi.spyOn(workspace, "onDidSaveTextDocument").mockImplementation((listener) => {
      saveListeners.push(listener);
      return { dispose: () => {} };
    });

    setMockConfig("haproxy", "workspaceSymbols.debounceMs", 100);
    const doc = createDocument("backend api", "file:///saved.cfg") as MockDoc;
    mockTextDocuments.push(doc);

    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();

    saveListeners.at(-1)?.(doc);
    await Promise.resolve();

    await vi.waitFor(() => {
      expect(symbolIndex.isWorkspaceRebuildPending()).toBe(true);
    });

    symbolIndex.clearWorkspaceSymbolIndex();
    const plain = createDocument("hello", "file:///saved.txt") as MockDoc;
    Object.defineProperty(plain, "languageId", { value: "plaintext" });
    saveListeners.at(-1)?.(plain);
    await Promise.resolve();

    expect(symbolIndex.isWorkspaceRebuildPending()).toBe(false);
  });

  it("runs diagnostics immediately when reopening a warm cached document", async () => {
    const openListeners: Array<(doc: MockDoc) => void> = [];
    vi.spyOn(workspace, "onDidOpenTextDocument").mockImplementation((listener) => {
      openListeners.push(listener);
      return { dispose: () => {} };
    });

    setMockWorkspaceFile("file:///test.cfg", "backend api");
    const first = createDocument("backend api", "file:///test.cfg") as MockDoc;
    mockTextDocuments.push(first);

    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();

    const collection = getLastDiagnosticCollection();
    await vi.waitFor(async () => {
      await pumpRebuildTimers();
      expect(collection?.set).toHaveBeenCalled();
    });
    collection?.set.mockClear();

    const reopened = createDocument("backend api", "file:///test.cfg") as MockDoc;
    openListeners.at(-1)?.(reopened);
    await Promise.resolve();

    await vi.waitFor(() => {
      expect(collection?.set).toHaveBeenCalled();
    });
  });

  it("runs diagnostics immediately only for the changed haproxy document on incremental index updates", async () => {
    setMockConfig("haproxy", "workspaceSymbols.debounceMs", 100);
    setMockConfig("haproxy", "diagnostics.debounceMs", 5000);
    setMockWorkspaceFolders([workspaceFolder("file:///repo"), workspaceFolder("file:///other")]);
    setMockWorkspaceFile("file:///repo/a.cfg", "backend a");
    setMockWorkspaceFile("file:///other/b.cfg", "backend b");

    const docA = createDocument("backend a", "file:///repo/a.cfg");
    const docB = createDocument("backend b", "file:///other/b.cfg");
    const plain = createDocument("hello", "file:///repo/readme.txt");
    Object.defineProperty(plain, "languageId", { value: "plaintext" });
    mockTextDocuments.push(docA as never, docB as never, plain as never);

    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();
    await vi.waitFor(() => {
      expect(getLoadedBundle()).toBeDefined();
    });

    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings(),
      4000,
      { scope: "full" },
    );
    await vi.runAllTimersAsync();
    await Promise.resolve();

    const collection = getLastDiagnosticCollection();
    collection?.set.mockClear();

    updateDocument(docA, "backend renamed");
    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings(),
      4000,
      { scope: "incremental", document: docA },
    );
    await vi.advanceTimersByTimeAsync(100);
    await Promise.resolve();

    const setUris = diagnosticSetUris(collection);
    expect(setUris).toContain("file:///repo/a.cfg");
    expect(setUris).not.toContain("file:///other/b.cfg");
    expect(setUris).not.toContain("file:///repo/readme.txt");
  });

  it("refreshes sibling haproxy documents immediately on incremental index updates", async () => {
    setMockConfig("haproxy", "workspaceSymbols.debounceMs", 100);
    setMockConfig("haproxy", "diagnostics.debounceMs", 5000);
    setMockWorkspaceFolders([workspaceFolder("file:///repo")]);
    setMockWorkspaceFile("file:///repo/a.cfg", "backend a");
    setMockWorkspaceFile("file:///repo/c.cfg", "backend c");

    const docA = createDocument("backend a", "file:///repo/a.cfg");
    const docC = createDocument("backend c", "file:///repo/c.cfg");
    mockTextDocuments.push(docA as never, docC as never);

    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();
    await vi.waitFor(() => {
      expect(getLoadedBundle()).toBeDefined();
    });

    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings(),
      4000,
      { scope: "full" },
    );
    await vi.runAllTimersAsync();
    await Promise.resolve();

    const collection = getLastDiagnosticCollection();
    collection?.set.mockClear();

    updateDocument(docA, "backend renamed");
    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings(),
      4000,
      { scope: "incremental", document: docA },
    );
    await vi.advanceTimersByTimeAsync(100);
    await Promise.resolve();

    const immediateUris = diagnosticSetUris(collection);
    expect(immediateUris).toContain("file:///repo/a.cfg");
    expect(immediateUris).toContain("file:///repo/c.cfg");
  });

  it("does not refresh sibling documents when an incremental edit does not change symbols", async () => {
    setMockConfig("haproxy", "workspaceSymbols.debounceMs", 100);
    setMockConfig("haproxy", "diagnostics.debounceMs", 5000);
    setMockWorkspaceFolders([workspaceFolder("file:///repo")]);
    setMockWorkspaceFile("file:///repo/global.cfg", "global\n    maxconn 4096");
    setMockWorkspaceFile("file:///repo/c.cfg", "backend c");

    const globalDoc = createDocument("global\n    maxconn 4096", "file:///repo/global.cfg");
    const docC = createDocument("backend c", "file:///repo/c.cfg");
    mockTextDocuments.push(globalDoc as never, docC as never);

    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();
    await vi.waitFor(() => {
      expect(getLoadedBundle()).toBeDefined();
    });

    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings(),
      4000,
      { scope: "full" },
    );
    await vi.runAllTimersAsync();
    await Promise.resolve();

    const collection = getLastDiagnosticCollection();
    collection?.set.mockClear();

    updateDocument(globalDoc, "global\n    maxconn 8192");
    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings(),
      4000,
      { scope: "incremental", document: globalDoc },
    );
    await vi.advanceTimersByTimeAsync(100);
    await Promise.resolve();

    const immediateUris = diagnosticSetUris(collection);
    expect(immediateUris).not.toContain("file:///repo/c.cfg");
  });

  it("refreshes nested haproxy.d frontends immediately when defaults.cfg is indexed", async () => {
    setMockConfig("haproxy", "workspaceSymbols.debounceMs", 100);
    setMockConfig("haproxy", "diagnostics.debounceMs", 5000);
    setMockConfig("haproxy", "workspaceSymbols.include", [
      "**/haproxy.d/**/*.cfg",
      "**/haproxy.d/*.cfg",
    ]);
    setMockWorkspaceFolders([workspaceFolder("file:///test_dir")]);

    const defaultsContent = ["defaults http", "    mode http"].join("\n");
    const frontendContent = ["frontend fe_1 from api", "    bind :80"].join("\n");
    const backendContent = ["backend be_1", "    server s1 127.0.0.1:80"].join("\n");
    setMockWorkspaceFile("file:///test_dir/haproxy.d/defaults.cfg", defaultsContent);
    setMockWorkspaceFile("file:///test_dir/haproxy.d/frontends/fe_1.cfg", frontendContent);
    setMockWorkspaceFile("file:///test_dir/haproxy.d/backends/be_1.cfg", backendContent);

    const defaultsDoc = createDocument(defaultsContent, "file:///test_dir/haproxy.d/defaults.cfg");
    const frontendDoc = createDocument(
      frontendContent,
      "file:///test_dir/haproxy.d/frontends/fe_1.cfg",
    );
    const backendDoc = createDocument(
      backendContent,
      "file:///test_dir/haproxy.d/backends/be_1.cfg",
    );
    mockTextDocuments.push(defaultsDoc as never, frontendDoc as never, backendDoc as never);

    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();
    await vi.waitFor(() => {
      expect(getLoadedBundle()).toBeDefined();
    });

    const splitSettings = defaultWorkspaceSymbolSettings({
      include: ["**/haproxy.d/**/*.cfg", "**/haproxy.d/*.cfg"],
    });
    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(schema, splitSettings, 4000, { scope: "full" });
    await vi.runAllTimersAsync();
    await Promise.resolve();

    const collection = getLastDiagnosticCollection();
    collection?.set.mockClear();

    const updatedDefaults = [
      "defaults http",
      "    mode http",
      "defaults api",
      "    mode http",
    ].join("\n");
    updateDocument(defaultsDoc, updatedDefaults);
    setMockWorkspaceFile("file:///test_dir/haproxy.d/defaults.cfg", updatedDefaults);
    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(schema, splitSettings, 4000, {
      scope: "incremental",
      document: defaultsDoc,
    });
    await vi.advanceTimersByTimeAsync(100);
    await Promise.resolve();

    const immediateUris = diagnosticSetUris(collection);
    expect(immediateUris).toContain("file:///test_dir/haproxy.d/defaults.cfg");
    expect(immediateUris).toContain("file:///test_dir/haproxy.d/frontends/fe_1.cfg");
    expect(immediateUris).toContain("file:///test_dir/haproxy.d/backends/be_1.cfg");
  });

  it("skips non-haproxy documents when refreshing diagnostics after full workspace rebuilds", async () => {
    setMockConfig("haproxy", "workspaceSymbols.debounceMs", 100);
    setMockWorkspaceFile("file:///repo/api.cfg", "backend api");

    const doc = createDocument("backend api", "file:///repo/api.cfg");
    const plain = createDocument("hello", "file:///repo/readme.txt");
    Object.defineProperty(plain, "languageId", { value: "plaintext" });
    mockTextDocuments.push(doc as never, plain as never);

    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();

    const collection = getLastDiagnosticCollection();
    collection?.set.mockClear();

    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings(),
      4000,
      { scope: "full" },
    );
    await vi.advanceTimersByTimeAsync(100);
    await Promise.resolve();

    await vi.waitFor(() => {
      const setUris = diagnosticSetUris(collection);
      expect(setUris).toContain("file:///repo/api.cfg");
      expect(setUris).not.toContain("file:///repo/readme.txt");
    });
  });

  it("runs diagnostics immediately after incremental workspace index updates", async () => {
    setMockWorkspaceFile("file:///api.cfg", "backend api");
    const doc = createDocument("backend api", "file:///api.cfg");
    mockTextDocuments.push(doc as never);

    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();
    await vi.waitFor(() => {
      expect(getLoadedBundle()).toBeDefined();
    });

    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings(),
      4000,
      { scope: "full" },
    );
    await vi.runAllTimersAsync();
    await Promise.resolve();

    const collection = getLastDiagnosticCollection();
    collection?.set.mockClear();

    updateDocument(doc, "backend renamed");
    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings(),
      4000,
      { scope: "incremental", document: doc },
    );
    await vi.runAllTimersAsync();
    await Promise.resolve();

    await vi.waitFor(() => {
      expect(collection?.set).toHaveBeenCalled();
    });
  });

  it("refreshes all documents after full workspace rebuilds", async () => {
    setMockWorkspaceFile("file:///api.cfg", "backend api");
    const doc = createDocument("backend api", "file:///api.cfg");
    mockTextDocuments.push(doc as never);

    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();

    const collection = getLastDiagnosticCollection();
    collection?.set.mockClear();

    setMockWorkspaceFile("file:///other.cfg", "backend other");
    symbolIndex.scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings(),
      4000,
      { scope: "full" },
    );
    await vi.runAllTimersAsync();
    await Promise.resolve();

    await vi.waitFor(() => {
      expect(collection?.set).toHaveBeenCalled();
    });
  });

  it("reconfigures watchers and schedules full rebuild when workspace folders change", async () => {
    setMockConfig("haproxy", "workspaceSymbols.debounceMs", 100);
    const repo = workspaceFolder("file:///repo");
    const confd = workspaceFolder("file:///repo/confd");
    setMockWorkspaceFolders([repo]);
    setMockWorkspaceFile("file:///repo/haproxy.cfg", "backend api");
    setMockWorkspaceFile("file:///repo/confd/backends.cfg", "backend other");
    mockTextDocuments.push(createDocument("backend api", "file:///repo/haproxy.cfg") as MockDoc);

    const watchers: Array<{ dispose: ReturnType<typeof vi.fn> }> = [];
    const watcherSpy = vi.spyOn(workspace, "createFileSystemWatcher").mockImplementation(() => {
      const watcher = {
        onDidCreate: () => ({ dispose: () => {} }),
        onDidChange: () => ({ dispose: () => {} }),
        onDidDelete: () => ({ dispose: () => {} }),
        dispose: vi.fn(),
      };
      watchers.push(watcher);
      return watcher as never;
    });
    const findFilesSpy = vi.spyOn(workspace, "findFiles");

    activate(mockExtensionContext() as never);
    await waitUntilIndexed("file:///repo/haproxy.cfg");

    const initialWatcherCount = watcherSpy.mock.calls.length;
    expect(initialWatcherCount).toBeGreaterThan(0);
    watcherSpy.mockClear();
    findFilesSpy.mockClear();

    setMockWorkspaceFolders([repo, confd]);
    triggerMockWorkspaceFoldersChange([confd], []);
    await waitUntilIndexed("file:///repo/confd/backends.cfg");

    expect(watcherSpy.mock.calls.length).toBe(1);
    expect(findFilesSpy).toHaveBeenCalled();

    const watchersAfterAdd = watchers.length;
    watcherSpy.mockClear();
    findFilesSpy.mockClear();

    setMockWorkspaceFolders([repo]);
    triggerMockWorkspaceFoldersChange([], [confd]);
    await vi.waitFor(
      async () => {
        await pumpRebuildTimers();
        expect(findFilesSpy).toHaveBeenCalled();
      },
      { timeout: 2000 },
    );

    expect(watcherSpy).not.toHaveBeenCalled();
    expect(watchers[0]?.dispose).not.toHaveBeenCalled();
    expect(watchers[watchersAfterAdd - 1]?.dispose).toHaveBeenCalled();
    expect(findFilesSpy).toHaveBeenCalled();
  });

  it("ignores folder reorder and unchanged configuration events", async () => {
    const repo = workspaceFolder("file:///repo");
    const other = workspaceFolder("file:///other");
    setMockWorkspaceFolders([repo, other]);
    setMockWorkspaceFile("file:///repo/a.cfg", "backend a");
    mockTextDocuments.push(createDocument("backend a", "file:///repo/a.cfg") as never);
    activate(mockExtensionContext() as never);
    await waitUntilIndexed("file:///repo/a.cfg");
    const findFiles = vi.spyOn(workspace, "findFiles");
    const watchers = vi.spyOn(workspace, "createFileSystemWatcher");

    setMockWorkspaceFolders([other, repo]);
    triggerMockWorkspaceFoldersChange([repo, other], [repo, other]);
    triggerMockConfigurationChange("haproxy");
    setMockConfig("haproxy", "diagnostics.unusedSymbols", false);
    triggerMockConfigurationChange("haproxy.diagnostics.unusedSymbols");
    await pumpRebuildTimers();

    expect(findFiles).not.toHaveBeenCalled();
    expect(watchers).not.toHaveBeenCalled();
  });

  it("adds and removes independent roots without rescanning existing roots", async () => {
    const repo = workspaceFolder("file:///repo");
    const other = workspaceFolder("file:///other");
    setMockWorkspaceFolders([repo]);
    setMockWorkspaceFile("file:///repo/a.cfg", "backend a");
    setMockWorkspaceFile("file:///other/b.cfg", "backend b");
    mockTextDocuments.push(createDocument("backend a", "file:///repo/a.cfg") as never);
    activate(mockExtensionContext() as never);
    await waitUntilIndexed("file:///repo/a.cfg");
    const findFiles = vi.spyOn(workspace, "findFiles");

    setMockWorkspaceFolders([repo, other]);
    triggerMockWorkspaceFoldersChange([other], []);
    await waitUntilIndexed("file:///other/b.cfg");
    expect(findFiles).toHaveBeenCalledTimes(1);
    expect(findFiles.mock.calls[0]?.[0]).toEqual(expect.objectContaining({ baseUri: other.uri }));
    findFiles.mockClear();

    setMockWorkspaceFolders([repo]);
    triggerMockWorkspaceFoldersChange([], [other]);
    await pumpRebuildTimers();
    expect(findFiles).not.toHaveBeenCalled();
    expect(hasIndexedUri("file:///other/b.cfg")).toBe(false);
    expect(hasIndexedUri("file:///repo/a.cfg")).toBe(true);
  });

  it("refreshes diagnostics for the affected workspace folder after a folder-scoped version change", async () => {
    setMockWorkspaceFolders([
      workspaceFolder("file:///folder-a"),
      workspaceFolder("file:///folder-b"),
    ]);
    setMockConfigForUri({ toString: () => "file:///folder-a" }, "haproxy", "version", "2.6");
    setMockConfigForUri({ toString: () => "file:///folder-b" }, "haproxy", "version", "3.4");
    setMockConfig("haproxy", "diagnostics.debounceMs", 50);
    setMockConfig("haproxy", "workspaceSymbols.enabled", false);

    const docA = createDocument("global", "file:///folder-a/app.cfg") as MockDoc;
    mockTextDocuments.push(docA);

    activate(mockExtensionContext() as never);
    await vi.runAllTimersAsync();
    await vi.advanceTimersByTimeAsync(100);

    const collection = getLastDiagnosticCollection();
    collection?.set.mockClear();

    setMockConfigForUri({ toString: () => "file:///folder-a" }, "haproxy", "version", "3.0");
    vi.spyOn(grammar, "syncAllOpenDocumentGrammarLanguages").mockResolvedValue();
    triggerMockFolderConfigurationChange("haproxy.version", {
      folderUris: ["file:///folder-a"],
    });
    await vi.runAllTimersAsync();
    await vi.advanceTimersByTimeAsync(50);

    await vi.waitFor(() => {
      expect(diagnosticSetUris(collection)).toContain("file:///folder-a/app.cfg");
    });
  });
});
