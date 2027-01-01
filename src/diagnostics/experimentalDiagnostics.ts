/** Requires expose-experimental-directives before experimental keywords. */

import * as vscode from "vscode";

import { indexLifecycle } from "../language/lifecycle";
import { makeDiagnostic, makeLineDiagnostic } from "./diagnosticUtils";
import { versionInRange } from "./haproxyVersion";
import { supportsFeature, UNUSED_EXPERIMENTAL_FLAG_VERSIONS } from "./versioned/compatibility";
import { exposureLines } from "./deprecatedUtils";
import { DiagnosticContext, LineDiagnosticMemo } from "./diagnosticContext";
import { ParsedLine } from "../parser";
import { HaproxyLanguageData } from "../language/languageData";
import { HaproxySchema } from "../schema/types";
import { resolveActionTokenIndex, findStatementRule } from "../schema/statementLayout";
import { normalizeActionName } from "../parser/tokenUtils";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../parser/conditionalDirectives";

export const EXPERIMENTAL_CODE = "experimental-keyword";
export const UNUSED_EXPERIMENTAL_FLAG_CODE = "unused-experimental-directives";

const EXPERIMENTAL_SIGNATURE = /\[?\s*experimental\s*\]?/i;
const EXPOSE_MARK = /expose-experimental-directives/i;

export interface ExperimentalIndex {
  keywords: Set<string>;
  actions: Set<string>;
  bindOptions: Set<string>;
  serverOptions: Set<string>;
}

const indexCache = new WeakMap<
  HaproxySchema,
  Map<HaproxyLanguageData | undefined, ExperimentalIndex>
>();

const FLAG_KEYWORDS = new Set(["expose-experimental-directives", "expose-deprecated-directives"]);

function textLooksExperimental(texts: Array<string | undefined>): boolean {
  return texts.some((text) => {
    if (!text) {
      return false;
    }
    return (
      EXPERIMENTAL_SIGNATURE.test(text) || (EXPOSE_MARK.test(text) && /experimental/i.test(text))
    );
  });
}

function addIfExperimental(
  target: Set<string>,
  name: string,
  texts: Array<string | undefined>,
): void {
  const lower = name.toLowerCase();
  if (FLAG_KEYWORDS.has(lower)) {
    return;
  }
  if (textLooksExperimental(texts)) {
    target.add(lower);
  }
}

function collectExperimentalIndex(
  schema: HaproxySchema,
  languageData?: HaproxyLanguageData,
): ExperimentalIndex {
  const keywords = new Set<string>();
  const actions = new Set<string>();
  const bindOptions = new Set<string>();
  const serverOptions = new Set<string>();
  if (
    indexLifecycle(
      schema,
      { keywords, actions, bind_options: bindOptions, server_options: serverOptions },
      (info) =>
        !!info.required_flags?.includes("expose-experimental-directives") &&
        versionInRange(schema.version, {
          from: info.experimental_since,
          before: info.stable_since,
        }),
    )
  ) {
    return { keywords, actions, bindOptions, serverOptions };
  }
  keywords.add("force-cfg-parser-pause");
  keywords.add("tune.fd.edge-triggered");
  actions.add("normalize-uri");

  for (const [name, keyword] of Object.entries(schema.keywords)) {
    addIfExperimental(keywords, name, [
      ...(keyword.signatures ?? []),
      ...(keyword.variants ?? []).flatMap((variant) => variant.signatures ?? []),
    ]);
  }

  if (languageData) {
    for (const [name, keyword] of Object.entries(languageData.keywords)) {
      addIfExperimental(keywords, name, [
        keyword.description,
        ...(keyword.signatures ?? []),
        ...(keyword.variants ?? []).flatMap((variant) => [
          variant.description,
          ...(variant.signatures ?? []),
        ]),
      ]);
    }
    for (const [groupName, items] of Object.entries(languageData.groups)) {
      for (const item of items ?? []) {
        // These manuals discuss experimental values alongside stable protocols.
        if (/bind|server/.test(groupName) && /^(?:proto|alpn)$/.test(item.name)) {
          continue;
        }
        const texts = [item.signature, item.description];
        if (groupName.includes("bind")) {
          addIfExperimental(bindOptions, item.name, texts);
        } else if (groupName.includes("server")) {
          addIfExperimental(serverOptions, item.name, texts);
        } else if (groupName.includes("action") || groupName.includes("request")) {
          addIfExperimental(actions, item.name.split(/\s+/)[0] ?? item.name, texts);
        }
      }
    }
  }

  if (supportsFeature(schema.version, "experimental-acme")) {
    keywords.add("acme");
  }

  return { keywords, actions, bindOptions, serverOptions };
}

