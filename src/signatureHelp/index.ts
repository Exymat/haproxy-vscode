/** Provides parameter hints for HAProxy directive signatures. */
import * as vscode from "vscode";

import { actionGrammar } from "../language/actionGrammar";
import { actionUse } from "../language/actionArguments";
import {
  argumentGrammarKey,
  grammarActiveValue,
  parseArgumentGrammar,
  type ArgumentGrammarParse,
} from "../language/argumentGrammar";
import { ResolvedSchemaKeyword } from "../language/keywordVariant";
import { HaproxyLanguageData } from "../language/languageData";
import {
  getLineSemanticContext,
  directiveArgumentPosition,
  type LineSemanticContext,
} from "../parser/lineSemanticContext";
import { HaproxySchema } from "../schema/types";
import { getDocumentAnalysis } from "../parser/documentAnalysis";

function parameterLabel(slot: { optional?: boolean; value_kind?: string }): string {
  const kind = slot.value_kind ?? "argument";
  const label = `<${kind}>`;
  return slot.optional ? `[${label}]` : label;
}

function signatureParameterCount(signature: string): number {
  const tokens = signature.trim().split(/\s+/).slice(1);
  return tokens.filter((token) => token !== "[" && token !== "]" && token !== "|").length;
}

function matchingSignatureIndex(signatures: string[], argPosition: number): number {
  let best = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  for (let i = 0; i < signatures.length; i += 1) {
    const count = signatureParameterCount(signatures[i]);
    const score = count >= argPosition + 1 ? count - (argPosition + 1) : 1000 + argPosition - count;
    if (score < bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return best;
}

function buildParameters(
  keyword: ResolvedSchemaKeyword | undefined,
): vscode.ParameterInformation[] {
  const slots = keyword?.argument_model?.slots ?? [];
  const docs = keyword?.arguments ?? [];
  const zipDocs = docs.length === slots.length;
  return slots.map((slot, index) => {
    const param = zipDocs ? docs[index] : undefined;
    const doc = param?.parameter ?? param?.description;
    return new vscode.ParameterInformation(
      parameterLabel(slot),
      doc ? new vscode.MarkdownString(doc) : undefined,
    );
  });
}

function grammarSignatureShape(
  keyword: string,
  parsed: ArgumentGrammarParse,
): { labels: string[]; prefix: string } {
  const group = parsed.active?.group ?? "";
  const parent = parsed.active?.parent ?? "";
  const value = grammarActiveValue(parsed);
  if (keyword === "http-check send" && (group === "hdr" || group === "fhdr"))
    return { labels: ["<name>", "<fmt>"], prefix: `${keyword} ${group}` };
  if (isExpectHeaderGroup(keyword, group, parent)) {
    const headerName =
      parent === "hdr" || parent === "fhdr" ? parent : group === "fhdr" ? "fhdr" : "hdr";
    const labels = value?.role === "hdr-match" ? ["<method>"] : ["<pattern>"];
    const suffix = group && group !== headerName ? ` ${group}` : "";
    return { labels, prefix: `${keyword} ${headerName}${suffix}` };
  }
  return fallbackSignatureShape(keyword, group, value);
}

function isExpectHeaderGroup(keyword: string, group: string, parent: string): boolean {
  return (
    keyword === "http-check expect" &&
    ["hdr", "fhdr", "name", "name-lf", "value", "value-lf"].includes(group || parent)
  );
}

function fallbackSignatureShape(
  keyword: string,
  group: string,
  value: ReturnType<typeof grammarActiveValue>,
): { labels: string[]; prefix: string } {
  const prefix = group ? `${keyword} ${group}` : keyword;
  if (["status", "rstatus", "string", "rstring", "string-lf", "custom"].includes(group))
    return { labels: ["<pattern>"], prefix };
  if (group === "status-code" || value?.valueKind === "sample-expression")
    return { labels: ["<expression>"], prefix: `${keyword} status-code` };
  if (value) return { labels: [`<${value.role ?? value.name ?? "value"}>`], prefix };
  return { labels: ["<option>"], prefix };
}

function grammarSignatureHelp(
  semantic: LineSemanticContext,
  schema: HaproxySchema,
  position: vscode.Position,
): vscode.SignatureHelp | null {
  if (!argumentGrammarKey(schema, semantic.directive.keyword)) return null;
  const cached = getDocumentAnalysis(semantic.document, schema).getLineAnalysis(
    semantic.ctx.line,
  ).argumentGrammar;
  const parsed = parseArgumentGrammar(
    semantic.ctx.line,
    schema,
    semantic.directive.keyword,
    semantic.directive.end,
    {
      tokenIndex: semantic.ctx.tokenIndex,
      character: position.character,
      prefix: "",
    },
    undefined,
    cached,
  );
  if (!parsed || parsed.state === "budget") return null;
  const { labels, prefix } = grammarSignatureShape(semantic.directive.keyword, parsed);
  const info = new vscode.SignatureInformation(`${prefix} ${labels.join(" ")}`.trim());
  info.parameters = labels.map((label) => new vscode.ParameterInformation(label));
  const selected = parsed.active?.parameter ?? 0;
  const activeParameter = Math.max(0, Math.min(selected, labels.length - 1));
  return { signatures: [info], activeSignature: 0, activeParameter };
}

function actionSignature(parsed: ArgumentGrammarParse): vscode.SignatureHelp {
  const value = grammarActiveValue(parsed);
  const group = parsed.groups?.at(-1)?.literal;
  const capture = parsed.key.endsWith(" capture");
  const prefix = parsed.key + (value && group && !capture ? " " + group : "");
  const labels = capture
    ? ["<expression>", "len", "<length>"]
    : value && group === "hdr"
      ? ["<name>", "<fmt>"]
      : [value ? "<" + value.name + ">" : "<option>"];
  const info = new vscode.SignatureInformation(prefix + " " + labels.join(" "));
  info.parameters = labels.map((label) => new vscode.ParameterInformation(label));
  const index = capture ? parsed.end - parsed.start : Number(value?.name === "fmt");
  return {
    signatures: [info],
    activeSignature: 0,
    activeParameter: Math.min(index, labels.length - 1),
  };
}

export function provideSignatureHelp(
  document: vscode.TextDocument,
  position: vscode.Position,
  schema: HaproxySchema,
  data: HaproxyLanguageData,
  maxLines: number,
): vscode.SignatureHelp | null {
  if (document.lineCount > maxLines) {
    return null;
  }

  const semantic = getLineSemanticContext(document, position, schema, data);
  if (!semantic?.directive.matched) {
    return null;
  }

  const { line, tokenIndex } = semantic.ctx;
  const action = actionGrammar(line, schema, tokenIndex);
  if (action?.conditionStart !== undefined) return null;
  const use = actionUse(line, schema, tokenIndex);
  if (action && !use) return actionSignature(action);
  if (use && tokenIndex >= use.index && use.condition === undefined) {
    const { model, index } = use;
    const info = new vscode.SignatureInformation(
      line.tokens
        .slice(0, index)
        .map((t) => t.text)
        .join(" ") +
        " " +
        model.signature,
    );
    const slots = model.parenthesized ? [model.parenthesized, ...model.slots] : model.slots;
    info.parameters = slots.map(
      (slot) =>
        new vscode.ParameterInformation(slot.label ?? parameterLabel(slot), slot.value_kind),
    );
    const selected =
      use.next.find((i) => model.slots[i].enum?.includes(line.tokens[tokenIndex]?.text)) ??
      use.next[0] ??
      model.slots.length - 1;
    const activeParameter =
      tokenIndex === index ? 0 : Math.max(0, selected + Number(!!model.parenthesized));
    return { signatures: [info], activeSignature: 0, activeParameter };
  }

  const grammarHelp = grammarSignatureHelp(semantic, schema, position);
  if (grammarHelp) return grammarHelp;

  return directiveSignature(semantic);
}

function directiveSignature(semantic: LineSemanticContext): vscode.SignatureHelp | null {
  const schemaKw = semantic.resolvedSchemaKeyword;
  const langKw = semantic.resolvedLanguageKeyword;
  const signatures = schemaKw?.signatures ?? langKw?.signatures ?? [];
  if (signatures.length === 0) {
    return null;
  }

  const activeParameterGuess = Math.max(0, directiveArgumentPosition(semantic));
  const activeSignature = matchingSignatureIndex(signatures, activeParameterGuess);
  const signatureInfos = signatures.map((signature) => {
    const info = new vscode.SignatureInformation(signature);
    info.parameters = buildParameters(schemaKw);
    return info;
  });

  const parameterCount = signatureInfos[activeSignature]?.parameters.length ?? 0;
  const activeParameter = Math.max(
    0,
    Math.min(activeParameterGuess, Math.max(parameterCount - 1, 0)),
  );

  return {
    signatures: signatureInfos,
    activeSignature,
    activeParameter,
  };
}
