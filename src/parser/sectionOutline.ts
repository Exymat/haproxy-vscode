/** Builds section outlines and fold ranges from parsed HAProxy documents. */
import * as vscode from "vscode";

import { ParsedLine, parseLine, initialParseState, splitConfigLines } from "./index";
import { isTopLevelSectionHeader as isTopLevelSectionHeaderImpl } from "../language/sectionUtils";

const isTopLevelSectionHeader = isTopLevelSectionHeaderImpl;

export interface SectionSymbolInfo {
  name: string;
  detail: string;
  startLine: number;
  endLine: number;
  endColumn: number;
  selectionStart: number;
  selectionEnd: number;
}

function sectionSymbolFromEntry(
  entry: ParsedLine,
  endLine: number,
  endColumn: number,
): SectionSymbolInfo {
  const sectionType = entry.tokens[0].text.toLowerCase();
  const sectionName =
    entry.tokens.length > 1
      ? entry.tokens
          .slice(1)
          .map((token) => token.text)
          .join(" ")
      : undefined;
  const name = sectionName ? `${sectionType} ${sectionName}` : sectionType;

  return {
    name,
    detail: sectionType,
    startLine: entry.line,
    endLine: Math.max(entry.line, endLine),
    endColumn,
    selectionStart: entry.tokens[0].start,
    selectionEnd: entry.tokens[entry.tokens.length - 1].end,
  };
}

const sectionOutlineCache = new WeakMap<
  vscode.TextDocument,
  { parsed: ParsedLine[]; lineCount: number; symbols: SectionSymbolInfo[] }
>();

export function getSectionOutline(
  document: vscode.TextDocument,
  parsed: ParsedLine[],
): SectionSymbolInfo[] {
  const lineCount = document.lineCount;
  const hit = sectionOutlineCache.get(document);
  if (hit && hit.parsed === parsed && hit.lineCount === lineCount) {
    return hit.symbols;
  }
  const symbols = buildSectionSymbols(parsed, lineCount);
  sectionOutlineCache.set(document, { parsed, lineCount, symbols });
  return symbols;
}

export function buildSectionSymbols(parsed: ParsedLine[], lineCount: number): SectionSymbolInfo[] {
  const symbols: SectionSymbolInfo[] = [];
  let openIndex = -1;
  const lastLine = lineCount - 1;
  const lastColumn = parsed[lastLine]?.textLength ?? 0;

  for (let i = 0; i < parsed.length; i += 1) {
    const entry = parsed[i];
    if (!isTopLevelSectionHeader(entry)) {
      continue;
    }

    if (openIndex >= 0) {
      const closedEndLine = Math.max(symbols[openIndex].startLine, entry.line - 1);
      symbols[openIndex].endLine = closedEndLine;
      symbols[openIndex].endColumn = parsed[closedEndLine].textLength ?? 0;
    }

    symbols.push(sectionSymbolFromEntry(entry, lastLine, lastColumn));
    openIndex = symbols.length - 1;
  }

  return symbols;
}

interface Boundary {
  line: number;
  header?: ParsedLine;
}

interface HeaderIndex {
  version: number;
  lineCount: number;
  headers: ReadonlySet<string>;
  boundaries: Boundary[];
  symbols?: SectionSymbolInfo[];
}

const largeOutlines = new WeakMap<vscode.TextDocument, HeaderIndex>();

