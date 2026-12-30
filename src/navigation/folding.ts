/** Provides folding ranges for HAProxy configuration sections. */
import * as vscode from "vscode";

import { getLoadedBundleForUri } from "../extension/extensionBundle";
import { getParsedDocument } from "../parser/parseCache";
import { sectionHeaderSet } from "../schema/layout";
import { HaproxySchema } from "../schema/types";
import { buildSectionFoldRanges, getSectionOutline, largeFileOutline } from "./sectionOutline";

export function provideFoldingRanges(
  document: vscode.TextDocument,
  schema?: HaproxySchema,
  maxLines = Infinity,
): vscode.FoldingRange[] {
  const bundle = getLoadedBundleForUri(document.uri);
  const effectiveSchema = schema ?? bundle?.schema;
  const headers = effectiveSchema ? sectionHeaderSet(effectiveSchema) : undefined;
  const sections =
    headers && document.lineCount > maxLines
      ? largeFileOutline(document, headers)
      : getSectionOutline(document, getParsedDocument(document, { sectionHeaders: headers }));
  return buildSectionFoldRanges(sections).map(
    (range) =>
      new vscode.FoldingRange(range.startLine, range.endLine, vscode.FoldingRangeKind.Region),
  );
}
