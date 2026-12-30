import * as vscode from "vscode";
import { describe, it, expect, vi, afterEach } from "vitest";
import { localCursorLine } from "../../src/parser/localContext";
import { createDocument, updateDocument } from "../helpers/document";
import { loadSchemaBundle } from "../helpers/schema";
import { getExtensionSettings } from "../../src/extension/settings";
import { provideCompletionItems } from "../../src/completion";
import { provideHover } from "../../src/hover";
import { provideDocumentSymbols } from "../../src/navigation/documentSymbols";
import { provideFoldingRanges } from "../../src/navigation/folding";
import { getSymbolIndex } from "../../src/document/session";
import { visibleDiagnostics } from "../../src/diagnostics/visibleDiagnostics";
import { createDiagnosticScheduler } from "../../src/diagnostics/diagnosticScheduler";
import { computeDiagnostics } from "../../src/diagnostics";

const bundle = loadSchemaBundle("3.4");
const { schema, languageData } = bundle;
const limit = 4000;
const config = (count: number) =>
  "global\n    bogus-setting\n" + "# pad\n".repeat(count - 3) + "    log (";
function editor(document: vscode.TextDocument, start: number, end: number) {
  return { document, visibleRanges: [new vscode.Range(start, 0, end, 0)] };
}

describe("large document budgets", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  it.each([4000, 25000])(
    "with a %i-line limit, switches between full and visible checks, discarding an older pending run",
    async (limit) => {
      vi.useFakeTimers();
      const document = createDocument(config(limit - 1));
      const set = vi.fn();
      const ensure = vi.fn().mockResolvedValue(bundle);
      const scheduler = createDiagnosticScheduler(
        { set, delete: vi.fn() } as unknown as vscode.DiagnosticCollection,
        () => ({ ...getExtensionSettings(), maxSymbolLines: limit, maxDiagnosticsLines: limit }),
        ensure,
        vi.fn(),
      );
      const visible = [editor(document, limit, limit)] as unknown as vscode.TextEditor[];
      vi.spyOn(vscode.window, "visibleTextEditors", "get").mockReturnValue(visible);
      scheduler.runNow(document);
      await vi.runAllTimersAsync();
      expect(set.mock.calls.at(-1)?.[1]).toEqual(
        expect.arrayContaining([expect.objectContaining({ code: "unknown-keyword" })]),
      );
      updateDocument(document, config(limit));
      scheduler.runNow(document);
      updateDocument(document, config(limit + 1));
      scheduler.runNow(document);
      await Promise.resolve();
      expect(ensure).toHaveBeenCalledTimes(2);
      expect(set).toHaveBeenCalledTimes(2);
      expect(set.mock.calls.at(-1)?.[1]).toMatchObject([
        { code: "delimiter-unclosed", range: { start: { line: limit } } },
      ]);
      visible.length = 0;
      scheduler.runNow(document);
      expect(set.mock.calls.at(-1)?.[1]).toEqual([]);
      updateDocument(document, config(limit));
      scheduler.runNow(document);
      await vi.runAllTimersAsync();
      expect(set.mock.calls.at(-1)?.[1]).toEqual(
        computeDiagnostics(createDocument(config(limit), "file:///fresh.cfg"), schema, {
          languageData,
          unusedSymbols: true,
          maxSymbolLines: limit,
        }),
      );
    },
  );

  it("deduplicates split editors and honors comments, suppression and budgets", () => {
    const doc = createDocument(
      [
        "log (",
        "log ( # haproxy: ignore=delimiter-unclosed",
        "x".repeat(9000) + "(",
        "# (",
        "log )",
        ...Array<string>(196).fill(""),
        "log (",
      ].join("\n"),
    );
    expect(visibleDiagnostics(doc, [editor(doc, 0, 4), editor(doc, 0, 201)])).toMatchObject([
      { code: "delimiter-unclosed", range: { start: { line: 0 } } },
      { code: "delimiter-unexpected", range: { start: { line: 4 } } },
    ]);
    updateDocument(doc, "log " + "(".repeat(200));
    expect(visibleDiagnostics(doc, [editor(doc, 0, 0)])).toHaveLength(100);
  });

  it("ignores other editors and valid lines and stops at the character budget", () => {
    const doc = createDocument(
      [
        "log ok",
        "log (",
        ...Array<string>(7).fill("a".repeat(8192)),
        "b".repeat(8192 - "log ok".length),
        "log )",
      ].join("\n"),
    );
    const other = createDocument("log )", "file:///other.cfg");
    expect(
      visibleDiagnostics(doc, [editor(other, 1, 1), editor(doc, 0, 0), editor(doc, 2, 10)]),
    ).toEqual([]);
  });

  it("stops a completion that was cancelled between handlers", async () => {
    const doc = createDocument(config(4001));
    const token = { isCancellationRequested: false, onCancellationRequested: vi.fn() };
    const completing = provideCompletionItems(
      doc,
      new vscode.Position(1, 4),
      languageData,
      schema,
      limit,
      token,
    );
    token.isCancellationRequested = true;
    expect(await completing).toEqual([]);
  });

  it("identifies headers with comments and respects the parser's token boundaries", () => {
    const doc = createDocument(
      "global# settings\nbackend\u00a0invalid\n    log stdout\nbackend api",
    );
    expect(localCursorLine(doc, doc.lineCount, schema)).toBeUndefined();
    expect(localCursorLine(doc, 3, schema)?.isSectionHeader).toBe(true);
    expect(localCursorLine(doc, 2, schema)?.section).toBe("global");
    expect(provideDocumentSymbols(doc, schema, 1)).toEqual(provideDocumentSymbols(doc, schema));
  });

  it("keeps local completion, built-in ACLs and hover without reading the full buffer", async () => {
    const doc = createDocument(
      "#\n".repeat(23996) +
        "backend api\n    balance roundrobin\n    mode ht\n    http-request deny if ",
    );
    const text = vi.spyOn(doc, "getText");
    const complete = async (line: number, character: number) =>
      (
        await provideCompletionItems(
          doc,
          new vscode.Position(line, character),
          languageData,
          schema,
          limit,
        )
      ).map((i) => i.label);
    expect(await complete(23997, 4)).toContain("balance");
    expect(await complete(23998, 11)).toContain("http");
    expect(await complete(23999, doc.lineAt(23999).text.length)).toContain("TRUE");
    expect(
      provideHover(doc, new vscode.Position(23997, 7), languageData, schema, limit),
    ).not.toBeNull();
    expect(getSymbolIndex(doc, schema, limit)).toBeNull();
    expect(text.mock.calls.every(([range]) => range !== undefined)).toBe(true);
  });

  it("shares one scan across outline, hover and completion in a 300,000-line backend", async () => {
    const doc = createDocument("backend api\n" + "#\n".repeat(299998) + "    balance roundrobin");
    const { maxSymbolLines } = getExtensionSettings();
    const read = vi.spyOn(doc, "getText");
    expect(provideDocumentSymbols(doc, schema, maxSymbolLines)).toHaveLength(1);
    const pos = new vscode.Position(299999, 7);
    expect(provideHover(doc, pos, languageData, schema, maxSymbolLines)).not.toBeNull();
    const items = await provideCompletionItems(doc, pos, languageData, schema, maxSymbolLines);
    expect(items.map((item) => item.label)).toContain("balance");
    expect(getSymbolIndex(doc, schema, maxSymbolLines)).toBeNull();
    expect(read.mock.calls.filter(([range]) => !range)).toHaveLength(1);
  });

  it("finds distant headers, skips enormous cursor lines and stops at conditional boundaries", async () => {
    const doc = createDocument(
      "backend api\n" +
        "#\n".repeat(4000) +
        "    bal\nfrontend www\n.else\n    bal\n" +
        "x".repeat(9000),
    );
    const read = vi.spyOn(doc, "lineAt");
    expect(
      (
        await provideCompletionItems(doc, new vscode.Position(4001, 7), languageData, schema, limit)
      ).map((item) => item.label),
    ).toContain("balance");
    expect(read.mock.calls.length).toBeLessThan(140);
    expect(
      await provideCompletionItems(doc, new vscode.Position(4004, 7), languageData, schema, limit),
    ).toEqual([]);
    expect(provideHover(doc, new vscode.Position(4005, 4), languageData, schema, limit)).toBeNull();
  });

  it("outlines and folds the same sections with one header scan per version", () => {
    const text =
      "global\r\n" + "    # pad\r\n".repeat(limit) + "backend api # app\r\n    mode http";
    const doc = createDocument(text);
    const read = vi.spyOn(doc, "getText");
    const full = createDocument(text, "file:///full.cfg");
    expect(provideDocumentSymbols(doc, schema, limit)).toEqual(
      provideDocumentSymbols(full, schema),
    );
    expect(provideFoldingRanges(doc, schema, limit)).toEqual(provideFoldingRanges(full, schema));
    expect(read).toHaveBeenCalledTimes(1);
    updateDocument(doc, text.replace("backend api", "backend web"));
    expect(provideDocumentSymbols(doc, schema, limit).at(-1)?.name).toBe("backend web");
  });
});
