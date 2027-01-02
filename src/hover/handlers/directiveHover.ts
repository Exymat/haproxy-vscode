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
import { actionGrammar } from "../../language/actionGrammar";
import { argumentGrammarKey, parseArgumentGrammar } from "../../language/argumentGrammar";
import { findKeywordByPrefix } from "../../language/languageData";
import { ResolvedLanguageKeyword, resolveLanguageKeyword } from "../../language/keywordVariant";
import { LineSemanticContext } from "../../parser/lineSemanticContext";
import { getDocumentAnalysis } from "../../parser/documentAnalysis";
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

function cachedGrammarHoverParse(hc: HoverContext) {
  const { ctx, semantic, schema } = hc;
  const cached =
    hc.maxSymbolLines !== undefined && hc.document.lineCount > hc.maxSymbolLines
      ? undefined
      : getDocumentAnalysis(hc.document, schema).getLineAnalysis(ctx.line).argumentGrammar;
  return parseArgumentGrammar(
    ctx.line,
    schema,
    semantic.directive.keyword,
    semantic.directive.end,
    {
      tokenIndex: ctx.tokenIndex,
      character: hc.position.character,
      prefix: unquotePrefix(ctx.token.text, hc.cursorOffset),
    },
    undefined,
    cached,
  );
}

function actionArgumentHover(hc: HoverContext) {
  const { ctx, schema, range } = hc;
  const action = actionGrammar(ctx.line, schema);
  if (
    action &&
    ctx.tokenIndex >= action.start &&
    ctx.tokenIndex < (action.conditionStart ?? ctx.line.tokens.length)
  ) {
    const capture = action.captures.find((c) => c.token === ctx.tokenIndex);
    const group = action.groups?.find((g) => g.startToken === ctx.tokenIndex);
    if (capture || group) {
      const label = capture?.group || group?.literal;
      const title = label ? action.key + " " + label : action.key;
      const notes = capture
        ? [
            "**Operand:** " + escapeMarkdownText(capture.name),
            "**Type:** " + escapeMarkdownText(capture.valueKind!),
          ]
        : [];
      if (capture?.group === "hdr") notes.push("Header " + (capture.occurrence + 1));
      return new vscode.Hover(
        hoverMarkdown(escapeMarkdownText(ctx.token.text), "", title, notes),
        range,
      );
    }
  }
}

export function tryArgumentGrammarHover(hc: HoverContext): vscode.Hover | null {
  const { ctx, semantic, range, schema } = hc;
  const directive = semantic.directive;
  if (!directive.matched || ctx.tokenIndex <= directive.end) return null;
  const actionHover = actionArgumentHover(hc);
  if (actionHover) return actionHover;
  if (!argumentGrammarKey(schema, directive.keyword)) return null;
  const parsed = cachedGrammarHoverParse(hc);
  if (!parsed) return null;
  const capture = parsed.captures.find(
    (item) => ctx.tokenIndex >= item.startToken && ctx.tokenIndex < item.endToken,
  );
  const groupInfo = parsed.groups?.find(
    (item) => ctx.tokenIndex >= item.startToken && ctx.tokenIndex < item.endToken,
  );
  const literal = ctx.token.text;
  const extras = grammarHoverExtras(directive.keyword, parsed, literal, capture, groupInfo);
  const group = capture?.group ?? groupInfo?.literal ?? parsed.active?.group ?? directive.keyword;
  return new vscode.Hover(
    hoverMarkdown(
      escapeMarkdownText(literal),
      "",
      `${directive.keyword} ${group}`,
      extras,
      semantic.resolvedLanguageKeyword?.docsUrl,
    ),
    range,
  );
}

function grammarHoverExtras(
  keyword: string,
  parsed: NonNullable<ReturnType<typeof parseArgumentGrammar>>,
  literal: string,
  capture: { role?: string; name?: string; valueKind?: string; group?: string } | undefined,
  groupInfo: { literal: string; parent?: string } | undefined,
): string[] {
  const role = capture?.role ?? capture?.name ?? (groupInfo ? "introducer" : literal);
  const group = capture?.group ?? groupInfo?.literal ?? parsed.active?.group ?? keyword;
  const parent = groupInfo?.parent ?? parsed.groups?.find((item) => item.literal === group)?.parent;
  return [
    `**Directive:** ${escapeMarkdownText(keyword)}`,
    `**Group:** ${escapeMarkdownText(parent ? `${parent} ${group}` : group)}`,
    `**Operand:** ${escapeMarkdownText(role)}`,
    ...grammarHoverRoleNotes(group, capture),
  ];
}

function grammarHoverRoleNotes(
  group: string,
  capture: { role?: string; name?: string; valueKind?: string } | undefined,
): string[] {
  const notes: string[] = [];
  const roleNotes: Record<string, string> = {
    "hdr-match": "Match method",
    "http-method": "HTTP method",
    uri: "Literal URI",
    "status-list": "Status list",
  };
  if (capture?.role && roleNotes[capture.role]) notes.push(roleNotes[capture.role]);
  notes.push(...grammarHoverGroupNotes(group, capture));
  return [...new Set(notes)];
}

function grammarHoverGroupNotes(
  group: string,
  capture: { role?: string; name?: string; valueKind?: string } | undefined,
): string[] {
  const notes: string[] = [];
  if (capture?.valueKind === "log-format" || group.endsWith("-lf")) notes.push("Log-format value");
  notes.push(...grammarHoverLiteralNotes(group, capture));
  if (capture?.name === "name" || capture?.valueKind === "header-name") notes.push("Header name");
  if (capture?.name === "fmt" || capture?.name === "value") notes.push("Header value");
  if (group === "rstatus" || group === "rstring" || capture?.valueKind === "regex")
    notes.push("Regex pattern");
  if (group === "string") notes.push("Literal string data");
  return notes;
}

function grammarHoverLiteralNotes(group: string, capture: { role?: string } | undefined): string[] {
  const notes: string[] = [];
  if (group === "uri") notes.push("Literal URI");
  if (group === "body" || capture?.role === "body") notes.push("Literal body");
  return notes;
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
