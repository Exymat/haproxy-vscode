import { setVersionPack, clearVersionPacks } from "../../../src/extension/versionRegistry";
import { registerVersionStatusBar } from "../../../src/extension/statusBar";
import { getConfiguredEdition, getConfiguredVersion } from "../../../src/extension/version";
import {
  Uri,
  getRegisteredCommand,
  resetMockVscode,
  setMockActiveTextEditor,
  setMockConfig,
  setMockQuickPickResult,
  StatusBarItem,
  triggerMockActiveEditorChange,
  triggerMockConfigurationChange,
  window,
} from "../../helpers/vscode";
import { mockExtensionContext } from "../../helpers/extensionContext";

function haproxyDocument(content: string) {
  const lines = content.split(/\r?\n/);
  return {
    uri: { toString: () => "file:///test.cfg" },
    languageId: "haproxy",
    version: 1,
    lineCount: lines.length,
    lineAt(lineNo: number) {
      return { text: lines[lineNo] ?? "" };
    },
    getText() {
      return content;
    },
  };
}

describe("statusBar", () => {
  beforeEach(() => {
    resetMockVscode();
    setMockConfig("haproxy", "version", "3.2");
  });

  it("registers version status bar item", () => {
    const items: StatusBarItem[] = [];
    vi.spyOn(window, "createStatusBarItem").mockImplementation(() => {
      const item = new StatusBarItem();
      items.push(item);
      return item;
    });

    registerVersionStatusBar(mockExtensionContext() as never);

    expect(items).toHaveLength(1);
    expect(items[0]?.text).toBe("$(versions) HAProxy 3.2");
    expect(items[0]?.command).toBe("haproxy.selectVersion");
    expect(getRegisteredCommand("haproxy.selectVersion")).toBeDefined();
  });

  it("shows status bar for haproxy editors and hides otherwise", () => {
    const items: StatusBarItem[] = [];
    vi.spyOn(window, "createStatusBarItem").mockImplementation(() => {
      const item = new StatusBarItem();
      items.push(item);
      return item;
    });

    registerVersionStatusBar(mockExtensionContext() as never);
    const item = items[0];

    setMockActiveTextEditor({ document: haproxyDocument("global") as never });
    triggerMockActiveEditorChange();
    expect(item.show).toHaveBeenCalled();

    item.show.mockClear();
    item.hide.mockClear();
    setMockActiveTextEditor({
      document: { ...haproxyDocument("global"), languageId: "plaintext" } as never,
    });
    triggerMockActiveEditorChange();
    expect(item.hide).toHaveBeenCalled();
  });

  it("refreshes label when edition configuration changes", async () => {
    const items: StatusBarItem[] = [];
    vi.spyOn(window, "createStatusBarItem").mockImplementation(() => {
      const item = new StatusBarItem();
      items.push(item);
      return item;
    });

    registerVersionStatusBar(mockExtensionContext() as never);
    setMockConfig("haproxy", "edition", "hapee");
    triggerMockConfigurationChange("haproxy.edition");

    await vi.waitFor(() => expect(items[0]?.text).toBe("$(versions) HAProxy 3.2 HAPEE"));
  });

  it("refreshes label when version configuration changes", async () => {
    const items: StatusBarItem[] = [];
    vi.spyOn(window, "createStatusBarItem").mockImplementation(() => {
      const item = new StatusBarItem();
      items.push(item);
      return item;
    });

    registerVersionStatusBar(mockExtensionContext() as never);
    setMockConfig("haproxy", "version", "3.4");
    triggerMockConfigurationChange("haproxy.version");

    await vi.waitFor(() => expect(items[0]?.text).toBe("$(versions) HAProxy 3.4"));
  });

  it("keeps the workspace defaults when a file association pins the editor", async () => {
    const doc = { ...haproxyDocument("global"), uri: Uri.parse("file:///legacy/test.cfg") };
    setMockActiveTextEditor({ document: doc as never });
    setMockConfig("files", "associations", { "**/legacy/*.cfg": "haproxy-2.6" });
    const message = vi.spyOn(window, "showInformationMessage");
    registerVersionStatusBar(mockExtensionContext() as never);
    setMockQuickPickResult({ label: "2.8", version: "2.8", edition: "community" });
    await getRegisteredCommand("haproxy.selectVersion")?.();
    expect(message).toHaveBeenCalledWith(expect.stringContaining("files.associations"));
    expect(getConfiguredVersion()).toBe("3.2");
    message.mockRestore();
  });

  it("explains an unavailable Enterprise fallback", () => {
    setVersionPack({ id: "test", rootPath: ".", artifacts: ["3.5"], sections: [] });
    setMockConfig("haproxy", "version", "3.5");
    setMockConfig("haproxy", "edition", "hapee");
    const items: StatusBarItem[] = [];
    vi.spyOn(window, "createStatusBarItem").mockImplementation(() => {
      const item = new StatusBarItem();
      items.push(item);
      return item;
    });
    registerVersionStatusBar(mockExtensionContext() as never);
    try {
      expect(items[0].text).toContain("3.5 Community");
      expect(items[0].tooltip).toContain("Enterprise is unavailable");
    } finally {
      clearVersionPacks();
    }
  });

  it("command sets version from quick pick", async () => {
    registerVersionStatusBar(mockExtensionContext() as never);
    setMockQuickPickResult({ label: "2.8", version: "2.8", edition: "community" });

    const handler = getRegisteredCommand("haproxy.selectVersion");
    await handler?.();

    expect(getConfiguredVersion()).toBe("2.8");
  });

  it("command sets HAPEE edition from quick pick", async () => {
    registerVersionStatusBar(mockExtensionContext() as never);
    setMockQuickPickResult({ label: "3.2 HAPEE", version: "3.2", edition: "hapee" });

    const handler = getRegisteredCommand("haproxy.selectVersion");
    await handler?.();

    expect(getConfiguredVersion()).toBe("3.2");
    expect(getConfiguredEdition()).toBe("hapee");
  });

  it("command ignores pick when version unchanged", async () => {
    registerVersionStatusBar(mockExtensionContext() as never);
    setMockQuickPickResult({ label: "3.2", version: "3.2", edition: "community" });

    const handler = getRegisteredCommand("haproxy.selectVersion");
    await handler?.();

    expect(getConfiguredVersion()).toBe("3.2");
  });

  it("command ignores cancel when no version is picked", async () => {
    registerVersionStatusBar(mockExtensionContext() as never);
    setMockQuickPickResult(undefined);

    const handler = getRegisteredCommand("haproxy.selectVersion");
    await handler?.();

    expect(getConfiguredVersion()).toBe("3.2");
  });
});