export function buildExperimentalIndex(
  schema: HaproxySchema,
  languageData?: HaproxyLanguageData,
): ExperimentalIndex {
  let perSchema = indexCache.get(schema);
  if (!perSchema) {
    perSchema = new Map();
    indexCache.set(schema, perSchema);
  }
  const cached = perSchema.get(languageData);
  if (cached) {
    return cached;
  }
  const index = collectExperimentalIndex(schema, languageData);
  perSchema.set(languageData, index);
  return index;
}

function exposeExperimentalBefore(parsed: ParsedLine[], lineNo: number): boolean {
  const flagLine = exposureLines(parsed).experimentalFlagLine;
  return flagLine >= 0 && flagLine < lineNo;
}

function experimentalAddressPrefix(
  token: string,
  schema: HaproxySchema,
  onServer: boolean,
): string | null {
  const lower = token.toLowerCase();
  if (supportsFeature(schema.version, "experimental-rhttp") && lower.startsWith("rhttp@")) {
    return "rhttp@";
  }
  if (
    onServer &&
    supportsFeature(schema.version, "experimental-quic-server") &&
    (lower.startsWith("quic4@") || lower.startsWith("quic6@"))
  ) {
    return lower.startsWith("quic4@") ? "quic4@" : "quic6@";
  }
  return null;
}

function experimentalActionUse(
  schema: HaproxySchema,
  line: ParsedLine,
  memo: LineDiagnosticMemo | undefined,
  index: ExperimentalIndex,
): { tokenIndex: number; name: string } | null {
  const rule = memo ? memo.statementRule : findStatementRule(schema, line);
  const actionIdx = resolveActionTokenIndex(rule, line);
  if (actionIdx === null) return null;
  const action = normalizeActionName(line.tokens[actionIdx].text);
  return index.actions.has(action) ? { tokenIndex: actionIdx, name: action } : null;
}

function usesExperimentalMux(line: ParsedLine, i: number, schema: HaproxySchema): boolean {
  return (
    line.tokens[i].text.toLowerCase() === "proto" &&
    line.tokens[i + 1]?.text === "qmux" &&
    supportsFeature(schema.version, "experimental-qmux")
  );
}

function experimentalBindUse(
  line: ParsedLine,
  schema: HaproxySchema,
  index: ExperimentalIndex,
): { tokenIndex: number; name: string } | null {
  const address = line.tokens[1]?.text ?? "";
  if (experimentalAddressPrefix(address, schema, false) === "rhttp@") {
    return { tokenIndex: 1, name: "rhttp@" };
  }
  for (let i = 2; i < line.tokens.length; i += 1) {
    const option = line.tokens[i].text.toLowerCase();
    if (usesExperimentalMux(line, i, schema) || index.bindOptions.has(option)) {
      return { tokenIndex: i, name: option };
    }
  }
  return null;
}

function experimentalServerUse(
  line: ParsedLine,
  schema: HaproxySchema,
  index: ExperimentalIndex,
): { tokenIndex: number; name: string } | null {
  const rawKeyword = line.tokens[0].text.toLowerCase();
  const addressIndex = rawKeyword === "server-template" ? 3 : rawKeyword === "server" ? 2 : -1;
  if (addressIndex >= 0 && line.tokens[addressIndex]) {
    const prefix = experimentalAddressPrefix(line.tokens[addressIndex].text, schema, true);
    if (prefix) {
      return { tokenIndex: addressIndex, name: prefix };
    }
  }
  const optionStart = rawKeyword === "server-template" ? 4 : rawKeyword === "server" ? 3 : 1;
  for (let i = optionStart; i < line.tokens.length; i += 1) {
    const option = line.tokens[i].text.toLowerCase();
    if (usesExperimentalMux(line, i, schema) || index.serverOptions.has(option)) {
      return { tokenIndex: i, name: option };
    }
  }
  return null;
}