function recordBoundary(index: HeaderIndex, line: number, text: string): void {
  if (/^\s*\.(?:if|elif|else|endif)\b/i.test(text)) {
    index.boundaries.push({ line });
    return;
  }
  const first = /^\s*([^\s#]+)/.exec(text)?.[1];
  if (!first || !index.headers.has(first.toLowerCase())) return;
  const { parsed } = parseLine(text, line, initialParseState(), { sectionHeaders: index.headers });
  if (parsed.isSectionHeader) index.boundaries.push({ line, header: parsed });
}

function headerIndex(document: vscode.TextDocument, headers: ReadonlySet<string>): HeaderIndex {
  const cached = largeOutlines.get(document);
  if (cached?.version === document.version && cached.headers === headers) return cached;
  const index: HeaderIndex = {
    version: document.version,
    lineCount: document.lineCount,
    headers,
    boundaries: [],
  };
  const texts = splitConfigLines(document.getText());
  for (let i = 0; i < texts.length; i++) recordBoundary(index, i, texts[i]);
  largeOutlines.set(document, index);
  return index;
}

/** Lower bound by line number. A conditional boundary cancels section inference. */
function boundaryAtOrAfter(boundaries: Boundary[], line: number): number {
  let left = 0,
    right = boundaries.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (boundaries[mid].line < line) left = mid + 1;
    else right = mid;
  }
  return left;
}

export function headerBefore(
  document: vscode.TextDocument,
  headers: ReadonlySet<string>,
  line: number,
) {
  const { boundaries } = headerIndex(document, headers);
  return boundaries[boundaryAtOrAfter(boundaries, line) - 1]?.header;
}

/** Patch a contiguous change. A missed revision or multi-cursor edit rebuilds lazily. */
export function updateHeaderIndex(event: vscode.TextDocumentChangeEvent): void {
  const { document, contentChanges } = event;
  const index = largeOutlines.get(document);
  if (!index || index.version + 1 !== document.version || contentChanges.length !== 1) return;
  const { start, end } = contentChanges[0].range;
  const delta = document.lineCount - index.lineCount;
  const boundaries = index.boundaries;
  const from = boundaryAtOrAfter(boundaries, start.line);
  const to = boundaryAtOrAfter(boundaries, end.line + 1);
  index.boundaries = boundaries.slice(0, from);
  index.symbols = undefined;
  index.version = document.version;
  index.lineCount = document.lineCount;
  for (let i = start.line; i <= end.line + delta; i++)
    recordBoundary(index, i, document.lineAt(i).text);
  for (let i = to; i < boundaries.length; i++) {
    const entry = boundaries[i];
    if (delta) {
      entry.line += delta;
      if (entry.header) entry.header = { ...entry.header, line: entry.line };
    }
    index.boundaries.push(entry);
  }
}

/** Outline, folding and cursor lookup share one compact header index. */
export function largeFileOutline(
  document: vscode.TextDocument,
  headers: ReadonlySet<string>,
): SectionSymbolInfo[] {
  const index = headerIndex(document, headers);
  if (index.symbols) return index.symbols;
  const symbols: SectionSymbolInfo[] = [];
  const last = document.lineCount - 1;
  const lastColumn = document.lineAt(last).text.length;
  for (const { header } of index.boundaries) {
    if (!header || !isTopLevelSectionHeader(header)) continue;
    const previous = symbols.at(-1);
    if (previous) {
      previous.endLine = header.line - 1;
      previous.endColumn = document.lineAt(previous.endLine).text.length;
    }
    symbols.push(sectionSymbolFromEntry(header, last, lastColumn));
  }
  index.symbols = symbols;
  return symbols;
}

export interface SectionFoldRange {
  startLine: number;
  endLine: number;
}

/** Fold ranges start at the section header; VS Code hides startLine+1..endLine when collapsed. */
export function buildSectionFoldRanges(sections: SectionSymbolInfo[]): SectionFoldRange[] {
  return sections
    .filter((section) => section.endLine > section.startLine)
    .map((section) => ({
      startLine: section.startLine,
      endLine: section.endLine,
    }));
}

export function sectionOutlineByStartLine(
  document: vscode.TextDocument,
  parsed: ParsedLine[],
): Map<number, SectionSymbolInfo> {
  return new Map(
    getSectionOutline(document, parsed).map((section) => [section.startLine, section]),
  );
}

export function sectionText(document: vscode.TextDocument, section: SectionSymbolInfo): string {
  const lines: string[] = [];
  for (let line = section.startLine; line <= section.endLine; line += 1) {
    lines.push(document.lineAt(line).text);
  }
  return lines.join("\n");
}
