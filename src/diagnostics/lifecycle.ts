/** Reject explicitly removed directives. An absent profile entry alone is never a removal. */
import { lifecycle, lifecycleText, removed } from "../language/lifecycle";
import type { ParsedLine } from "../parser";
import type { HaproxySchema } from "../schema/types";
import { makeError } from "./diagnosticUtils";
import { REMOVED_KEYWORD_CODE } from "./versioned/leftoverRemovedKeywords";

export function removedDirective(line: ParsedLine, schema: HaproxySchema) {
  const name = line.tokens[0].text.toLowerCase();
  const info = lifecycle(schema, "keywords", name);
  if (
    !info ||
    !removed(schema, info) ||
    (info.sections && !info.sections.includes(line.section ?? ""))
  )
    return;
  return makeError(
    line,
    0,
    "'" + name + "' is no longer supported. " + lifecycleText(schema, info),
    REMOVED_KEYWORD_CODE,
  );
}
