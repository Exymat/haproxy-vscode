import { describe, expect, it, vi } from "vitest";

import { invalidateAllExtensionCaches } from "../../../src/extension/cacheInvalidation";
import { conditionalBranchInfoForDocument } from "../../../src/parser/conditionalDirectives";
import {
  clearParseCache,
  finalizeParseCacheForClosedDocument,
  getParsedDocument,
  getParsedDocumentEntry,
  hasUriParseCache,
  parseOptionsKey,
} from "../../../src/parser/parseCache";
import { parseDocument } from "../../helpers/parse";
import { createDocument, updateDocument } from "../../helpers/document";
import { parseOptionsWithSchema } from "../../helpers/formatOptions";
import { mockTextDocuments } from "../../helpers/vscode";

const parseOptions = parseOptionsWithSchema("3.2");

describe("getParsedDocument", () => {
  it("parses on cache miss", () => {
    const doc = createDocument("global\n    daemon");
    const parsed = getParsedDocument(doc, parseOptions);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].isSectionHeader).toBe(true);
  });

  it("returns cached parse for same document version", () => {
    const doc = createDocument("defaults\n    mode http");
    const first = getParsedDocument(doc, parseOptions);
    const second = getParsedDocument(doc, parseOptions);
    expect(second).toBe(first);
  });

  it("reparses when document version changes", () => {
    const doc = createDocument("defaults\n    mode http");
    const first = getParsedDocument(doc, parseOptions);
    updateDocument(doc, "defaults\n    mode tcp");
    const second = getParsedDocument(doc, parseOptions);
    expect(second).not.toBe(first);
    expect(parseDocument(doc as never)).toEqual(second);
  });

  it("recognizes healthcheck as a section header", () => {
    const doc = createDocument("healthcheck api\n    tcp-check connect");
    const parsed = parseDocument(doc, "3.4");
    expect(parsed[0].isSectionHeader).toBe(true);
    expect(parsed[0].section).toBe("healthcheck");
    expect(parsed[1].section).toBe("healthcheck");
  });

  it("reuses unchanged suffix lines after a local edit", () => {
    const doc = createDocument(["frontend web", "    bind :80", "    mode http"].join("\n"));
    const first = getParsedDocumentEntry(doc, parseOptions);

    updateDocument(doc, ["frontend web", "    bind :81", "    mode http"].join("\n"));

    const second = getParsedDocumentEntry(doc, parseOptions);
    expect(second.reuse.previousVersion).toBe(first.version);
    expect(second.reuse.prefixLines).toBe(1);
    expect(second.reuse.suffixLines).toBe(1);
    expect(second.parsed[2]).toBe(first.parsed[2]);
  });

  it("reuses branch state for a directive edit and refreshes it for a conditional edit", () => {
    const text = "frontend web\n.if FALSE\nbackend api\n.endif\n    balance roundrobin";
    const doc = createDocument(text);
    const original = getParsedDocument(doc, parseOptions);
    const branches = conditionalBranchInfoForDocument(original);
    expect(original[4].section).toBe("frontend");

    updateDocument(doc, text.replace("roundrobin", "leastconn"));
    const directiveEdit = getParsedDocument(doc, parseOptions);
    expect(conditionalBranchInfoForDocument(directiveEdit)).toBe(branches);
    expect(directiveEdit[4].section).toBe("frontend");

    updateDocument(doc, doc.getText().replace("FALSE", "TRUE"));
    const conditionalEdit = getParsedDocument(doc, parseOptions);
    const updatedBranches = conditionalBranchInfoForDocument(conditionalEdit);
    expect(updatedBranches[2].branchState).toBe("active");
    expect(conditionalEdit[4].section).toBe("backend");
    expect(branches[2].branchState).toBe("inactive");
  });

  it("reuses full parse when content is identical after version bump", () => {
    const doc = createDocument("global\n    daemon");
    const first = getParsedDocumentEntry(doc, parseOptions);
    updateDocument(doc, "global\n    daemon");
    const second = getParsedDocumentEntry(doc, parseOptions);
    expect(second.parsed).toBe(first.parsed);
    expect(second.reuse.prefixLines).toBe(2);
  });

  it("does not restore a URI parse produced with different section headers", () => {
    const content = "custom-section alpha\n    mode http";
    const firstDoc = createDocument(content, "file:///section-header-options.cfg");
    const customOptions = { sectionHeaders: new Set(["custom-section"]) };

    const first = getParsedDocumentEntry(firstDoc, customOptions);
    expect(first.parsed[0].isSectionHeader).toBe(true);
    expect(first.parsed[1].section).toBe("custom-section");

    const reopened = createDocument(content, firstDoc.uri.toString());
    const second = getParsedDocumentEntry(reopened, { sectionHeaders: new Set(["backend"]) });

    expect(second.parsed).not.toBe(first.parsed);
    expect(second.parsed[0].isSectionHeader).toBe(false);
    expect(second.parsed[1].section).toBeNull();
    expect(firstDoc.version).toBe(1);
    expect(reopened.version).toBe(1);
  });

  it("reparses from start when the first line changes", () => {
    const doc = createDocument("global\n    daemon");
    getParsedDocumentEntry(doc, parseOptions);
    updateDocument(doc, "defaults\n    daemon");
    const second = getParsedDocumentEntry(doc, parseOptions);
    expect(second.parsed[0].section).toBe("defaults");
    expect(second.reuse.prefixLines).toBe(0);
  });

  it("clones suffix parsed lines with updated line numbers when lines are inserted", () => {
    const doc = createDocument(["frontend web", "    mode http", "    bind :80"].join("\n"));
    const first = getParsedDocumentEntry(doc, parseOptions);
    updateDocument(
      doc,
      ["frontend web", "    # inserted", "    mode http", "    bind :80"].join("\n"),
    );
    const second = getParsedDocumentEntry(doc, parseOptions);
    expect(second.reuse.suffixLines).toBe(2);
    expect(second.parsed[3].line).toBe(3);
    expect(second.parsed[3].tokens).toEqual(first.parsed[2].tokens);
  });

  it("reparses suffix when parse state no longer matches for suffix reuse", () => {
    const doc = createDocument(
      ["defaults", "    mode http", "    # comment", "    timeout client 50s"].join("\n"),
    );
    getParsedDocumentEntry(doc, parseOptions);
    updateDocument(
      doc,
      ["defaults", "    mode http", "frontend web", "    timeout client 50s"].join("\n"),
    );
    const second = getParsedDocumentEntry(doc, parseOptions);
    expect(second.reuse.suffixLines).toBe(0);
    expect(second.parsed[2].section).toBe("frontend");
  });

  it("extracts line texts with getText split instead of lineAt", () => {
    const doc = createDocument(["frontend web", "    bind :80", "    mode http"].join("\n"));
    const lineAtSpy = vi.spyOn(doc, "lineAt");
    const entry = getParsedDocumentEntry(doc, parseOptions);
    expect(entry.lineTexts).toEqual(["frontend web", "    bind :80", "    mode http"]);
    expect(lineAtSpy).not.toHaveBeenCalled();
  });

  it("stores version-based uri cache fingerprints for open documents", () => {
    mockTextDocuments.length = 0;
    const doc = createDocument("backend api\n    server s1 127.0.0.1:80", "file:///open-cache.cfg");
    mockTextDocuments.push(doc as never);
    getParsedDocumentEntry(doc, parseOptions);
    updateDocument(doc, "backend api\n    server s1 127.0.0.1:8080");
    expect(getParsedDocumentEntry(doc, parseOptions).parsed[1].tokens).not.toEqual(
      getParsedDocumentEntry(
        createDocument("backend api\n    server s1 127.0.0.1:80", doc.uri.toString()),
        parseOptions,
      ).parsed[1].tokens,
    );
  });

  it("persists content fingerprints when an open document closes", () => {
    mockTextDocuments.length = 0;
    const doc = createDocument("backend api\n    server s1 127.0.0.1:80", "file:///persist.cfg");
    mockTextDocuments.push(doc as never);
    getParsedDocumentEntry(doc, parseOptions);
    mockTextDocuments.length = 0;
    finalizeParseCacheForClosedDocument(doc);
    const reopened = createDocument("backend api\n    server s1 127.0.0.1:80", doc.uri.toString());
    expect(hasUriParseCache(reopened)).toBe(true);
  });

  it("does not restore a parse for an edit that was never parsed before close", () => {
    const doc = createDocument("backend old", "file:///unparsed-close.cfg");
    getParsedDocument(doc, parseOptions);
    updateDocument(doc, "backend new");
    finalizeParseCacheForClosedDocument(doc);
    const reopened = createDocument("backend new", doc.uri.toString());
    expect(getParsedDocument(reopened, parseOptions)[0].tokens[1].text).toBe("new");
  });

  it("does not repopulate an invalidated cache when an old document closes", () => {
    const doc = createDocument("backend api", "file:///invalidated-close.cfg");
    getParsedDocument(doc, parseOptions);
    clearParseCache();
    finalizeParseCacheForClosedDocument(doc);
    expect(hasUriParseCache(createDocument(doc.getText(), doc.uri.toString()))).toBe(false);
  });

  it("parses lone CR line endings alongside CRLF and LF", () => {
    const doc = createDocument("frontend web\r    bind :80\r\nbackend api\n");
    const entry = getParsedDocumentEntry(doc, parseOptions);
    expect(entry.lineTexts).toEqual(["frontend web", "    bind :80", "backend api", ""]);
    expect(entry.parsed.map((line) => line.section)).toEqual([
      "frontend",
      "frontend",
      "backend",
      "backend",
    ]);
  });

  it("reuses suffix object identity through several single-line edits", () => {
    const doc = createDocument(
      ["frontend web", "    bind :80", "    mode http", "    default_backend api"].join("\n"),
    );
    const first = getParsedDocumentEntry(doc, parseOptions);

    updateDocument(
      doc,
      ["frontend web", "    bind :81", "    mode http", "    default_backend api"].join("\n"),
    );
    const second = getParsedDocumentEntry(doc, parseOptions);
    expect(second.parsed[2]).toBe(first.parsed[2]);
    expect(second.parsed[3]).toBe(first.parsed[3]);

    updateDocument(
      doc,
      ["frontend web", "    bind :81", "    mode tcp", "    default_backend api"].join("\n"),
    );
    const third = getParsedDocumentEntry(doc, parseOptions);
    expect(third.parsed[3]).toBe(first.parsed[3]);
    expect(third.parsed[2]).not.toBe(first.parsed[2]);
  });

  it("starts fresh after invalidateAllExtensionCaches", () => {
    const doc = createDocument("defaults\n    mode http");
    const first = getParsedDocumentEntry(doc, parseOptions);
    invalidateAllExtensionCaches();
    updateDocument(doc, "defaults\n    mode tcp");
    const second = getParsedDocumentEntry(doc, parseOptions);
    expect(second.parsed).not.toBe(first.parsed);
    expect(second.parsed[1].tokens[1]?.text).toBe("tcp");
  });

  it("clears the live parse cache", () => {
    const doc = createDocument("defaults\n    mode http");
    const first = getParsedDocumentEntry(doc, parseOptions);
    clearParseCache();
    expect(getParsedDocumentEntry(doc, parseOptions).parsed).not.toBe(first.parsed);
  });

  it("reuses a stable parseOptionsKey for the same section header set", () => {
    const first = parseOptionsKey(parseOptions);
    const second = parseOptionsKey(parseOptions);
    expect(first).toBe(second);
    expect(first).toContain("frontend");
  });
});
