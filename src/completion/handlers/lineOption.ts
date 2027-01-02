/** Completes nested line-option names and their argument values. */
import {
  canAddOption,
  constraintMessages,
  effectiveOptions,
} from "../../language/optionConstraints";
import { inheritedUses } from "../../language/sectionDependencies";
import { getDocumentAnalysis } from "../../parser/documentAnalysis";
import { dependenciesAt } from "../../parser/inheritedSettings";
import { getWorkspaceSymbolIndex } from "../../symbolIndex";
import { withLifecycle } from "../lifecycle";
import * as vscode from "vscode";

import { argumentPosition, completionValuesForPosition } from "../../language/directiveUtils";
import { indexedGroupItems, indexedGroupItemsByName } from "../../language/languageDataIndexes";
import { lineOptionGroupForKind } from "../../schema/semantic";
import { resolveLineOptionSchemaKeyword } from "../../language/lineOptionKeyword";
import {
  collectLineOptions,
  resolveLineOptionStartIndex,
  resolveNestedLineOptionSpan,
} from "../../language/lineOptionSpan";
import { resolveLanguageKeyword } from "../../language/keywordVariant";
import { findStatementRule } from "../../schema/statementLayout";
import { CompletionContext } from "../types";
import { filterByPrefix, markdownDoc } from "../helpers";

function collectedOptions(cc: CompletionContext, group: string, start: number, inherits?: string) {
  const local = collectLineOptions(cc.schema, cc.ctx.line, group, cc.ctx.kind, start);
  if (!inherits || cc.local) return local;
  const defaults = dependenciesAt(
    cc.document.uri,
    getDocumentAnalysis(cc.document, cc.schema),
    cc.ctx.line.line,
    getWorkspaceSymbolIndex(cc.document),
  );
  return [...inheritedUses(defaults), ...local];
}

export function tryLineOptionCompletion(cc: CompletionContext): vscode.CompletionItem[] | null {
  const lineOptionGroup = lineOptionGroupForKind(cc.schema, cc.ctx.kind);
  if (!lineOptionGroup) {
    return null;
  }
  const lineOptionRule = findStatementRule(cc.schema, cc.ctx.line);
  const lineOptionStart = resolveLineOptionStartIndex(cc.schema, cc.ctx.line, lineOptionRule);
  if (lineOptionStart < 0 || cc.ctx.tokenIndex < lineOptionStart) {
    return [];
  }

  const active = resolveNestedLineOptionSpan(cc.schema, cc.ctx, lineOptionGroup, lineOptionStart);
  const policy =
    lineOptionRule && cc.schema.validation_rules.option_constraints?.[lineOptionRule.keyword];
  const enabled =
    policy &&
    effectiveOptions(
      policy,
      collectedOptions(cc, lineOptionGroup, lineOptionStart, policy.inherits_from),
      cc.ctx.tokenIndex,
    );
  if (active && cc.ctx.tokenIndex > active.optionIndex) {
    const schemaKw = resolveLineOptionSchemaKeyword(
      cc.schema,
      active.keyword,
      cc.ctx.kind,
      cc.ctx.line.section,
    );
    const langKw = resolveLanguageKeyword(cc.data.keywords[active.keyword], cc.ctx.line.section);
    const pos = argumentPosition(cc.ctx.tokenIndex, active.optionIndex);
    const values = completionValuesForPosition(
      schemaKw,
      langKw,
      pos,
      cc.ctx.line,
      active.optionIndex,
      active.keyword,
    );
    const inactive = policy?.inactive_values?.[active.keyword];
    const onlyInactive =
      policy && enabled && inactive && !canAddOption(policy, enabled, active.keyword);
    const valuesByName = new Map(values.map((v) => [v.name, v]));
    const complete = policy && schemaKw?.argument_model?.max_args === pos;
    if (!complete)
      return filterByPrefix(
        values.map((v) => v.name).filter((name) => !onlyInactive || name === inactive),
        cc.partial,
      ).map((name) => {
        const value = valuesByName.get(name);
        const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
        item.detail = active.keyword;
        const description = [value?.description, ...constraintMessages(policy, active.keyword)]
          .filter(Boolean)
          .join("\n\n");
        if (description) item.documentation = markdownDoc(description);
        return item;
      });
  }

  const optionsByName = indexedGroupItemsByName(cc.data, lineOptionGroup);
  return withLifecycle(
    cc,
    lineOptionGroup,
    filterByPrefix(
      indexedGroupItems(cc.data, lineOptionGroup)
        .map((g) => g.name)
        .filter((name) => !policy || !enabled || canAddOption(policy, enabled, name)),
      cc.partial,
    ).map((name) => {
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
      const group = optionsByName.get(name);
      item.detail = cc.ctx.kind;
      if (group?.description || group?.examples?.length) {
        item.documentation = markdownDoc(group.description, group.docsUrl, group.examples);
      }
      return item;
    }),
  );
}
