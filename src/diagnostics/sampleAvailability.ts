/** Report unavailable fetches at the rule using them, never at ACL declarations. */
import * as vscode from "vscode";
import { actionUse } from "../language/actionArguments";
import { sampleAvailability } from "../language/sampleAvailability";
import { extractExpressionSpans } from "../language/sampleExpression";
import { conditionalBranchInfoForDocument } from "../parser/conditionalDirectives";
import { readIdentifier } from "../parser/expressionParsing";
import type { ParsedLine } from "../parser";
import type { HaproxySchema } from "../schema/types";
import { makeDiagnostic } from "./diagnosticUtils";
import { extractAclConditionSpans } from "./aclCondition";

export function sampleAvailabilityDiagnostics(
  parsed: ParsedLine[],
  texts: string[],
  schema: HaproxySchema,
): vscode.Diagnostic[] {
  if (!schema.semantic_groups.sample_checkpoints?.length) return [];
  const diagnostics: vscode.Diagnostic[] = [];
  const branches = conditionalBranchInfoForDocument(parsed);
  const acls = new Map<string, string[]>();
  for (const line of parsed) {
    const tokens = line.tokens;
    const state = branches[line.line].branchState;
    if (state === "inactive") continue;
    if (line.isSectionHeader) {
      acls.clear();
      continue;
    }
    const keyword = tokens[0]?.text;
    if (keyword === "acl" && tokens[2]) {
      const name = tokens[1].text;
      const criteria = acls.get(name) ?? [];
      criteria.push(state === "active" ? readIdentifier(tokens[2].text, 0).name : "");
      acls.set(name, criteria);
      continue;
    }
    if (state !== "active" || !tokens.length) continue;
    const available = sampleAvailability(schema, line);
    if (!available) continue;
    const text = texts[line.line];
    const report = (start: number, name: string, label: string) => {
      diagnostics.push(
        makeDiagnostic(
          new vscode.Range(line.line, start, line.line, start + name.length),
          `${label} is unavailable in this ${keyword} rule.`,
          vscode.DiagnosticSeverity.Warning,
          "sample-fetch-context",
        ),
      );
    };
    const check = (body: string, start: number) => {
      const id = readIdentifier(body, 0);
      if (id.name && !available(id.name))
        report(start + id.end - id.name.length, id.name, `Fetch '${id.name}'`);
    };
    const condition = checkRuleFetches(line, schema, text, check);
    if (condition >= 0 && acls.size) checkNamedAcls(tokens, condition, acls, available, report);
  }
  return diagnostics;
}

function checkRuleFetches(
  line: ParsedLine,
  schema: HaproxySchema,
  text: string,
  check: (body: string, start: number) => void,
): number {
  const tokens = line.tokens;
  if (text.includes("%")) {
    for (const span of extractExpressionSpans(text, { parseQuoted: true }))
      check(span.text, span.start);
  }
  const use = actionUse(line, schema);
  if (use) {
    for (const { slot, token } of use.values) {
      if (use.model.slots[slot].value_kind === "sample-expression")
        check(tokens[token].text, tokens[token].start);
    }
  }
  const condition = use
    ? (use.condition ?? -1)
    : tokens.findIndex((t, i) => i > 1 && (t.text === "if" || t.text === "unless"));
  if (condition < 0) return condition;
  if (text.includes("{")) {
    for (const span of extractAclConditionSpans(text)) {
      if (span.start > tokens[condition].end) check(span.text, span.start);
    }
  }
  return condition;
}

function checkNamedAcls(
  tokens: ParsedLine["tokens"],
  condition: number,
  acls: Map<string, string[]>,
  available: (name: string) => boolean,
  report: (start: number, name: string, label: string) => void,
) {
  let inBrace = false;
  for (let i = condition + 1; i < tokens.length; i++) {
    const token = tokens[i];
    const name = token.text.replace(/^!+/, "");
    if (name === "{") inBrace = true;
    if (name === "}") inBrace = false;
    if (inBrace || name === "or" || name === "||") continue;
    const criteria = acls.get(name);
    // Repeated ACL declarations are alternatives.
    if (criteria?.every((fetch) => !available(fetch))) {
      report(token.end - name.length, name, `ACL '${name}'`);
    }
  }
}
