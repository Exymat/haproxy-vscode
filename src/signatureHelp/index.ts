/** Provides parameter hints for HAProxy directive signatures. */
import * as vscode from "vscode";

import { ResolvedSchemaKeyword } from "../language/keywordVariant";
import { HaproxyLanguageData } from "../language/languageData";
import { getLineSemanticContext, directiveArgumentPosition } from "../parser/lineSemanticContext";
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
