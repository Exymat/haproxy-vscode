/** Complete the next argument of a known rule action. */
import * as vscode from "vscode";
import { actionGrammar } from "../../language/actionGrammar";
import { grammarExpectedLiterals, grammarActiveValue } from "../../language/argumentGrammar";
import { actionUse } from "../../language/actionArguments";
import { filterByPrefix } from "../helpers";
import type { CompletionContext } from "../types";
import { expressionItems } from "./expression";

const COMMON_HEADERS = [
  "Cache-Control",
  "Content-Encoding",
  "Content-Length",
  "Content-Type",
  "Date",
  "X-Request-ID",
];
const REQUEST_HEADERS = [
  "Accept",
  "Accept-Encoding",
  "Authorization",
  "Cookie",
  "Host",
  "User-Agent",
  "X-Forwarded-For",
  "X-Forwarded-Proto",
];
const RESPONSE_HEADERS = [
  "Location",
  "Server",
  "Set-Cookie",
  "Strict-Transport-Security",
  "Vary",
  "X-Content-Type-Options",
];

export function tryActionArgumentCompletion(cc: CompletionContext): vscode.CompletionItem[] | null {
  const { line, tokenIndex } = cc.ctx;
  const parsed = actionGrammar(line, cc.schema, tokenIndex);
  if (parsed) {
    if (parsed.conditionStart !== undefined) return null;
    const value = grammarActiveValue(parsed);
    const names = grammarExpectedLiterals(parsed).filter(
      (name) => parsed.key !== "http-response redirect" || (name !== "scheme" && name !== "prefix"),
    );
    if (value?.role === "redirect-code") names.push("301", "302", "303", "307", "308");
    if (parsed.state === "complete") names.push("if", "unless");
    return actionItems(cc, value?.valueKind, names, parsed.key);
  }
  const use = actionUse(line, cc.schema, tokenIndex);
  if (!use || tokenIndex <= use.index || use.condition !== undefined || use.extra !== undefined)
    return null;
  const slots = use.next.map((i) => use.model.slots[i]);
  const names = slots.flatMap((slot) => slot.enum ?? []);
  if (!use.missing && use.model.supports_condition) names.push("if", "unless");
  return actionItems(cc, slots[0]?.value_kind, names, use.model.signature);
}

function actionItems(
  cc: CompletionContext,
  kind: string | undefined,
  names: string[],
  detail: string,
) {
  const { token, line } = cc.ctx;
  if (kind === "sample-expression") {
    const prefix = token?.text.slice(0, cc.position.character - token.start) ?? "";
    if (/^[\w.-]*$/.test(prefix)) return expressionItems(cc, "sample_fetches");
    if (/,[\w.-]*$/.test(prefix) && prefix.lastIndexOf("(") <= prefix.lastIndexOf(")"))
      return expressionItems(cc, "sample_converters");
    return null;
  }
  if (kind === "header-name")
    names.push(
      ...COMMON_HEADERS.filter((h) => h !== "Content-Type" || line.tokens[1].text !== "return"),
      ...(line.tokens[0].text === "http-request" && line.tokens[1].text !== "return"
        ? REQUEST_HEADERS
        : RESPONSE_HEADERS),
    );
  if (!names.length) return [];
  // VS Code returns the entire word at the cursor. Match the typed prefix
  // and replace the old suffix as well when correcting a value in place.
  const word = token && /^[a-zA-Z0-9_.-]+$/.test(token.text) ? token : undefined;
  const prefix = word ? word.text.slice(0, cc.position.character - word.start) : cc.partial;
  return filterByPrefix(names, prefix).map((name) => {
    const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
    if (word)
      item.range = new vscode.Range(cc.position.line, word.start, cc.position.line, word.end);
    item.detail = detail;
    return item;
  });
}
