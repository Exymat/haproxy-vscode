/** Bounded cursor analysis for documents above the symbol limit. */
import type * as vscode from "vscode";
import { initialParseState, parseLine } from "./index";
import { headerBefore } from "./sectionOutline";
import { sectionHeaderSet } from "../schema/layout";
import type { HaproxySchema } from "../schema/types";

export const LOCAL_LINE_LIMIT = 8192;
const LOOKBACK_LINES = 128;
const LOOKBACK_CHARS = 32768;

export function localCursorLine(
  document: vscode.TextDocument,
  line: number,
  schema: HaproxySchema,
) {
  if (line < 0 || line >= document.lineCount) return undefined;
  const text = document.lineAt(line).text;
  if (text.length > LOCAL_LINE_LIMIT) return undefined;

  const options = { sectionHeaders: sectionHeaderSet(schema) };
  const initial = initialParseState();
  const current = parseLine(text, line, initial, options).parsed;
  if (current.isSectionHeader) return current;

  // Never guess a section across a conditional boundary or a truncated line.
  let remaining = LOOKBACK_CHARS;
  let i = line - 1;
  for (; i >= Math.max(0, line - LOOKBACK_LINES); i--) {
    const previous = document.lineAt(i).text;
    remaining -= previous.length;
    if (remaining < 0 || previous.length > LOCAL_LINE_LIMIT) break;
    if (/^\s*\.(?:if|elif|else|endif)\b/i.test(previous)) return current;
    const first = /^\s*([^\s#]+)/.exec(previous)?.[1];
    if (!first || !options.sectionHeaders.has(first.toLowerCase())) continue;
    const header = parseLine(previous, i, initial, options);
    if (header.parsed.isSectionHeader)
      return parseLine(text, line, header.nextState, options).parsed;
  }
  if (i < 0) return current;
  const header = headerBefore(document, options.sectionHeaders, line);
  if (!header) return current;
  return { ...current, section: header.section, anonymousDefaults: header.anonymousDefaults };
}
