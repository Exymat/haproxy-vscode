/** Provides HAProxy hover content by building context and running handlers. */
import * as vscode from "vscode";

import { localCursorLine } from "../parser/localContext";
import { contextForLine } from "../parser/documentContext";
import { semanticForContext, getLineSemanticContext } from "../parser/lineSemanticContext";
import { getDocumentAnalysis } from "../parser/documentAnalysis";
import { HaproxyLanguageData } from "../language/languageData";
import { HaproxySchema } from "../schema/types";
import {
  isUnparenthesizedRuntimeVariableKeyword,
  tokenMayContainRuntimeVariables,
} from "../core/runtimeVariables";
import { findSiteAtPosition, getSymbolIndex } from "../symbolIndex";
import { tryAclRefHover } from "./handlers/aclRefHover";
import { tryActionHover } from "./handlers/actionHover";
import { tryConditionalHover } from "./handlers/conditionalHover";
import { tryArgumentGrammarHover, tryDirectiveHover } from "./handlers/directiveHover";
import { tryExpressionHover } from "./handlers/expressionHover";
import { tryInheritedSettingsHover } from "./handlers/inheritedSettingsHover";
import { tryLogFormatHover } from "./handlers/logFormatHover";
import { tryLineOptionHover } from "./handlers/lineOptionHover";
import { tryOptionHover } from "./handlers/optionHover";
import { trySymbolHover } from "./handlers/symbolHover";
import { unquoteConfigToken } from "../parser/tokenUtils";
import { DocumentContextWithToken, HoverContext } from "./types";

export function provideHover(
  document: vscode.TextDocument,
  position: vscode.Position,
  data: HaproxyLanguageData,
  schema: HaproxySchema,
  maxSymbolLines?: number,
): vscode.Hover | null {
  const local = maxSymbolLines !== undefined && document.lineCount > maxSymbolLines;
  const analysis = local ? undefined : getDocumentAnalysis(document, schema);
  const line = analysis
    ? analysis.parsed[position.line]
    : localCursorLine(document, position.line, schema);
  const conditionalHover = tryConditionalHover(line?.tokens[0], position, data);
  if (conditionalHover) {
    return conditionalHover;
  }
  const inheritanceHover = analysis && tryInheritedSettingsHover(document, position, analysis);
  if (inheritanceHover) {
    return inheritanceHover;
  }
  const localContext = local && contextForLine(document, position, schema, line);
  const semantic = analysis
    ? getLineSemanticContext(document, position, schema, data, analysis)
    : localContext
      ? semanticForContext(document, position, schema, data, localContext)
      : null;
  const ctx = semantic?.ctx;
  if (!ctx || !ctx.token) {
    return null;
  }

  let resolvedIndex: ReturnType<typeof getSymbolIndex> | undefined;
  const ensureSymbolIndex = (): ReturnType<typeof getSymbolIndex> => {
    if (resolvedIndex === undefined) {
      resolvedIndex = getSymbolIndex(document, schema, maxSymbolLines ?? document.lineCount);
    }
    return resolvedIndex;
  };
  const hc: HoverContext = {
    document,
    position,
    data,
    schema,
    semantic,
    ctx: ctx as DocumentContextWithToken,
    range: new vscode.Range(ctx.line.line, ctx.token.start, ctx.line.line, ctx.token.end),
    cursorOffset: position.character - ctx.token.start,
    tokenLower: unquoteConfigToken(ctx.token.text).toLowerCase(),
    analyzed: semantic.analyzed,
    maxSymbolLines,
    get symbolIndex() {
      return ensureSymbolIndex();
    },
  };

  if (hoverTokenMayBeVariable(ctx.token.text)) {
    const index = ensureSymbolIndex();
    if (index) {
      const site = findSiteAtPosition(index, position);
      if (site?.kind === "variable") {
        return trySymbolHover(hc);
      }
    }
  }

  return hoverFromHandlers(
    hc,
    semantic.directive.matched && ctx.tokenIndex <= semantic.directive.end,
  );
}

function hoverFromHandlers(hc: HoverContext, onDirectiveKeyword: boolean): vscode.Hover | null {
  return (
    tryOptionHover(hc) ??
    tryLineOptionHover(hc) ??
    tryLogFormatHover(hc) ??
    tryExpressionHover(hc) ??
    (onDirectiveKeyword ? null : trySymbolHover(hc)) ??
    tryArgumentGrammarHover(hc) ??
    tryActionHover(hc) ??
    tryAclRefHover(hc) ??
    tryDirectiveHover(hc) ??
    (onDirectiveKeyword ? trySymbolHover(hc) : null)
  );
}

function hoverTokenMayBeVariable(text: string): boolean {
  return (
    tokenMayContainRuntimeVariables(text) ||
    isUnparenthesizedRuntimeVariableKeyword(text) ||
    /^(?:proc|sess|txn|req|res|check)\./i.test(text)
  );
}
