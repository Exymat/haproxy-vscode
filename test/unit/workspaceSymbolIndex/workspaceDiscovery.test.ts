import {
  getDiscoveredUris,
  getDiscoveryResult,
  GLOBAL_WORKSPACE_FOLDER_KEY,
  isUriIncludedInWorkspaceSymbols,
} from "../../../src/symbolIndex/workspaceDiscovery";
import { getWorkspaceSymbolIndex, hasCappedWorkspaceFolders } from "../../../src/symbolIndex";
import {
  setMockWorkspaceFile,
  setMockWorkspaceFolders,
  Uri,
  workspace,
} from "../../helpers/vscode";

import {
  buildWorkspace,
  defaultWorkspaceSymbolSettings,
  workspaceFolder,
  setupWorkspaceSymbolIndexTests,
} from "./helpers";

describe("workspace symbol discovery bounds", () => {
  setupWorkspaceSymbolIndexTests();

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("passes maxFiles plus one to findFiles when maxFiles is finite", async () => {
    setMockWorkspaceFile("file:///a.cfg", "backend a");
    setMockWorkspaceFile("file:///b.cfg", "backend b");
    setMockWorkspaceFile("file:///c.cfg", "backend c");
    const findFilesSpy = vi.spyOn(workspace, "findFiles");

    const result = await getDiscoveryResult(
      defaultWorkspaceSymbolSettings({ maxFiles: 2 }),
      undefined,
      GLOBAL_WORKSPACE_FOLDER_KEY,
      true,
    );

    expect(findFilesSpy).toHaveBeenCalledWith("**/*.cfg", undefined, 3);
    expect(result.uris).toHaveLength(3);
    expect(result.capped).toBe(true);
  });

  it("leaves findFiles unbounded when maxFiles is zero or infinite", async () => {
    setMockWorkspaceFile("file:///a.cfg", "backend a");
    const findFilesSpy = vi.spyOn(workspace, "findFiles");

    await getDiscoveryResult(
      defaultWorkspaceSymbolSettings({ maxFiles: 0 }),
      undefined,
      GLOBAL_WORKSPACE_FOLDER_KEY,
      true,
    );
    await getDiscoveryResult(
      defaultWorkspaceSymbolSettings({ maxFiles: Number.POSITIVE_INFINITY }),
      undefined,
      GLOBAL_WORKSPACE_FOLDER_KEY,
      true,
    );

    expect(findFilesSpy).toHaveBeenNthCalledWith(1, "**/*.cfg", undefined);
    expect(findFilesSpy).toHaveBeenNthCalledWith(2, "**/*.cfg", undefined);
  });

  it("caps over-limit discovery after reading only the bounded discovery window", async () => {
    setMockWorkspaceFile("file:///a.cfg", "backend a");
    setMockWorkspaceFile("file:///b.cfg", "backend b");
    setMockWorkspaceFile("file:///c.cfg", "backend c");
    const readFileSpy = vi.spyOn(workspace.fs, "readFile");

    await buildWorkspace(1);

    expect(getWorkspaceSymbolIndex()).toBeNull();
    expect(hasCappedWorkspaceFolders()).toBe(true);
    expect(readFileSpy).toHaveBeenCalledTimes(2);
  });

  it("filters folder-scoped discovery results that belong to another workspace folder", async () => {
    const folderA = workspaceFolder("file:///folder-a");
    const folderB = workspaceFolder("file:///folder-b");
    setMockWorkspaceFolders([folderA, folderB]);

    vi.spyOn(workspace, "findFiles").mockResolvedValue([
      Uri.file("file:///folder-a/a.cfg"),
      Uri.file("file:///folder-b/b.cfg"),
    ]);

    const result = await getDiscoveryResult(
      defaultWorkspaceSymbolSettings(),
      folderA as never,
      "file:///folder-a",
      true,
    );

    expect(result.uris.map((uri) => uri.toString())).toEqual(["file:///folder-a/a.cfg"]);
    expect(result.capped).toBe(false);
  });

  it("finds parent configs when nested-folder results fill the first discovery page", async () => {
    const root = workspaceFolder("file:///repo");
    const nested = workspaceFolder("file:///repo/nested");
    setMockWorkspaceFolders([root, nested]);
    const candidates = [
      Uri.file("file:///repo/nested/a.cfg"),
      Uri.file("file:///repo/nested/b.cfg"),
      Uri.file("file:///repo/parent.cfg"),
    ];
    vi.spyOn(workspace, "findFiles").mockImplementation((_include, _exclude, max) =>
      Promise.resolve(candidates.slice(0, max)),
    );
    const result = await getDiscoveryResult(
      defaultWorkspaceSymbolSettings({ maxFiles: 1 }),
      root as never,
      "file:///repo",
      true,
    );
    expect(result.uris).toEqual([candidates[2]]);
    expect(result.capped).toBe(false);
  });

  it("keeps the newest discovery when an older search finishes last", async () => {
    const oldUri = Uri.file("file:///old.cfg");
    const newUri = Uri.file("file:///new.cfg");
    let finishOld!: (uris: (typeof oldUri)[]) => void;
    vi.spyOn(workspace, "findFiles")
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOld = resolve;
          }),
      )
      .mockResolvedValueOnce([newUri]);
    const settings = defaultWorkspaceSymbolSettings();
    const older = getDiscoveryResult(settings, undefined, GLOBAL_WORKSPACE_FOLDER_KEY, true);
    await getDiscoveryResult(settings, undefined, GLOBAL_WORKSPACE_FOLDER_KEY, true);
    finishOld([oldUri]);
    await older;
    const cached = await getDiscoveryResult(
      settings,
      undefined,
      GLOBAL_WORKSPACE_FOLDER_KEY,
      false,
    );
    expect(cached.uris).toEqual([newUri]);
  });

  it("scopes discovery to configured roots", async () => {
    const folder = workspaceFolder("file:///repo");
    setMockWorkspaceFolders([folder]);
    const findFilesSpy = vi
      .spyOn(workspace, "findFiles")
      .mockResolvedValue([
        Uri.file("file:///repo/haproxy.d/frontends/web.cfg"),
        Uri.file("file:///repo/other/web.cfg"),
      ]);

    const result = await getDiscoveryResult(
      defaultWorkspaceSymbolSettings({ roots: ["haproxy.d"] }),
      folder as never,
      "file:///repo",
      true,
    );

    expect(findFilesSpy).toHaveBeenCalledWith(
      expect.objectContaining({ pattern: "haproxy.d/**/*.cfg" }),
      undefined,
    );
    expect(result.uris.map((uri) => uri.toString())).toEqual([
      "file:///repo/haproxy.d/frontends/web.cfg",
    ]);
  });

  it("ignores blank roots and keeps Windows-style root matching case-insensitive", async () => {
    const folder = workspaceFolder("file:///C:/repo");
    setMockWorkspaceFolders([folder]);
    const findFilesSpy = vi
      .spyOn(workspace, "findFiles")
      .mockResolvedValue([
        Uri.file("file:///C:/repo/Haproxy.D/web.cfg"),
        Uri.file("file:///C:/repo/other/web.cfg"),
        Uri.file("file:///D:/outside/web.cfg"),
      ]);

    const blankRoots = await getDiscoveryResult(
      defaultWorkspaceSymbolSettings({ roots: ["", "/"] }),
      folder as never,
      "file:///C:/repo",
      true,
    );
    expect(findFilesSpy).toHaveBeenCalledWith(
      expect.objectContaining({ pattern: "**/*.cfg" }),
      undefined,
    );
    expect(blankRoots.uris.length).toBeGreaterThan(0);

    findFilesSpy.mockClear();
    findFilesSpy.mockResolvedValue([
      Uri.file("file:///C:/repo/Haproxy.D/web.cfg"),
      Uri.file("file:///C:/repo/other/web.cfg"),
      Uri.file("file:///D:/outside/web.cfg"),
    ]);
    const result = await getDiscoveryResult(
      defaultWorkspaceSymbolSettings({ roots: ["Haproxy.D"] }),
      folder as never,
      "file:///C:/repo",
      true,
    );

    expect(result.uris.map((uri) => uri.toString())).toEqual(["file:///C:/repo/Haproxy.D/web.cfg"]);

    findFilesSpy.mockClear();
    findFilesSpy.mockResolvedValue([
      { fsPath: "", toString: () => "file:///no-fs-path.cfg" } as never,
      Uri.file("file:///C:/repo/Haproxy.D/web.cfg"),
    ]);
    const noFsPath = await getDiscoveryResult(
      defaultWorkspaceSymbolSettings({ roots: ["Haproxy.D"] }),
      undefined,
      GLOBAL_WORKSPACE_FOLDER_KEY,
      true,
    );
    expect(noFsPath.uris.map((uri) => uri.toString())).not.toContain("file:///no-fs-path.cfg");
  });

  it("returns only URIs from getDiscoveredUris", async () => {
    setMockWorkspaceFile("file:///a.cfg", "backend a");

    const uris = await getDiscoveredUris(
      defaultWorkspaceSymbolSettings(),
      undefined,
      GLOBAL_WORKSPACE_FOLDER_KEY,
      true,
    );

    expect(uris.map((uri) => uri.toString())).toEqual(["file:///a.cfg"]);
  });

  it("evicts the oldest compiled glob after the cache fills", () => {
    const folder = workspaceFolder("file:///repo");
    const uri = Uri.file("file:///repo/keep.cfg");
    for (let index = 0; index < 257; index += 1) {
      isUriIncludedInWorkspaceSymbols(
        uri as never,
        defaultWorkspaceSymbolSettings({ include: [`file-${index}.cfg`] }),
        folder as never,
      );
    }
    expect(
      isUriIncludedInWorkspaceSymbols(
        uri as never,
        defaultWorkspaceSymbolSettings({ include: ["keep.cfg"] }),
        folder as never,
      ),
    ).toBe(true);
  });

  it("handles nested and unmatched brace exclude patterns", async () => {
    const folder = workspaceFolder("file:///repo");
    const settings = defaultWorkspaceSymbolSettings({
      exclude: ["{tmp,{cache,run}}/**", "{literal", "{single}/**"],
    });

    setMockWorkspaceFile("file:///repo/cache/a.cfg", "backend cache");
    setMockWorkspaceFile("file:///repo/run/a.cfg", "backend run");
    setMockWorkspaceFile("file:///repo/{literal/a.cfg", "backend literal");
    setMockWorkspaceFile("file:///repo/{single}/a.cfg", "backend single");

    await expect(
      getDiscoveryResult(settings, folder as never, "file:///repo", true),
    ).resolves.toMatchObject({
      uris: [],
      capped: false,
    });
  });
});
