import { describe, expect, it, vi } from "vitest";

import {
  formatWorkspaceIndexStatus,
  registerWorkspaceIndexStatusCommand,
  workspaceIndexStatusForUri,
} from "../../../src/extension/workspaceIndexStatus";
import {
  clearWorkspaceSymbolIndex,
  scheduleWorkspaceSymbolIndexRebuild,
} from "../../../src/symbolIndex";
import { recordWorkspaceFolderFailure } from "../../../src/symbolIndex/workspaceState";
import { mockExtensionContext } from "../../helpers/extensionContext";
import {
  getRegisteredCommand,
  resetMockVscode,
  setMockWorkspaceFile,
  setMockWorkspaceFolders,
  Uri,
} from "../../helpers/vscode";
import { loadSchema } from "../../helpers/schema";
import { defaultWorkspaceSymbolSettings } from "../workspaceSymbolIndex/helpers";

const schema = loadSchema("3.4");

describe("workspace index status", () => {
  it("reports fallback when the graph is not active", () => {
    resetMockVscode();
    clearWorkspaceSymbolIndex();
    const status = workspaceIndexStatusForUri();
    expect(status.includedFiles).toBe(0);
    expect(status.fallbackReason).toMatch(/disabled|not ready|current file/);
    expect(formatWorkspaceIndexStatus(status)).toContain("Folder:");
    expect(formatWorkspaceIndexStatus(status)).toContain("separate VS Code workspace folders");
    expect(
      formatWorkspaceIndexStatus({
        ...status,
        fallbackReason: null,
        include: [],
        exclude: [],
        roots: ["haproxy.d"],
      }),
    ).toContain("Fallback: none");
  });

  it("reports pending, failed, capped, and complete graphs", async () => {
    vi.useFakeTimers();
    resetMockVscode();
    clearWorkspaceSymbolIndex();
    setMockWorkspaceFolders([{ uri: Uri.parse("file:///repo"), name: "repo" }]);
    setMockWorkspaceFile("file:///repo/a.cfg", "backend api");
    const uri = Uri.parse("file:///repo/a.cfg") as never;

    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    expect(workspaceIndexStatusForUri(uri).fallbackReason).toMatch(/building/);

    await vi.runAllTimersAsync();
    await Promise.resolve();
    expect(workspaceIndexStatusForUri(uri).fallbackReason).toBeNull();
    expect(workspaceIndexStatusForUri(uri).includedFiles).toBeGreaterThan(0);

    const { getActiveWorkspaceIndexes } = await import("../../../src/symbolIndex/workspaceState");
    getActiveWorkspaceIndexes().clear();
    expect(workspaceIndexStatusForUri(uri).fallbackReason).toMatch(/not ready/);
    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();
    recordWorkspaceFolderFailure("file:///repo", "schema-load-failed");
    expect(workspaceIndexStatusForUri(uri).fallbackReason).toMatch(/failed/);

    clearWorkspaceSymbolIndex();
    scheduleWorkspaceSymbolIndexRebuild(
      schema,
      defaultWorkspaceSymbolSettings({ maxFiles: 1 }),
      4000,
    );
    setMockWorkspaceFile("file:///repo/b.cfg", "backend other");
    await vi.runAllTimersAsync();
    await Promise.resolve();
    expect(workspaceIndexStatusForUri(uri).fallbackReason).toMatch(/limits|not ready|building/);

    clearWorkspaceSymbolIndex();
    setMockWorkspaceFile(
      "file:///repo/long.cfg",
      `frontend web\n${"    # pad\n".repeat(4000)}    use_backend api\n`,
    );
    scheduleWorkspaceSymbolIndexRebuild(schema, defaultWorkspaceSymbolSettings(), 4000);
    await vi.runAllTimersAsync();
    await Promise.resolve();
    expect(workspaceIndexStatusForUri(uri).fallbackReason).toMatch(/skipped eligible files/);

    const context = mockExtensionContext();
    registerWorkspaceIndexStatusCommand(context as never);
    const handler = getRegisteredCommand("haproxy.showWorkspaceIndexStatus");
    expect(handler).toBeDefined();
    await handler?.();
    clearWorkspaceSymbolIndex();
    vi.useRealTimers();
  });
});
