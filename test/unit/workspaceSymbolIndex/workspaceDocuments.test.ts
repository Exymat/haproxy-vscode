import { describe, expect, it, vi } from "vitest";

import {
  aggregateDocuments,
  createDiskEntry,
  createOpenDocumentEntry,
  indexedOpenDocumentIsStale,
  looksLikeHaproxyConfig,
  workspaceIndexHasStaleOpenDocument,
} from "../../../src/symbolIndex/workspaceDocuments";
import type { WorkspaceDocumentSymbols } from "../../../src/symbolIndex/workspaceTypes";
import * as symbolCache from "../../../src/symbolIndex/cache";
import { sectionHeaderSet } from "../../../src/schema/layout";
import {
  mockTextDocuments,
  resetMockVscode,
  setMockWorkspaceFile,
  Uri,
} from "../../helpers/vscode";
import { createDocument, updateDocument } from "../../helpers/document";
import { loadSchema } from "../../helpers/schema";

const schema = loadSchema("3.4");
const headers = sectionHeaderSet(schema);

it("updates section ranges when only the length of a section's last line changes", () => {
  const document = createDocument("backend api\n    # short");
  const cached = createOpenDocumentEntry(document, schema, 4000).entry;
  expect(cached).not.toBeNull();
  updateDocument(document, "backend api\n    # a longer comment");
  const updated = createOpenDocumentEntry(document, schema, 4000, cached ?? undefined).entry;
  expect(updated?.sectionRangesByStartLine.get(0)?.endColumn).toBe("    # a longer comment".length);
});

it("accounts for changed line endings in open-document byte limits", () => {
  const lines = ["backend api", "    # first comment", "    # second comment"];
  const crlfText = lines.join("\r\n");
  const limits = { maxFileBytes: crlfText.length - 1, maxLineBytes: Infinity };
  const document = createDocument(lines.join("\n"));
  const cached = createOpenDocumentEntry(document, schema, 4000, undefined, limits).entry;
  expect(cached).not.toBeNull();
  updateDocument(document, crlfText);
  expect(
    createOpenDocumentEntry(document, schema, 4000, cached ?? undefined, limits).skipReason,
  ).toBe("file-too-large");
});

describe("looksLikeHaproxyConfig", () => {
  it("accepts configs that start with a known section header", () => {
    expect(looksLikeHaproxyConfig(["# comment", "", "backend api"], headers)).toBe(true);
    expect(looksLikeHaproxyConfig(["global", "    daemon"], headers)).toBe(true);
    expect(looksLikeHaproxyConfig(["global# comment", "    daemon"], headers)).toBe(true);
  });

  it("accepts configs with conditional and status directives before the first section", () => {
    expect(
      looksLikeHaproxyConfig(
        [
          ".if version_atleast(3.1-dev8)",
          ".diag supported",
          ".notice supported",
          ".endif",
          "traces",
        ],
        headers,
      ),
    ).toBe(true);
  });

  it("does not accept arbitrary dot-prefixed preambles", () => {
    expect(looksLikeHaproxyConfig([".not-a-haproxy-directive", "backend api"], headers)).toBe(
      false,
    );
  });

  it("rejects configs whose first substantive line is not a section header", () => {
    expect(looksLikeHaproxyConfig(["server { listen 80; }"], headers)).toBe(false);
    expect(looksLikeHaproxyConfig(["# only comments"], headers)).toBe(false);
    expect(looksLikeHaproxyConfig([], headers)).toBe(false);
  });
});

describe("createDiskEntry", () => {
  beforeEach(() => {
    resetMockVscode();
    mockTextDocuments.length = 0;
  });

  it("rechecks an unchanged disk entry against tighter line limits", async () => {
    const uri = Uri.file("file:///changed-limits.cfg") as never;
    setMockWorkspaceFile("file:///changed-limits.cfg", "backend api\n    # comment");
    const cached = (await createDiskEntry(uri, schema, 4000)) ?? undefined;
    expect(cached).toBeDefined();
    expect(await createDiskEntry(uri, schema, 1, cached)).toBeNull();
    expect(
      await createDiskEntry(uri, schema, 4000, cached, {
        maxFileBytes: Infinity,
        maxLineBytes: 11,
      }),
    ).toBeNull();
  });

  it("returns null for nginx-like .cfg files on disk", async () => {
    setMockWorkspaceFile("file:///nginx.cfg", "server { listen 80; }");

    const entry = await createDiskEntry(Uri.file("file:///nginx.cfg") as never, schema, 4000);

    expect(entry).toBeNull();
  });

  it("indexes valid HAProxy .cfg files from disk", async () => {
    setMockWorkspaceFile("file:///api.cfg", "backend api");

    const entry = await createDiskEntry(Uri.file("file:///api.cfg") as never, schema, 4000);

    expect(entry).not.toBeNull();
    expect(entry?.uriKey).toBe("file:///api.cfg");
  });

  it("returns null for open documents whose content is not HAProxy", async () => {
    const doc = createDocument("server { listen 80; }", "file:///nginx.cfg");
    mockTextDocuments.push(doc as never);

    const entry = await createDiskEntry(Uri.file("file:///nginx.cfg") as never, schema, 4000);

    expect(entry).toBeNull();
  });
});

