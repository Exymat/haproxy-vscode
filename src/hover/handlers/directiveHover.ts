/** Provides hover docs for directives and their argument values. */
import { constraintMessages, cookieModifiers } from "../../language/optionConstraints";
import { lifecycleExtras } from "../lifecycle";
import * as vscode from "vscode";

import {
  argumentPosition,
  conditionalStartIndex,
  documentedEnumValueNames,
  findArgumentValue,
  getKeywordFromSchema,
} from "../../language/directiveUtils";
import { argumentGrammarKey, parseArgumentGrammar } from "../../language/argumentGrammar";
import { findKeywordByPrefix } from "../../language/languageData";
import { ResolvedLanguageKeyword, resolveLanguageKeyword } from "../../language/keywordVariant";
import { LineSemanticContext } from "../../parser/lineSemanticContext";
import { aclRefGroupApplies, findGroupItem } from "../helpers";
import {
  addContextExtra,
  addSectionExtra,
  escapeMarkdownText,
  formatParameterExtra,
  hoverMarkdown,
  matchingArgumentValueNames,
  signaturesBlock,
} from "../markdown";
import { HoverContext } from "../types";

function tryArgumentGrammarHover(hc: HoverContext): vscode.Hover | null {
  const { ctx, semantic, range, schema } = hc;
  const directive = semantic.directive;
  if (!directive.matched || ctx.tokenIndex <= directive.end) return null;
  if (!argumentGrammarKey(schema, directive.keyword)) return null;
  const parsed = parseArgumentGrammar(ctx.line, schema, directive.keyword, directive.end, {
    tokenIndex: ctx.tokenIndex,
    character: hc.position.character,
    prefix: unquotePrefix(ctx.token.text, hc.cursorOffset),
  });
  if (!parsed) return null;
  const capture = parsed.captures.find(
    (item) => ctx.tokenIndex >= item.startToken && ctx.tokenIndex < item.endToken,
  );
  const literal = ctx.token.text;
  const role = capture?.role ?? capture?.name ?? literal;
  const group = capture?.group ?? literal;
  const extras = [
    `**Directive:** ${directive.keyword}`,
    `**Group:** ${group}`,
    `**Operand:** ${role}`,
  ];
  if (group === "uri-lf" || capture?.valueKind === "log-format") extras.push("Log-format value");
  if (group === "uri") extras.push("Literal URI");
  return new vscode.Hover(
    hoverMarkdown(
      literal,
      "",
      `${directive.keyword} ${group}`,
      extras,
      semantic.resolvedLanguageKeyword?.docsUrl,
    ),
    range,
  );
}

function unquotePrefix(text: string, offset: number): string {
  return text.slice(0, Math.max(0, offset));
}

function tryArgumentValueHover(hc: HoverContext): vscode.Hover | null {
  const { ctx, range, semantic } = hc;
  const directive = semantic.directive;

  if (!directive.matched || ctx.tokenIndex <= directive.end) {
    return null;
  }
  if (isConditionToken(hc)) {
    return null;
  }

  const kw = semantic.resolvedLanguageKeyword;
  const argValue = findArgumentValue(kw?.arguments, ctx.token.text);
  const policy = hc.schema.validation_rules.option_constraints?.cookie;
  const extras: string[] = [];
  if (
    directive.keyword === "cookie" &&
    policy &&
    cookieModifiers(ctx.line.tokens, policy).some((use) => use.index === ctx.tokenIndex)
  ) {
    extras.push(...constraintMessages(policy, hc.tokenLower).map(escapeMarkdownText));
  }
  if (!argValue && !extras.length) return null;

  const forms = matchingArgumentValueNames(kw?.arguments, ctx.token.text);
  if (forms.length > 1) {
    extras.push("**Forms:**", signaturesBlock(forms));
  }
  if (kw) {
    extras.push(`**Directive:** ${escapeMarkdownText(kw.name)}`);
  }
  return new vscode.Hover(
    hoverMarkdown(
      argValue?.name ?? hc.tokenLower,
      "",
      argValue?.description ?? "",
      extras,
      kw?.docsUrl,
      kw?.examples,
    ),
    range,
  );
}

function argumentParamAt(
  kw: ResolvedLanguageKeyword,
  pos: number,
): NonNullable<ResolvedLanguageKeyword["arguments"]>[number] | undefined {
  const args = kw.arguments;
  if (!args?.length) {
    return undefined;
  }
  return args[Math.min(pos, args.length - 1)];
}

function isConditionToken(hc: HoverContext): boolean {
  const start = conditionalStartIndex(hc.ctx.line, hc.semantic.directive.end);
  return hc.ctx.tokenIndex > start;
}

