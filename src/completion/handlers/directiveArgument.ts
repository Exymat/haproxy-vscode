/** Completes values for positional directive arguments. */
import * as vscode from "vscode";

import {
  canAddOption,
  constraintMessages,
  cookieModifiers,
  effectiveOptions,
} from "../../language/optionConstraints";
import { completionValuesForPosition, findArgumentValue } from "../../language/directiveUtils";
import { directiveArgumentPosition } from "../../parser/lineSemanticContext";
import { CompletionContext } from "../types";
import { completionSemanticContext, filterByPrefix, markdownDoc } from "../helpers";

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
