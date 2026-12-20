import { describe, expect, it } from "vitest";

import { clearRuntimeModeCache } from "../../../src/diagnostics/diagnosticContext";
import {
  getDocumentDerivedState,
  getDocumentSession,
  getSymbolIndex,
  getSymbolIndexVersion,
} from "../../../src/document/session";
import { getLiveSession, persistDocumentSession } from "../../../src/document/sessionStore";
import { clearParseCache, getParsedDocumentEntry } from "../../../src/parser/parseCache";
import { createDocument, updateDocument } from "../../helpers/document";
import { loadSchema } from "../../helpers/schema";

const schema = loadSchema("3.4");

describe("document session", () => {
  it("builds parse, analysis, modes, and symbols together", () => {
    const document = createDocument("backend api\n    server s1 127.0.0.1:80");
    const session = getDocumentSession(document, schema);
    expect(session.parse.parsed).toHaveLength(2);
    expect(session.analysis.parsed).toBe(session.parse.parsed);
    expect(session.modes.modes).toHaveLength(2);
    expect(session.branches).toHaveLength(2);
    expect(session.hasLuaLoad).toBe(false);
    expect(session.symbols?.definitions.get("proxy-section:api")).toHaveLength(1);
    expect(session.symbolLineFingerprints).toHaveLength(2);
  });

  it("computes runtime modes when the document version is missing", () => {
    const document = createDocument("global\n    daemon");
    Object.defineProperty(document, "version", { value: undefined });
    const derived = getDocumentDerivedState(document, schema);
    expect(derived.modes.modes).toHaveLength(document.lineCount);
    expect(derived.modes.modes[0]).toBeNull();
  });

  it("reuses a live session on a second lookup", () => {
    const document = createDocument("frontend web\n    bind :80");
    const first = getDocumentSession(document, schema, 4000);
    const second = getDocumentSession(document, schema, 4000);
    expect(second.parse).toBe(first.parse);
    expect(second.analysis).toBe(first.analysis);
    expect(second.symbols).toBe(first.symbols);
  });

  it("returns undefined from getSymbolIndexVersion when only parse has been cached", () => {
    const document = createDocument("defaults\n    mode http");
    expect(getSymbolIndexVersion(document)).toBeUndefined();
    getParsedDocumentEntry(document);
    expect(getSymbolIndexVersion(document)).toBeUndefined();
    expect(getSymbolIndex(document, schema, 4000)).not.toBeNull();
    expect(getSymbolIndexVersion(document)).toBe(document.version);
  });

  it("ignores persistDocumentSession when the document has no live session", () => {
    const document = createDocument("global\n    daemon");
    persistDocumentSession(document, "unused-fingerprint");
    expect(getSymbolIndexVersion(document)).toBeUndefined();
  });

  it("ignores persistDocumentSession when the live session map is empty", () => {
    const document = createDocument("defaults\n    mode http");
    expect(getLiveSession(document, "missing-options")).toBeUndefined();
    persistDocumentSession(document, "unused-fingerprint");
    expect(getSymbolIndexVersion(document)).toBeUndefined();
  });

  it("clears parse and runtime-mode session caches", () => {
    const document = createDocument("backend api\n    server s1 127.0.0.1:80");
    const first = getDocumentSession(document, schema);
    clearParseCache();
    const afterParseClear = getDocumentSession(document, schema);
    expect(afterParseClear.analysis).not.toBe(first.analysis);
    clearRuntimeModeCache();
    const afterModeClear = getDocumentSession(document, schema);
    expect(afterModeClear.analysis).not.toBe(afterParseClear.analysis);
  });

  it("skips the symbol index when the document exceeds maxSymbolLines", () => {
    const document = createDocument("backend api\n    server s1 127.0.0.1:80");
    const session = getDocumentSession(document, schema, 1);
    expect(session.symbols).toBeNull();
    expect(getSymbolIndex(document, schema, 1)).toBeNull();
  });

  it("rebuilds session-derived symbols after a single-line edit", () => {
    const document = createDocument("backend api\n    server s1 127.0.0.1:80");
    const first = getDocumentSession(document, schema);
    updateDocument(document, "backend api\n    server s1 127.0.0.1:8080");
    const second = getDocumentSession(document, schema);
    expect(second.parse).not.toBe(first.parse);
    expect(second.symbols).not.toBeNull();
  });

  it("rebuilds symbols after an intermediate edit was only parsed", () => {
    const document = createDocument("frontend web\n    use_backend old\n    default_backend old");
    getSymbolIndex(document, schema, 4000);
    updateDocument(document, "frontend web\n    use_backend new\n    default_backend old");
    getDocumentDerivedState(document, schema);
    updateDocument(document, "frontend web\n    use_backend new\n    default_backend new");
    const index = getSymbolIndex(document, schema, 4000);
    expect(index?.referencesByKey.get("proxy-section:new")).toHaveLength(2);
    expect(index?.referencesByKey.has("proxy-section:old")).toBe(false);
  });

  it("rebuilds scopes when a section header is replaced with a comment", () => {
    const document = createDocument("backend first\nbackend second\n    server s1 127.0.0.1:80");
    getSymbolIndex(document, schema, 4000);
    updateDocument(document, "backend first\n# removed\n    server s1 127.0.0.1:80");
    const index = getSymbolIndex(document, schema, 4000);
    expect(index?.definitions.has("proxy-section:second")).toBe(false);
    expect(index?.scopeKeyByLine[2]).toBe(index?.scopeKeyByLine[0]);
  });

  it("rebuilds symbols when a line is inserted before an unchanged reference", () => {
    const document = createDocument("frontend web\n    default_backend api");
    getSymbolIndex(document, schema, 4000);
    updateDocument(document, "frontend web\n    # inserted\n    default_backend api");
    const index = getSymbolIndex(document, schema, 4000);
    expect(index?.referencesByKey.get("proxy-section:api")?.map((site) => site.line)).toEqual([2]);
  });

  it("rebuilds symbols when a conditional opener is replaced with a comment", () => {
    const document = createDocument("frontend web\n.if FALSE\n    default_backend api\n.endif");
    const before = getSymbolIndex(document, schema, 4000);
    expect(before?.referencesByKey.has("proxy-section:api")).toBe(false);
    updateDocument(document, "frontend web\n# removed\n    default_backend api\n.endif");
    const index = getSymbolIndex(document, schema, 4000);
    expect(index?.referencesByKey.get("proxy-section:api")).toHaveLength(1);
  });

  it("updates the cached symbol version when the document version changes without a text edit", () => {
    const document = createDocument("backend api\n    server s1 127.0.0.1:80");
    expect(getSymbolIndex(document, schema, 4000)).not.toBeNull();
    Object.defineProperty(document, "version", { value: document.version + 1 });
    expect(getSymbolIndex(document, schema, 4000)).not.toBeNull();
    expect(getSymbolIndexVersion(document)).toBe(document.version);
  });

  it("patches symbols after editing an inactive line", () => {
    const document = createDocument("frontend web\n.if FALSE\n    default_backend api\n.endif");
    getSymbolIndex(document, schema, 4000);
    updateDocument(document, "frontend web\n.if FALSE\n    default_backend other\n.endif");
    expect(getSymbolIndex(document, schema, 4000)?.referencesByKey.has("proxy-section:other")).toBe(
      false,
    );
  });
});