describe("createOpenDocumentEntry", () => {
  beforeEach(() => {
    resetMockVscode();
    mockTextDocuments.length = 0;
    vi.restoreAllMocks();
  });

  it("returns null when open document text exceeds maxFileBytes", () => {
    const oversized = "backend api " + "x".repeat(2_000_000);
    const doc = createDocument(oversized, "file:///huge.cfg");

    const { entry } = createOpenDocumentEntry(doc, schema, 4000, undefined, {
      maxFileBytes: 1000,
      maxLineBytes: 8192,
    });

    expect(entry).toBeNull();
  });

  it("returns null when an open document line exceeds maxLineBytes", () => {
    const longLine = "backend api " + "x".repeat(10_000);
    const doc = createDocument(longLine, "file:///long-line.cfg");

    const { entry } = createOpenDocumentEntry(doc, schema, 4000, undefined, {
      maxFileBytes: 2_000_000,
      maxLineBytes: 8192,
    });

    expect(entry).toBeNull();
  });

  it("returns null when symbol index cannot be built", () => {
    vi.spyOn(symbolCache, "getSymbolIndex").mockReturnValue(null);
    const doc = createDocument("backend api\n    server s1 127.0.0.1:80");
    const { entry, skipReason } = createOpenDocumentEntry(doc, schema, 4000);
    expect(entry).toBeNull();
    expect(skipReason).toBe("too-many-lines");
  });

  it("reuses cached byte length when skipping an oversized open document", () => {
    const doc = createDocument("backend api\n    server s1 127.0.0.1:80", "file:///cached.cfg");
    const cached: WorkspaceDocumentSymbols = {
      uri: doc.uri,
      uriKey: "file:///cached.cfg",
      version: doc.version,
      fingerprint: "open:1",
      diskStatKey: null,
      byteLength: 100,
      lineCount: 2,
      lineTexts: ["backend api", "    server s1 127.0.0.1:80"],
      firstTokens: ["backend", "server"],
      index: {
        definitions: new Map(),
        references: [],
        referencesByKey: new Map(),
        scopeKeyByLine: [null, null],
        scopedSymbolKinds: new Set(),
        sitesByLine: [[], []],
        unresolvedReferences: [],
      },
      sectionRangesByStartLine: new Map(),
    };

    const { entry, skipReason } = createOpenDocumentEntry(doc, schema, 4000, cached, {
      maxFileBytes: 1,
      maxLineBytes: 8192,
    });
    expect(entry).toBeNull();
    expect(skipReason).toBe("file-too-large");
  });

  it("indexes an open plaintext HAProxy buffer", () => {
    const document = createDocument("backend api", "file:///listen.cfg");
    Object.defineProperty(document, "languageId", { value: "plaintext" });
    expect(createOpenDocumentEntry(document, schema, 4000).entry?.uriKey).toBe(
      "file:///listen.cfg",
    );
  });

  it("indexes an open properties HAProxy buffer", () => {
    const document = createDocument("backend api", "file:///listen.cfg");
    Object.defineProperty(document, "languageId", { value: "properties" });
    expect(createOpenDocumentEntry(document, schema, 4000).entry?.uriKey).toBe(
      "file:///listen.cfg",
    );
  });

  it("treats matching document versions as fresh without rereading line texts", () => {
    const document = createDocument("backend api", "file:///api.cfg");
    const entry = createOpenDocumentEntry(document, schema, 4000).entry;
    expect(entry).not.toBeNull();
    if (!entry) {
      return;
    }
    const lineTextsForDocument = vi.fn(() => ["changed"]);
    expect(indexedOpenDocumentIsStale(entry, document, lineTextsForDocument)).toBe(false);
    expect(lineTextsForDocument).not.toHaveBeenCalled();
  });

  it("falls back to line texts when the indexed version is missing or stale", () => {
    const document = createDocument("backend api", "file:///api.cfg");
    const entry = createOpenDocumentEntry(document, schema, 4000).entry;
    expect(entry).not.toBeNull();
    if (!entry) {
      return;
    }
    const diskIndexed = { ...entry, version: null };
    expect(indexedOpenDocumentIsStale(diskIndexed, document, () => ["backend api"])).toBe(false);
    Object.defineProperty(document, "version", { value: document.version + 1 });
    expect(indexedOpenDocumentIsStale(entry, document, () => ["backend api"])).toBe(false);
    expect(indexedOpenDocumentIsStale(entry, document, () => ["backend other"])).toBe(true);
  });

  it("detects a stale open buffer once even when it is also listed in textDocuments", () => {
    resetMockVscode();
    const document = createDocument("backend api", "file:///api.cfg");
    const other = createDocument("frontend web", "file:///web.cfg");
    const entry = createOpenDocumentEntry(document, schema, 4000).entry;
    expect(entry).not.toBeNull();
    if (!entry) {
      return;
    }
    mockTextDocuments.push(document as never, other as never);
    const workspaceIndex = aggregateDocuments(1, false, new Map([[entry.uriKey, entry]]));
    expect(
      workspaceIndexHasStaleOpenDocument(workspaceIndex, document, () => ["backend api"]),
    ).toBe(false);
    Object.defineProperty(document, "version", { value: document.version + 1 });
    expect(
      workspaceIndexHasStaleOpenDocument(workspaceIndex, document, () => ["backend other"]),
    ).toBe(true);
  });
});
