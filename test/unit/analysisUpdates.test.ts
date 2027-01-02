import * as vscode from "vscode";
import { describe, expect, it, vi, afterEach } from "vitest";
import { createDocument, updateDocument } from "../helpers/document";
import { loadSchemaBundle } from "../helpers/schema";
import { getDocumentAnalysis, getSymbolIndex } from "../../src/document/session";
import { computeDiagnostics, backgroundDiagnostics } from "../../src/diagnostics";
import { createDiagnosticScheduler } from "../../src/diagnostics/diagnosticScheduler";
import { getExtensionSettings } from "../../src/extension/settings";
import { localCursorLine } from "../../src/parser/localContext";
import { updateHeaderIndex, largeFileOutline } from "../../src/parser/sectionOutline";
import { sectionHeaderSet } from "../../src/schema/layout";
import { resolvedSettingsForSection } from "../../src/parser/inheritedSettings";
import { provideHover } from "../../src/hover";
import { provideCompletionItems } from "../../src/completion";

const bundle = loadSchemaBundle("3.4");
const { schema, languageData } = bundle;
const options = { languageData, unusedSymbols: true, maxSymbolLines: 25000 };
const analyze = (doc: vscode.TextDocument) => computeDiagnostics(doc, schema, options);
const symbols = (doc: vscode.TextDocument) => getSymbolIndex(doc, schema, 25000);
describe("incremental analysis", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("rebases problems, resolves newly inserted definitions and leaves previous results intact", () => {
    const text =
      "defaults\n    mode http\n    timeout client 3s\n    timeout connect\nfrontend web\n    bind :80\n    bogus-key\n    default_backend api\nbackend other\n    server one 127.0.0.1:80";
    const doc = createDocument(text, "file:///moved.cfg");
    const before = analyze(doc);
    const old = symbols(doc);
    const expected = before.find((d) => d.code === "unknown-keyword");
    expect(expected?.range.start.line).toBe(6);
    const moved = "# comment\nbackend api\n" + text;
    const variants = [
      moved,
      moved.replace("mode http", "mode tcp"),
      moved.replace("backend other", "backend new"),
      text,
      text
        .replace("frontend web", ".if FALSE\nfrontend web")
        .replace("backend other", ".endif\nbackend other"),
      text,
    ];
    for (const [i, value] of variants.entries()) {
      updateDocument(doc, value);
      const fresh = createDocument(value, "file:///fresh-" + i + ".cfg");
      expect(analyze(doc)).toEqual(analyze(fresh));
      expect(symbols(doc)).toEqual(symbols(fresh));
    }
    expect(expected?.range.start.line).toBe(6);
    expect(old?.referencesByKey.get("proxy-section:api")?.[0].line).toBe(7);
  });

  it("moves inherited conflict links when a defaults section shifts", () => {
    const text =
      "global\ndefaults d\n default-server check\nbackend b from d\n server x 127.0.0.1:80 track p";
    const doc = createDocument(text);
    const origin = () =>
      analyze(doc).find((d) => d.code === "conflicting-options")?.relatedInformation?.[0].location
        .range.start;
    const before = origin();
    expect(before?.line).toBe(2);
    updateDocument(doc, "# extra\n" + text);
    expect(origin()?.line).toBe(3);
    expect(before?.line).toBe(2);
  });

  it("keeps local server option constraints in large-file completions", async () => {
    const text = "backend api\n" + "# pad\n".repeat(300) + " server x 127.0.0.1:80 check tr";
    const doc = createDocument(text);
    const options = await provideCompletionItems(
      doc,
      doc.lineAt(301).range.end,
      languageData,
      schema,
      100,
    );
    expect(options.map((item) => item.label)).not.toContain("track");
  });

  it("reuses untouched section declarations and relinks changed defaults", () => {
    const text =
      "defaults\n    mode http\nbackend api\n    timeout server 5s\nbackend b\n    mode tcp";
    const doc = createDocument(text);
    const settings = (i: number) => {
      const result = resolvedSettingsForSection(doc.uri, getDocumentAnalysis(doc, schema), i, null);
      if (!result) throw new Error("Missing section settings");
      return result;
    };
    const local = settings(2).local;
    updateDocument(doc, text.replace("mode http", "mode tcp"));
    expect(settings(2).local).toBe(local);
    expect(settings(2).effective.get("mode")?.value).toBe("tcp");
    updateDocument(doc, "# header\n" + text);
    expect(settings(3).local.get("timeout server")?.line).toBe(4);
    expect(local.get("timeout server")?.line).toBe(3);
  });

  it("patches header changes and shifts the index across inserts and deletes", async () => {
    const pad = "# pad\n".repeat(300);
    let text =
      "global\nbackend api\n" +
      pad +
      "    balance first\n.else\n" +
      pad +
      "    bal\nfrontend example";
    const doc = createDocument(text);
    const headers = sectionHeaderSet(schema);
    const outline = () => largeFileOutline(doc, headers);
    const read = vi.spyOn(doc, "getText");
    const change = (from: number, to: number, replacement: string) => {
      const lines = text.split("\n");
      const range = new vscode.Range(from, 0, to, 0);
      lines.splice(from, to - from, ...(replacement ? replacement.split("\n") : []));
      text = lines.join("\n");
      updateDocument(doc, text);
      updateHeaderIndex({
        document: doc,
        contentChanges: [{ range }],
      } as unknown as vscode.TextDocumentChangeEvent);
    };
    const first = outline();
    expect(localCursorLine(doc, 302, schema)?.section).toBe("backend");
    expect(localCursorLine(doc, 604, schema)?.section).toBeNull();
    expect(
      provideHover(doc, new vscode.Position(302, 6), languageData, schema, 100),
    ).not.toBeNull();
    change(0, 0, "# header");
    expect(outline()[1].startLine).toBe(2);
    expect(first[1].startLine).toBe(1);
    change(2, 3, "listen proxy");
    expect(localCursorLine(doc, 303, schema)?.section).toBe("listen");
    change(0, 1, "");
    expect(outline().at(-1)?.startLine).toBe(605);
    expect(read).toHaveBeenCalledTimes(1);
    expect(
      (
        await provideCompletionItems(doc, new vscode.Position(302, 4), languageData, schema, 100)
      ).some((x) => x.label === "balance"),
    ).toBe(true);
    expect(outline()).toEqual(largeFileOutline(createDocument(text), headers));
  });

  it("skips expensive lookback, handles the start of the file and falls back after complex edits", () => {
    const doc = createDocument("global\n" + "#".repeat(9000) + "\n    log stdout");
    expect(localCursorLine(doc, 2, schema)?.section).toBe("global");
    updateDocument(doc, "# comment\nbackend api\n" + "#\n".repeat(400) + "    balance first");
    updateHeaderIndex({
      document: doc,
      contentChanges: [{}, {}],
    } as unknown as vscode.TextDocumentChangeEvent);
    expect(localCursorLine(doc, 0, schema)?.section).toBeNull();
    expect(localCursorLine(doc, 402, schema)?.section).toBe("backend");
  });

  it("yields between batches, abandons a superseded run and recomputes cleanly", async () => {
    const doc = createDocument(
      "backend api\n" + "    bogus\n".repeat(1500),
      "file:///interrupt.cfg",
    );
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => (clock += 8));
    const current = vi
      .fn()
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValue(false);
    expect(await backgroundDiagnostics(doc, schema, options, current)).toBeUndefined();
    expect(current).toHaveBeenCalledTimes(3);
    updateDocument(doc, "backend api\n" + "    # padding\n".repeat(1500));
    expect(await backgroundDiagnostics(doc, schema, options, () => true)).toEqual(
      analyze(createDocument(doc.getText(), "file:///clean.cfg")),
    );
  });

  it("does not publish deferred work after closing a document", async () => {
    vi.useFakeTimers();
    const doc = createDocument("#\n".repeat(2000));
    const set = vi.fn();
    const scheduler = createDiagnosticScheduler(
      { set, delete: vi.fn() } as unknown as vscode.DiagnosticCollection,
      getExtensionSettings,
      () => Promise.resolve({ ...bundle, version: "3.4", edition: "community" as const }),
      vi.fn(),
    );
    scheduler.runNow(doc);
    await Promise.resolve();
    scheduler.disposeDocument(doc);
    await vi.runAllTimersAsync();
    expect(set).not.toHaveBeenCalled();
  });
});
