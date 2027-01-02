/** Resolve action grammars by the entire ruleset, including the TCP phase.
 * Parsed lines are immutable within one analysis. Cursor prefixes must never
 * replace the full-line result used by diagnostics and symbol lookup. */
import type { ParsedLine } from "../parser";
import { normalizeActionName } from "../parser/tokenUtils";
import { keywordGroupSet } from "../schema/keywords";
import { findStatementRule } from "../schema/statementLayout";
import type { HaproxySchema } from "../schema/types";
import { parseArgumentGrammar, type ArgumentGrammarParse } from "./argumentGrammar";

const cache = new WeakMap<ParsedLine, { schema: HaproxySchema; parsed: ArgumentGrammarParse }>();

function checkAction(parsed: ArgumentGrammarParse, stop: number, schema: HaproxySchema) {
  const { key, captures, errors } = parsed;
  const missing = (token: number, message: string) => {
    parsed.state = "incomplete";
    errors.push({ token, reason: "missing", code: "missing-argument", message });
  };
  if (errors.length) {
    const issue = errors[0];
    if (issue.reason === "missing") {
      const expected = parsed.expected[0];
      issue.token = Math.max(parsed.start - 1, stop - 1);
      const label = expected?.name ? "<" + expected.name + ">" : "'" + expected?.text + "'";
      issue.message = "'" + key + "' requires " + label + ".";
    } else if (
      issue.reason === "unknown" &&
      !key.endsWith(" redirect") &&
      !key.endsWith(" return")
    ) {
      issue.code = "extra-argument";
    }
    return;
  }
  if (key.endsWith(" redirect")) {
    const response = key.startsWith("http-response");
    const target = captures.findLast((c) => c.role === "redirect-target");
    if (!target)
      missing(
        parsed.start - 1,
        response
          ? "Response redirect requires 'location'."
          : "Redirect requires 'location', 'prefix' or 'scheme'.",
      );
    else if (response && target.group !== "location") {
      parsed.state = "invalid";
      errors.push({
        token: target.token - 1,
        reason: "unknown",
        code: "unknown-value",
        message: "Response redirect requires 'location' as its final destination.",
      });
    }
  }
  if (key.endsWith(" return")) checkReply(parsed, schema, missing);
}

function checkReply(
  parsed: ArgumentGrammarParse,
  schema: HaproxySchema,
  missing: (token: number, message: string) => void,
) {
  const { captures, errors } = parsed;
  const payload = captures.find((c) => ["string", "lf-string", "lf-file"].includes(c.group));
  const status = captures.findLast((c) => c.role === "reply-status");
  const code = status && Number.parseInt(status.text, 10);
  const supported = schema.validation_rules.http_error_statuses;
  if (
    status &&
    code &&
    supported &&
    !supported.includes(code) &&
    parsed.groups?.some((g) => g.literal === "default-errorfiles" || g.literal === "errorfiles")
  ) {
    parsed.state = "invalid";
    errors.push({
      token: status.token,
      reason: "invalid",
      code: "invalid-value",
      message: "No built-in error reply for status " + code + ".",
    });
  } else if (payload && (code === 204 || code === 304)) {
    parsed.state = "invalid";
    errors.push({
      token: payload.token - 1,
      reason: "invalid",
      code: "invalid-value",
      message: "A " + code + " response cannot have a body.",
    });
  } else if (payload && !captures.some((c) => c.group === "content-type")) {
    missing(payload.token - 1, "A response body requires 'content-type'.");
  }
}

export function actionGrammar(
  line: ParsedLine,
  schema: HaproxySchema,
  stop = line.tokens.length,
): ArgumentGrammarParse | undefined {
  const grammars = schema.validation_rules.action_grammars;
  if (!grammars) return;
  const full = stop === line.tokens.length;
  const cached = cache.get(line);
  if (full && cached?.schema === schema) return cached.parsed;
  const rule = findStatementRule(schema, line);
  const index = rule?.action_token_index;
  if (index == null || index >= stop || !rule?.group) return;
  const name = normalizeActionName(line.tokens[index].text);
  const key = [...line.tokens.slice(0, index).map((t) => t.text.toLowerCase()), name].join(" ");
  if (!Object.hasOwn(grammars, key) || !keywordGroupSet(schema, rule.group).has(name)) return;
  const parsed = parseArgumentGrammar(
    full ? line : { ...line, tokens: line.tokens.slice(0, stop) },
    schema,
    key,
    index,
  );
  if (!parsed || parsed.state === "budget" || parsed.state === "unsupported") return;
  checkAction(parsed, stop, schema);
  if (full) cache.set(line, { schema, parsed });
  return parsed;
}
