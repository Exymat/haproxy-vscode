/** Provides hover docs for `.if` / `.elif` / `.else` / `.endif` conditionals. */
import * as vscode from "vscode";

import {
  conditionalBlocksDocsUrl,
  lookupConditionalDirective,
} from "../../parser/conditionalDirectives";
import { hoverMarkdown } from "../markdown";
import { HaproxyLanguageData } from "../../language/languageData";
import { ParsedToken } from "../../parser";

export function tryConditionalHover(
  token: ParsedToken | undefined,
  position: vscode.Position,
  data: HaproxyLanguageData,
): vscode.Hover | null {
  if (!token || position.character < token.start || position.character > token.end) {
    return null;
  }
  const conditional = lookupConditionalDirective(data, token.text);
  if (!conditional) {
    return null;
  }

  const version = data.version;
  return new vscode.Hover(
    hoverMarkdown(
      conditional.name,
      conditional.signature,
      conditional.description,
      [],
      conditionalBlocksDocsUrl(data, version),
    ),
    new vscode.Range(position.line, token.start, position.line, token.end),
  );
}
