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
import { getDocumentAnalysis } from "../../parser/documentAnalysis";
import { CompletionContext } from "../types";
import { completionSemanticContext, filterByPrefix, markdownDoc } from "../helpers";

const METHOD_SUGGESTIONS = ["GET", "HEAD", "POST", "PUT", "DELETE"];
const HEADER_SUGGESTIONS = ["Host", "Accept", "Content-Type", "User-Agent"];
const OK_STATUS_SUGGESTIONS = ["L7OK", "L7OKC", "L6OK", "L4OK"];
const ERROR_STATUS_SUGGESTIONS = ["L7OKC", "L7RSP", "L7STS", "L6RSP", "L4CON"];
const TOUT_STATUS_SUGGESTIONS = ["L7TOUT", "L6TOUT", "L4TOUT"];
const HDR_MATCH_SUGGESTIONS = ["str", "beg", "end", "sub", "reg"];

function typedPrefix(cc: CompletionContext): string {
  const token = cc.ctx.token;
  if (token && cc.position.character >= token.start && cc.position.character <= token.end) {
    return token.text.slice(0, cc.position.character - token.start);
  }
  return cc.partial;
}

function grammarValueSuggestions(
  parsed: NonNullable<ReturnType<typeof parseArgumentGrammar>>,
): string[] {
  const value = grammarActiveValue(parsed);
  const logFormatField = parsed.active?.group === "name-lf" || parsed.active?.group === "value-lf";
  if (value?.role === "http-method") return METHOD_SUGGESTIONS;
  if (value?.role === "header-name" || value?.valueKind === "header-name")
    return HEADER_SUGGESTIONS;
  if (value?.role === "ok-status") return OK_STATUS_SUGGESTIONS;
  if (value?.role === "error-status") return ERROR_STATUS_SUGGESTIONS;
  if (value?.role === "tout-status") return TOUT_STATUS_SUGGESTIONS;
  if (value?.role === "hdr-match")
    return HDR_MATCH_SUGGESTIONS.filter((method) => !(logFormatField && method === "reg"));
  return [];
}

function grammarCompletionItems(
  cc: CompletionContext,
  keyword: string,
  directiveEnd: number,
): vscode.CompletionItem[] | null {
  if (!argumentGrammarKey(cc.schema, keyword)) return null;
  const cached = cc.local
    ? undefined
    : getDocumentAnalysis(cc.document, cc.schema).getLineAnalysis(cc.ctx.line).argumentGrammar;
  const parsed = parseArgumentGrammar(
    cc.ctx.line,
    cc.schema,
    keyword,
    directiveEnd,
    {
      tokenIndex: cc.ctx.tokenIndex,
      character: cc.position.character,
      prefix: typedPrefix(cc),
    },
    undefined,
    cached,
  );
  if (!parsed) return null;
  const token = cc.ctx.token;
  const typed = typedPrefix(cc);
  const bang = /^!*/.exec(typed)![0];
  const prefix = typed.slice(bang.length);
  const literals = filterByPrefix(grammarExpectedLiterals(parsed), prefix).map(
    (name) => bang + name,
  );
  const names = [...literals, ...filterByPrefix(grammarValueSuggestions(parsed), prefix)];
  return names.map((name) => {
    const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
    item.detail = keyword;
    if (bang && token) {
      item.insertText = name;
      item.range = new vscode.Range(cc.position.line, token.start, cc.position.line, token.end);
    }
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
