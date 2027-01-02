/** Completes values for positional directive arguments. */
import * as vscode from "vscode";

import {
  canAddOption,
  constraintMessages,
  cookieModifiers,
  effectiveOptions,
} from "../../language/optionConstraints";
import { completionValuesForPosition, findArgumentValue } from "../../language/directiveUtils";
import {
  argumentGrammarKey,
  grammarActiveValue,
  grammarExpectedLiterals,
  parseArgumentGrammar,
} from "../../language/argumentGrammar";
import { directiveArgumentPosition } from "../../parser/lineSemanticContext";
import { CompletionContext } from "../types";
import { completionSemanticContext, filterByPrefix, markdownDoc } from "../helpers";

const METHOD_SUGGESTIONS = ["GET", "HEAD", "POST", "PUT", "DELETE"];
const HEADER_SUGGESTIONS = ["Host", "Accept", "Content-Type", "User-Agent"];
const OK_STATUS_SUGGESTIONS = ["L7OK", "L7OKC", "L6OK", "L4OK"];
const ERROR_STATUS_SUGGESTIONS = ["L7OKC", "L7RSP", "L7STS", "L6RSP", "L4CON"];
const TOUT_STATUS_SUGGESTIONS = ["L7TOUT", "L6TOUT", "L4TOUT"];
const HDR_MATCH_SUGGESTIONS = ["str", "beg", "end", "sub", "reg"];

function grammarCompletionItems(
  cc: CompletionContext,
  keyword: string,
  directiveEnd: number,
): vscode.CompletionItem[] | null {
  if (!argumentGrammarKey(cc.schema, keyword)) return null;
  const parsed = parseArgumentGrammar(cc.ctx.line, cc.schema, keyword, directiveEnd, {
    tokenIndex: cc.ctx.tokenIndex,
    character: cc.position.character,
    prefix: cc.partial,
  });
  if (!parsed) return null;
  const literals = filterByPrefix(grammarExpectedLiterals(parsed), cc.partial);
  const value = grammarActiveValue(parsed);
  const suggestions =
    value?.role === "http-method"
      ? METHOD_SUGGESTIONS
      : value?.role === "header-name" || value?.valueKind === "header-name"
        ? HEADER_SUGGESTIONS
        : value?.role === "ok-status"
          ? OK_STATUS_SUGGESTIONS
          : value?.role === "error-status"
            ? ERROR_STATUS_SUGGESTIONS
            : value?.role === "tout-status"
              ? TOUT_STATUS_SUGGESTIONS
              : value?.role === "hdr-match"
                ? HDR_MATCH_SUGGESTIONS
                : [];
  const names = [...literals, ...filterByPrefix(suggestions, cc.partial)];
  return names.map((name) => {
    const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
    item.detail = keyword;
    return item;
  });
}

export function tryDirectiveArgumentCompletion(
  cc: CompletionContext,
): vscode.CompletionItem[] | null {
  if (cc.ctx.kind !== "directive-argument") {
    return null;
  }
  const semantic = completionSemanticContext(cc);
  if (!semantic) {
    return [];
  }
  const directive = semantic.directive;
  if (!directive.matched) {
    return [];
  }
  const grammarItems = grammarCompletionItems(cc, directive.keyword, directive.end);
  if (grammarItems !== null) {
    return grammarItems;
  }
  const kw = semantic.resolvedLanguageKeyword;
  const schemaKw = semantic.resolvedSchemaKeyword;
  const pos = directiveArgumentPosition(semantic);
  const policy = cc.schema.validation_rules.option_constraints?.cookie;
  if (directive.keyword === "cookie" && policy && cc.ctx.tokenIndex >= 2) {
    const uses = cookieModifiers(cc.ctx.line.tokens, policy);
    if (
      uses.some(
        (use) => use.index + 1 === cc.ctx.tokenIndex && policy.value_options?.includes(use.name),
      )
    )
      return [];
    const active = effectiveOptions(policy, uses, cc.ctx.tokenIndex);
    const modes = cc.schema.validation_rules.special_argument_rules?.cookie?.modes ?? [];
    return filterByPrefix(modes, cc.partial)
      .filter((name) => canAddOption(policy, active, name))
      .map((name) => {
        const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
        item.detail = "cookie";
        const description = findArgumentValue(kw?.arguments, name)?.description;
        item.documentation = markdownDoc(
          [description, ...constraintMessages(policy, name)].filter(Boolean).join("\n\n"),
          kw?.docsUrl,
        );
        return item;
      });
  }
  const values = completionValuesForPosition(
    schemaKw,
    kw,
    pos,
    cc.ctx.line,
    directive.end,
    directive.keyword,
  );
  const valuesByName = new Map(values.map((v) => [v.name, v]));
  return filterByPrefix(
    values.map((v) => v.name),
    cc.partial,
  ).map((name) => {
    const value = valuesByName.get(name);
    const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
    item.detail = kw?.name ?? "argument";
    if (value?.description) {
      item.documentation = markdownDoc(value.description, kw?.docsUrl);
    }
    return item;
  });
}
