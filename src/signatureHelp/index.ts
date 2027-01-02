/** Provides parameter hints for HAProxy directive signatures. */
import * as vscode from "vscode";

import { actionUse } from "../language/actionArguments";
import {
  argumentGrammarKey,
  grammarActiveValue,
  parseArgumentGrammar,
} from "../language/argumentGrammar";
import { ResolvedSchemaKeyword } from "../language/keywordVariant";
import { HaproxyLanguageData } from "../language/languageData";
import {
  getLineSemanticContext,
  directiveArgumentPosition,
  type LineSemanticContext,
} from "../parser/lineSemanticContext";
import { HaproxySchema } from "../schema/types";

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

function grammarSignatureHelp(
  semantic: LineSemanticContext,
  schema: HaproxySchema,
  position: vscode.Position,
): vscode.SignatureHelp | null {
  if (!argumentGrammarKey(schema, semantic.directive.keyword)) return null;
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
  );
  if (!parsed || parsed.state === "budget") return null;
  const group = parsed.active?.group ?? parsed.captures.at(-1)?.group ?? semantic.directive.keyword;
  const value = grammarActiveValue(parsed);
  const matcher = ["status", "rstatus", "string", "rstring", "string-lf"].includes(group);
  const labels =
    group === "hdr"
      ? ["<name>", "<fmt>"]
      : matcher
        ? ["<pattern>"]
        : value
          ? [`<${value.role ?? value.name ?? "value"}>`]
          : ["<option>"];
  const info = new vscode.SignatureInformation(
    `${semantic.directive.keyword} ${group} ${labels.join(" ")}`.trim(),
  );
  info.parameters = labels.map((label) => new vscode.ParameterInformation(label));
  const capture = parsed.captures.find(
    (item) => semantic.ctx.tokenIndex >= item.startToken && semantic.ctx.tokenIndex < item.endToken,
  );
  const second =
    capture?.name === "fmt" || capture?.name === "value" || capture?.role === "status-list";
  const activeParameter = Math.max(
    0,
    Math.min(capture ? Number(second) : labels.length - 1, labels.length - 1),
  );
  return { signatures: [info], activeSignature: 0, activeParameter };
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
  const use = actionUse(line, schema, tokenIndex);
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
