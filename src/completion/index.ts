/** Provides HAProxy completion items by building context and running handlers. */
import * as vscode from "vscode";

import { localCursorLine } from "../parser/localContext";
import { contextForLine, getDocumentContext } from "../parser/documentContext";
import { HaproxyLanguageData } from "../language/languageData";
import { HaproxySchema } from "../schema/types";
import { runCompletionHandlers } from "./registry";
import { CompletionContext } from "./types";

export { groupItems, keywordsForSection } from "../language/languageDataIndexes";

export function provideCompletionItems(
  document: vscode.TextDocument,
  position: vscode.Position,
  data: HaproxyLanguageData,
  schema: HaproxySchema,
  maxSymbolLines = Number.POSITIVE_INFINITY,
  cancellation?: vscode.CancellationToken,
): Promise<vscode.CompletionItem[]> {
  if (cancellation?.isCancellationRequested) return Promise.resolve([]);
  const local = document.lineCount > maxSymbolLines;
  const ctx = local
    ? contextForLine(document, position, schema, localCursorLine(document, position.line, schema))
    : getDocumentContext(document, position, schema);
  if (!ctx) {
    return Promise.resolve([]);
  }

  const wordRange = document.getWordRangeAtPosition(position, /[a-zA-Z0-9_.-]+/);
  const partial = wordRange ? document.getText(wordRange) : "";

  const cc: CompletionContext = {
    document,
    position,
    data,
    schema,
    ctx,
    partial,
    local,
    cancellation,
  };

  return runCompletionHandlers(cc, { maxSymbolLines });
}
