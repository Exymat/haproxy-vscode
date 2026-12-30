/** Provides document symbols from the HAProxy section outline. */
import * as vscode from "vscode";

import { getLoadedBundleForUri } from "../extension/extensionBundle";
import { getParsedDocument as getParsedDocumentImpl } from "../parser/parseCache";
import { sectionHeaderSet } from "../schema/layout";
import { HaproxySchema } from "../schema/types";
import { getSectionOutline, largeFileOutline } from "./sectionOutline";

const getParsedDocument = getParsedDocumentImpl;
const DocumentSymbol = vscode.DocumentSymbol;
const Range = vscode.Range;
const SymbolKind = vscode.SymbolKind;

export function provideDocumentSymbols(
  document: vscode.TextDocument,
  schema?: HaproxySchema,
  maxLines = Infinity,
): vscode.DocumentSymbol[] {
  const effectiveSchema = schema ?? getLoadedBundleForUri(document.uri)?.schema;
  const headers = effectiveSchema ? sectionHeaderSet(effectiveSchema) : undefined;
  const sections =
    headers && document.lineCount > maxLines
      ? largeFileOutline(document, headers)
      : getSectionOutline(document, getParsedDocument(document, { sectionHeaders: headers }));
  return sections.map((symbol) => {
    return new DocumentSymbol(
      symbol.name,
      symbol.detail,
      SymbolKind.Namespace,
      new Range(symbol.startLine, 0, symbol.endLine, symbol.endColumn),
      new Range(symbol.startLine, symbol.selectionStart, symbol.startLine, symbol.selectionEnd),
    );
  });
}
