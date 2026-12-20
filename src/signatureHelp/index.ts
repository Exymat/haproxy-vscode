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

function buildParameters(
  keyword: ResolvedSchemaKeyword | undefined,
): vscode.ParameterInformation[] {
  return (keyword?.argument_model?.slots ?? []).map((slot, index) => {
    const param = keyword?.arguments?.[index];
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

  const signatureInfos = signatures.map((signature) => {
    const info = new vscode.SignatureInformation(signature);
    info.parameters = buildParameters(schemaKw);
    return info;
  });

  const activeParameter = Math.max(
    0,
    Math.min(directiveArgumentPosition(semantic), signatureInfos[0].parameters.length - 1),
  );

  return {
    signatures: signatureInfos,
    activeSignature: 0,
    activeParameter,
  };
}
