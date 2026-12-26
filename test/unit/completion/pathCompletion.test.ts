import { afterEach, describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";

import {
  clearPathCompletionCache,
  PATH_SEARCH_CACHE_LIMIT,
  pathSearchCacheSize,
  tryPathCompletion,
} from "../../../src/completion/handlers/pathCompletion";
import { provideCompletionItems } from "../../../src/completion";
import { cursorAtLineEnd, cursorAtToken } from "../../helpers/cursor";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";
import {
  resetMockVscode,
  setMockWorkspaceFile,
  setMockWorkspaceFolders,
  Uri,
} from "../../helpers/vscode";

const bundle = loadSchemaBundle("3.4");

describe("pathCompletion", () => {
  beforeEach(() => {
    resetMockVscode();
    clearPathCompletionCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("offers path completion for errorfile paths", async () => {
    setMockWorkspaceFile("file:///400.http", "HTTP/1.0 400");
    const doc = createDocument("defaults\n    errorfile 400 ");
    const items = await tryPathCompletion({
      document: doc,
      position: cursorAtLineEnd("defaults\n    errorfile 400 ", 1),
      data: bundle.languageData,
      schema: bundle.schema,
      ctx: {
        kind: "directive-argument",
        line: {
          line: 1,
          tokens: [],
          section: "defaults",
          isSectionHeader: false,
          anonymousDefaults: false,
        },
        tokenIndex: 2,
      } as never,
      partial: "",
    });
    expect(
      items?.some((item) => typeof item.label === "string" && item.label.includes("400.http")),
    ).toBe(true);
  });

  it("inserts quoted workspace-relative paths", async () => {
    setMockWorkspaceFolders([{ uri: Uri.parse("file:///repo"), name: "repo" }]);
    setMockWorkspaceFile("file:///repo/certs/site cert.pem", "cert");
    const content = "frontend web\n    bind :443 ssl crt site";
    const doc = createDocument(content, "file:///repo/haproxy.cfg");

    const items = await tryPathCompletion({
      document: doc,
      position: cursorAtLineEnd(content, 1),
      data: bundle.languageData,
      schema: bundle.schema,
      ctx: {
        kind: "directive-argument",
        line: {
          line: 1,
          tokens: [
            { text: "bind", start: 4, end: 8 },
            { text: ":443", start: 9, end: 13 },
            { text: "ssl", start: 14, end: 17 },
            { text: "crt", start: 18, end: 21 },
            { text: "site", start: 22, end: 26 },
          ],
          section: "frontend",
          isSectionHeader: false,
          anonymousDefaults: false,
        },
        tokenIndex: 4,
      } as never,
      partial: "site",
    });

    expect(items).toHaveLength(1);
    expect(items?.[0]?.label).toBe("certs/site cert.pem");
    expect(items?.[0]?.insertText).toBe('"certs/site cert.pem"');
  });

  it("replaces the full path token and quotes spaces and hashes", async () => {
    setMockWorkspaceFolders([{ uri: Uri.parse("file:///repo"), name: "repo" }]);
    setMockWorkspaceFile("file:///repo/certs/site #1.pem", "cert");
    const line = '    bind :443 ssl crt "certs/si';
    const text = "frontend web\n" + line;
    const document = createDocument(text, "file:///repo/haproxy.cfg");
    const items = await provideCompletionItems(
      document,
      cursorAtLineEnd(text, 1),
      bundle.languageData,
      bundle.schema,
    );
    const item = items.find(({ label }) => label === "certs/site #1.pem");
    expect(item?.insertText).toBe('"certs/site #1.pem"');
    expect(item?.range).toEqual(new vscode.Range(1, line.indexOf('"'), 1, line.length));
  });

  it("honors cancellation when path completion is requested through the registry", async () => {
    setMockWorkspaceFolders([{ uri: Uri.parse("file:///repo"), name: "repo" }]);
    setMockWorkspaceFile("file:///repo/certs/site.pem", "cert");
    const text = 'frontend web\n    bind :443 ssl crt "certs/si';
    const document = createDocument(text, "file:///repo/haproxy.cfg");
    const findFiles = vi.spyOn(vscode.workspace, "findFiles");
    const items = await provideCompletionItems(
      document,
      cursorAtLineEnd(text, 1),
      bundle.languageData,
      bundle.schema,
      Number.POSITIVE_INFINITY,
      { isCancellationRequested: true } as vscode.CancellationToken,
    );
    expect(findFiles).not.toHaveBeenCalled();
    expect(items.find(({ label }) => label === "certs/site.pem")).toBeUndefined();
  });

  it("completes bind-line crt paths and rejects non-path slots", async () => {
    setMockWorkspaceFolders([{ uri: Uri.file("C:/repo"), name: "repo" }]);
    setMockWorkspaceFile("file:///C:/repo/certs/site.pem", "cert");
    setMockWorkspaceFile("file:///C:/repo/certs/other.pem", "cert");

    const doc = createDocument("frontend web\n    bind :443 ssl crt ");
    const items = await tryPathCompletion({
      document: doc,
      position: cursorAtLineEnd("frontend web\n    bind :443 ssl crt ", 1),
      data: bundle.languageData,
      schema: bundle.schema,
      ctx: {
        kind: "directive-argument",
        line: {
          line: 1,
          tokens: [
            { text: "bind", start: 4, end: 8 },
            { text: ":443", start: 9, end: 13 },
            { text: "ssl", start: 14, end: 17 },
            { text: "crt", start: 18, end: 21 },
          ],
          section: "frontend",
          isSectionHeader: false,
          anonymousDefaults: false,
        },
        tokenIndex: 4,
      } as never,
      partial: "site",
    });
    expect(
      items?.some((item) =>
        (typeof item.label === "string" ? item.label : item.label.label).includes("site.pem"),
      ),
    ).toBe(true);

    const errorfileDoc = createDocument("frontend web\n    errorfile ");
    expect(
      await tryPathCompletion({
        document: errorfileDoc,
        position: cursorAtLineEnd("frontend web\n    errorfile ", 1),
        data: bundle.languageData,
        schema: bundle.schema,
        ctx: {
          kind: "directive-argument",
          line: {
            line: 1,
            tokens: [{ text: "errorfile", start: 4, end: 13 }],
            section: "frontend",
            isSectionHeader: false,
            anonymousDefaults: false,
          },
          tokenIndex: 1,
        } as never,
        partial: "",
      }),
    ).toBeNull();

    expect(
      await tryPathCompletion({
        document: doc,
        position: cursorAtToken("frontend web\n    bind :443 ssl crt ", 1, "bind"),
        data: bundle.languageData,
        schema: bundle.schema,
        ctx: {
          kind: "directive",
          line: doc.lineAt(1) as never,
          tokenIndex: 0,
        } as never,
        partial: "",
      }),
    ).toBeNull();

    resetMockVscode();
    setMockWorkspaceFile("file:///C:/repo/certs/site.pem", "cert");
    const noFolderItems = await tryPathCompletion({
      document: createDocument("frontend web\n    errorfile 400 /tmp/"),
      position: cursorAtLineEnd("frontend web\n    errorfile 400 /tmp/", 1),
      data: bundle.languageData,
      schema: bundle.schema,
      ctx: {
        kind: "directive-argument",
        line: {
          line: 1,
          tokens: [
            { text: "errorfile", start: 4, end: 13 },
            { text: "400", start: 14, end: 17 },
            { text: "/tmp/", start: 18, end: 23 },
          ],
          section: "frontend",
          isSectionHeader: false,
          anonymousDefaults: false,
        },
        tokenIndex: 2,
      } as never,
      partial: "site",
    });
    expect(noFolderItems === null || Array.isArray(noFolderItems)).toBe(true);
  });

  it("derives direct path directives from schema metadata", async () => {
    setMockWorkspaceFile("file:///scripts/hooks.lua", "return {}");
    const content = "global\n    lua-load hooks";
    const doc = createDocument(content);
    const items = await tryPathCompletion({
      document: doc,
      position: cursorAtLineEnd(content, 1),
      data: bundle.languageData,
      schema: bundle.schema,
      ctx: {
        kind: "directive-argument",
        line: {
          line: 1,
          tokens: [
            { text: "lua-load", start: 4, end: 12 },
            { text: "hooks", start: 13, end: 18 },
          ],
          section: "global",
          isSectionHeader: false,
          anonymousDefaults: false,
        },
        tokenIndex: 1,
      } as never,
      partial: "hooks",
    });
    expect(
      items?.some((item) =>
        (typeof item.label === "string" ? item.label : item.label.label).includes("hooks.lua"),
      ),
    ).toBe(true);
  });

  it("filters search mismatches and reuses a recent filesystem search", async () => {
    const findFiles = vi
      .spyOn(vscode.workspace, "findFiles")
      .mockResolvedValue([vscode.Uri.file("C:/repo/scripts/unrelated.lua")]);
    const content = "global\n    lua-load hooks";
    const cc = {
      document: createDocument(content),
      position: cursorAtLineEnd(content, 1),
      data: bundle.languageData,
      schema: bundle.schema,
      ctx: {
        kind: "directive-argument",
        line: {
          line: 1,
          tokens: [
            { text: "lua-load", start: 4, end: 12 },
            { text: "hooks", start: 13, end: 18 },
          ],
          section: "global",
          isSectionHeader: false,
          anonymousDefaults: false,
        },
        tokenIndex: 1,
      } as never,
      partial: "hooks",
    } as const;
    expect(await tryPathCompletion(cc)).toBeNull();
    expect(await tryPathCompletion(cc)).toBeNull();
    expect(findFiles).toHaveBeenCalledTimes(1);
  });

  it("bounds cached searches and retries a failed lookup", async () => {
    vi.useFakeTimers();
    const findFiles = vi.spyOn(vscode.workspace, "findFiles");
    findFiles.mockRejectedValueOnce(new Error("disk failed"));
    const content = "global\n    lua-load hooks";
    const cc = {
      document: createDocument(content),
      position: cursorAtLineEnd(content, 1),
      data: bundle.languageData,
      schema: bundle.schema,
      ctx: {
        kind: "directive-argument",
        line: {
          line: 1,
          tokens: [
            { text: "lua-load", start: 4, end: 12 },
            { text: "hooks", start: 13, end: 18 },
          ],
          section: "global",
          isSectionHeader: false,
          anonymousDefaults: false,
        },
        tokenIndex: 1,
      } as never,
      partial: "hooks",
    } as const;
    await expect(tryPathCompletion(cc)).rejects.toThrow("disk failed");
    findFiles.mockResolvedValue([vscode.Uri.file("C:/repo/scripts/hooks.lua")]);
    expect(await tryPathCompletion(cc)).not.toBeNull();

    for (let index = 0; index < PATH_SEARCH_CACHE_LIMIT + 5; index += 1) {
      await tryPathCompletion({
        ...cc,
        partial: `hooks${index}`,
        position: cursorAtLineEnd(`global\n    lua-load hooks${index}`, 1),
        document: createDocument(`global\n    lua-load hooks${index}`),
      });
    }
    expect(pathSearchCacheSize()).toBeLessThanOrEqual(PATH_SEARCH_CACHE_LIMIT);
    vi.advanceTimersByTime(6000);
    expect(pathSearchCacheSize()).toBe(0);
    vi.useRealTimers();
  });

  it("ignores cancelled path searches", async () => {
    const content = "global\n    lua-load hooks";
    const cc = {
      document: createDocument(content),
      position: cursorAtLineEnd(content, 1),
      data: bundle.languageData,
      schema: bundle.schema,
      ctx: {
        kind: "directive-argument",
        line: {
          line: 1,
          tokens: [
            { text: "lua-load", start: 4, end: 12 },
            { text: "hooks", start: 13, end: 18 },
          ],
          section: "global",
          isSectionHeader: false,
          anonymousDefaults: false,
        },
        tokenIndex: 1,
      } as never,
      partial: "hooks",
    } as const;
    expect(await tryPathCompletion(cc, { isCancellationRequested: true } as never)).toBeNull();
    let cancelled = false;
    vi.spyOn(vscode.workspace, "findFiles").mockImplementation(() => {
      cancelled = true;
      return Promise.resolve([vscode.Uri.file("C:/repo/scripts/hooks.lua")]);
    });
    expect(
      await tryPathCompletion(cc, {
        get isCancellationRequested() {
          return cancelled;
        },
      } as never),
    ).toBeNull();
  });

  it("keeps a shared in-flight path search for later callers after the first caller cancels", async () => {
    setMockWorkspaceFolders([{ uri: Uri.parse("file:///repo"), name: "repo" }]);
    let resolveSearch: ((uris: vscode.Uri[]) => void) | undefined;
    const findFiles = vi.spyOn(vscode.workspace, "findFiles").mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSearch = resolve;
        }),
    );
    const content = "global\n    lua-load hooks";
    const cc = {
      document: createDocument(content, "file:///repo/haproxy.cfg"),
      position: cursorAtLineEnd(content, 1),
      data: bundle.languageData,
      schema: bundle.schema,
      ctx: {
        kind: "directive-argument",
        line: {
          line: 1,
          tokens: [
            { text: "lua-load", start: 4, end: 12 },
            { text: "hooks", start: 13, end: 18 },
          ],
          section: "global",
          isSectionHeader: false,
          anonymousDefaults: false,
        },
        tokenIndex: 1,
      } as never,
      partial: "hooks",
    } as const;
    let cancelled = false;
    const first = tryPathCompletion(cc, {
      get isCancellationRequested() {
        return cancelled;
      },
    } as never);
    const second = tryPathCompletion(cc);
    cancelled = true;
    resolveSearch?.([vscode.Uri.file("C:/repo/scripts/hooks.lua")]);
    expect(await first).toBeNull();
    expect(
      (await second)?.some((item) =>
        (typeof item.label === "string" ? item.label : item.label.label).includes("hooks.lua"),
      ),
    ).toBe(true);
    expect(findFiles).toHaveBeenCalledTimes(1);
  });

  it("caps path results after schema and prefix filtering", async () => {
    for (let index = 0; index < 101; index += 1) {
      setMockWorkspaceFile(`file:///scripts/file-${index}.lua`, "");
    }
    const content = "global\n    lua-load ";
    const items = await tryPathCompletion({
      document: createDocument(content),
      position: cursorAtLineEnd(content, 1),
      data: bundle.languageData,
      schema: bundle.schema,
      ctx: {
        kind: "directive-argument",
        line: {
          line: 1,
          tokens: [{ text: "lua-load", start: 4, end: 12 }],
          section: "global",
          isSectionHeader: false,
          anonymousDefaults: false,
        },
        tokenIndex: 1,
      } as never,
      partial: "",
    });
    expect(items).toHaveLength(100);
  });
});