export function lineUsesExperimental(
  line: ParsedLine,
  schema: HaproxySchema,
  memo: LineDiagnosticMemo | undefined,
  index: ExperimentalIndex,
): { tokenIndex: number; name: string } | null {
  if (line.tokens.length === 0) {
    return null;
  }

  if (line.isSectionHeader) {
    const section = line.tokens[0].text.toLowerCase();
    return index.keywords.has(section) ? { tokenIndex: 0, name: section } : null;
  }

  const rawKeyword = line.tokens[0].text.toLowerCase();
  if (FLAG_KEYWORDS.has(rawKeyword)) {
    return null;
  }
  const keyword = (
    memo?.directiveMatch.matched ? memo.directiveMatch.keyword : rawKeyword
  ).toLowerCase();
  if (index.keywords.has(keyword) || index.keywords.has(rawKeyword)) {
    return { tokenIndex: 0, name: index.keywords.has(keyword) ? keyword : rawKeyword };
  }

  const actionUse = experimentalActionUse(schema, line, memo, index);
  if (actionUse) {
    return actionUse;
  }
  if (rawKeyword === "bind") {
    return experimentalBindUse(line, schema, index);
  }
  if (
    rawKeyword === "server" ||
    rawKeyword === "server-template" ||
    rawKeyword === "default-server"
  ) {
    return experimentalServerUse(line, schema, index);
  }
  return null;
}

export function experimentalDiagnostics(
  ctx: DiagnosticContext,
  line: ParsedLine,
  memo: LineDiagnosticMemo | undefined,
): vscode.Diagnostic[] {
  const index = buildExperimentalIndex(ctx.schema, ctx.languageData);
  const used = lineUsesExperimental(line, ctx.schema, memo, index);
  if (!used) {
    return [];
  }
  if (exposeExperimentalBefore(ctx.parsed, line.line)) {
    return [];
  }
  return [
    makeLineDiagnostic(
      line,
      used.tokenIndex,
      `'${used.name}' is experimental and requires 'expose-experimental-directives' in the 'global' section before this directive.`,
      EXPERIMENTAL_CODE,
      vscode.DiagnosticSeverity.Error,
    ),
  ];
}

export function unusedExperimentalFlagDiagnostics(
  parsed: ParsedLine[],
  schema: HaproxySchema,
  languageData?: HaproxyLanguageData,
): vscode.Diagnostic[] {
  if (!versionInRange(schema.version, UNUSED_EXPERIMENTAL_FLAG_VERSIONS)) {
    return [];
  }
  const branches = conditionalBranchInfoForDocument(parsed);
  const flagIndex = exposureLines(parsed).experimentalFlagLine;
  const flagLine = flagIndex >= 0 ? parsed[flagIndex] : undefined;
  if (!flagLine) {
    return [];
  }
  const index = buildExperimentalIndex(schema, languageData);
  const used = parsed.some(
    (line) =>
      !isInactiveConditionalBranch(branches[line.line]?.branchState ?? "active") &&
      lineUsesExperimental(line, schema, undefined, index),
  );
  if (used) {
    return [];
  }
  return [
    makeDiagnostic(
      new vscode.Range(
        flagLine.line,
        flagLine.tokens[0].start,
        flagLine.line,
        flagLine.tokens[0].end,
      ),
      "'expose-experimental-directives' is set but no experimental feature is used. Turn it off.",
      vscode.DiagnosticSeverity.Warning,
      UNUSED_EXPERIMENTAL_FLAG_CODE,
    ),
  ];
}