function tryMatchedDirectiveHover(hc: HoverContext): vscode.Hover | null {
  const { ctx, semantic } = hc;
  const directive = semantic.directive;
  const kw = directive.matched ? semantic.resolvedLanguageKeyword : undefined;
  if (!kw) {
    return null;
  }
  if (isConditionToken(hc)) {
    return null;
  }
  if (ctx.tokenIndex > directive.end) {
    const pos = argumentPosition(ctx.tokenIndex, directive.end);
    const param = argumentParamAt(kw, pos);
    if (!param?.description) {
      return null;
    }
  }
  return buildDirectiveHover(hc, kw, directive, ctx.tokenIndex <= directive.end);
}

function tryPrefixDirectiveHover(hc: HoverContext): vscode.Hover | null {
  const { ctx, data, semantic } = hc;
  const directive = semantic.directive;
  const combined = ctx.line.tokens
    .slice(0, Math.min(ctx.tokenIndex + 1, 4))
    .map((t) => t.text)
    .join(" ");
  const kw = resolveLanguageKeyword(findKeywordByPrefix(data, combined), ctx.line.section);
  if (!kw) {
    return null;
  }
  if (isConditionToken(hc)) {
    return null;
  }
  if (ctx.tokenIndex > directive.end) {
    const pos = argumentPosition(ctx.tokenIndex, directive.end);
    const param = argumentParamAt(kw, pos);
    if (!param?.description) {
      return null;
    }
  }
  return buildDirectiveHover(hc, kw, directive, ctx.tokenIndex <= directive.end);
}

function tryGroupItemHover(hc: HoverContext): vscode.Hover | null {
  const { data, range } = hc;
  const group = findGroupItem(data, hc.tokenLower, (groupName) =>
    aclRefGroupApplies(hc, groupName),
  );
  if (!group) {
    return null;
  }
  return new vscode.Hover(
    hoverMarkdown(
      group.name,
      group.signature,
      group.description,
      [],
      group.docsUrl,
      group.examples,
    ),
    range,
  );
}

function buildDirectiveHover(
  hc: HoverContext,
  kw: ResolvedLanguageKeyword,
  directive: LineSemanticContext["directive"],
  onDirectiveToken: boolean,
): vscode.Hover {
  const { ctx, schema, range } = hc;
  const extras = lifecycleExtras(hc, "keywords", kw.name);
  addSectionExtra(extras, kw.sections);
  addContextExtra(extras, getKeywordFromSchema(schema, kw.name, ctx.line.section)?.contexts);

  if (onDirectiveToken) {
    const first = ctx.line.tokens[directive.start];
    const last = ctx.line.tokens[directive.end];
    const directiveRange = new vscode.Range(ctx.line.line, first.start, ctx.line.line, last.end);
    const schemaKw = getKeywordFromSchema(schema, kw.name, ctx.line.section);
    const documentedValues = documentedEnumValueNames(kw, schemaKw);
    if (documentedValues.length > 0) {
      extras.push(`**Values:** ${documentedValues.join(", ")}`);
    }
    if (kw.signatures.length > 1) {
      extras.unshift(signaturesBlock(kw.signatures));
      extras.unshift("**Forms:**");
      return new vscode.Hover(
        hoverMarkdown(kw.name, "", kw.description, extras, kw.docsUrl, kw.examples),
        directiveRange,
      );
    }
    return new vscode.Hover(
      hoverMarkdown(
        kw.name,
        kw.signatures[0] ?? kw.name,
        kw.description,
        extras,
        kw.docsUrl,
        kw.examples,
      ),
      directiveRange,
    );
  }

  const pos = argumentPosition(ctx.tokenIndex, directive.end);
  const param = argumentParamAt(kw, pos);
  if (param?.description) {
    extras.push(formatParameterExtra(param.parameter));
    extras.push(param.description);
  }

  return new vscode.Hover(
    hoverMarkdown(
      kw.name,
      kw.signatures[0] ?? kw.name,
      kw.description,
      extras,
      kw.docsUrl,
      kw.examples,
    ),
    range,
  );
}

const DIRECTIVE_HOVER_STRATEGIES: Array<(hc: HoverContext) => vscode.Hover | null> = [
  tryArgumentGrammarHover,
  tryArgumentValueHover,
  tryMatchedDirectiveHover,
  tryPrefixDirectiveHover,
  tryGroupItemHover,
];

export function tryDirectiveHover(hc: HoverContext): vscode.Hover | null {
  if (hc.ctx.tokenIndex === 0 && !hc.semantic.directive.matched) {
    const notes = lifecycleExtras(hc, "keywords", hc.tokenLower);
    if (notes.length)
      return new vscode.Hover(hoverMarkdown(hc.tokenLower, "", "", notes), hc.range);
  }
  for (const strategy of DIRECTIVE_HOVER_STRATEGIES) {
    const result = strategy(hc);
    if (result) {
      return result;
    }
  }
  return null;
}
