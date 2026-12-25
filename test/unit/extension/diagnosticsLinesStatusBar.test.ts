import {
  commands,
  getRegisteredCommand,
  resetMockVscode,
  setMockActiveTextEditor,
  StatusBarItem,
  triggerMockActiveEditorChange,
  triggerMockConfigurationChange,
  triggerMockOpenTextDocument,
  triggerMockTextDocumentChange,
  window,
  workspace,
} from "../../helpers/vscode";
import { mockExtensionContext } from "../../helpers/extensionContext";
import {
  isDocumentDiagnosticsLinesCapped,
  OPEN_DIAGNOSTICS_LINES_SETTINGS_COMMAND,
  registerDiagnosticsLinesStatusBar,
} from "../../../src/extension/diagnosticsLinesStatusBar";

function haproxyDocument(content: string, lineCount?: number) {
  const lines = content.split(/\r?\n/);
  return {
    uri: { toString: () => "file:///large.cfg" },
    languageId: "haproxy",
    version: 1,
    lineCount: lineCount ?? lines.length,
    lineAt(lineNo: number) {
      return { text: lines[lineNo] ?? "" };
    },
    getText() {
      return content;
    },
  };
}

describe("diagnosticsLinesStatusBar", () => {
  beforeEach(() => {
    resetMockVscode();
  });

  it("registers diagnostics line cap status bar item", () => {
    const items: StatusBarItem[] = [];
    vi.spyOn(window, "createStatusBarItem").mockImplementation(() => {
      const item = new StatusBarItem();
      items.push(item);
      return item;
    });

    registerDiagnosticsLinesStatusBar(
      mockExtensionContext() as never,
      () =>
        ({
          diagnosticsEnabled: true,
          maxDiagnosticsLines: 100,
        }) as never,
    );

    expect(items).toHaveLength(1);
    expect(items[0]?.text).toBe("$(warning) HAProxy diagnostics capped");
    expect(items[0]?.command).toBe(OPEN_DIAGNOSTICS_LINES_SETTINGS_COMMAND);
    expect(getRegisteredCommand(OPEN_DIAGNOSTICS_LINES_SETTINGS_COMMAND)).toBeDefined();
  });

  it("shows status bar when active document exceeds diagnostics line limit", () => {
    const items: StatusBarItem[] = [];
    vi.spyOn(window, "createStatusBarItem").mockImplementation(() => {
      const item = new StatusBarItem();
      items.push(item);
      return item;
    });

    const refresh = registerDiagnosticsLinesStatusBar(
      mockExtensionContext() as never,
      () =>
        ({
          diagnosticsEnabled: true,
          maxDiagnosticsLines: 100,
        }) as never,
    );
    const item = items[0];

    setMockActiveTextEditor({
      document: haproxyDocument("backend api", 150) as never,
    });
    refresh();
    expect(item.show).toHaveBeenCalled();
  });

  it("hides status bar for files within the diagnostics line limit", () => {
    const items: StatusBarItem[] = [];
    vi.spyOn(window, "createStatusBarItem").mockImplementation(() => {
      const item = new StatusBarItem();
      items.push(item);
      return item;
    });

    registerDiagnosticsLinesStatusBar(
      mockExtensionContext() as never,
      () =>
        ({
          diagnosticsEnabled: true,
          maxDiagnosticsLines: 100,
        }) as never,
    );
    const item = items[0];

    setMockActiveTextEditor({ document: haproxyDocument("backend api", 50) as never });
    triggerMockActiveEditorChange();
    expect(item.hide).toHaveBeenCalled();
  });

  it("detects capped documents by line count when diagnostics are enabled", () => {
    expect(
      isDocumentDiagnosticsLinesCapped(haproxyDocument("backend api", 150) as never, {
        diagnosticsEnabled: true,
        maxDiagnosticsLines: 100,
      }),
    ).toBe(true);
    expect(
      isDocumentDiagnosticsLinesCapped(haproxyDocument("backend api", 50) as never, {
        diagnosticsEnabled: true,
        maxDiagnosticsLines: 100,
      }),
    ).toBe(false);
    expect(
      isDocumentDiagnosticsLinesCapped(haproxyDocument("backend api", 150) as never, {
        diagnosticsEnabled: false,
        maxDiagnosticsLines: 100,
      }),
    ).toBe(false);
  });

  it("opens Settings through the workbench without serializing its editor result", async () => {
    registerDiagnosticsLinesStatusBar(
      mockExtensionContext() as never,
      () =>
        ({
          diagnosticsEnabled: true,
          maxDiagnosticsLines: 100,
        }) as never,
    );
    const handler = getRegisteredCommand(OPEN_DIAGNOSTICS_LINES_SETTINGS_COMMAND);
    await handler?.();

    expect(commands.executeCommand).toHaveBeenCalledWith("runCommands", {
      commands: [
        {
          command: "workbench.action.openSettings",
          args: ["@id:haproxy.diagnostics.maxLines"],
        },
      ],
    });
  });

  it("refreshes on open and text-document change events", () => {
    const items: StatusBarItem[] = [];
    vi.spyOn(window, "createStatusBarItem").mockImplementation(() => {
      const item = new StatusBarItem();
      items.push(item);
      return item;
    });

    let textChangeListener: ((event: { document: unknown }) => void) | undefined;
    vi.spyOn(workspace, "onDidChangeTextDocument").mockImplementation((listener) => {
      textChangeListener = listener as (event: { document: unknown }) => void;
      return { dispose: () => {} };
    });

    registerDiagnosticsLinesStatusBar(
      mockExtensionContext() as never,
      () =>
        ({
          diagnosticsEnabled: true,
          maxDiagnosticsLines: 100,
        }) as never,
    );
    const item = items[0];
    item.show.mockClear();
    item.hide.mockClear();

    setMockActiveTextEditor({
      document: haproxyDocument("backend api", 150) as never,
    });
    triggerMockOpenTextDocument(haproxyDocument("backend api", 150) as never);
    expect(item.show).toHaveBeenCalled();

    item.show.mockClear();
    expect(textChangeListener).toBeDefined();
    textChangeListener?.({ document: haproxyDocument("backend api", 150) });
    expect(item.show).toHaveBeenCalled();
    triggerMockTextDocumentChange(haproxyDocument("backend api", 150) as never);
  });

  it("refreshes when diagnostics max lines setting changes", () => {
    const items: StatusBarItem[] = [];
    vi.spyOn(window, "createStatusBarItem").mockImplementation(() => {
      const item = new StatusBarItem();
      items.push(item);
      return item;
    });

    registerDiagnosticsLinesStatusBar(
      mockExtensionContext() as never,
      () =>
        ({
          diagnosticsEnabled: true,
          maxDiagnosticsLines: 100,
        }) as never,
    );
    const item = items[0];

    setMockActiveTextEditor({
      document: haproxyDocument("backend api", 150) as never,
    });
    triggerMockConfigurationChange("haproxy.diagnostics.maxLines");
    expect(item.show).toHaveBeenCalled();
  });
});
