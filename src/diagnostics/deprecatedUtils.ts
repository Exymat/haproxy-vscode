/** Detects whether a document enables expose-deprecated-directives. */

import { ParsedLine } from "../parser";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../parser/conditionalDirectives";

export function documentUsesExposeDeprecatedDirectives(parsed: ParsedLine[]): boolean {
  const branches = conditionalBranchInfoForDocument(parsed);
  for (const line of parsed) {
    if (line.section !== "global" || line.tokens.length === 0) {
      continue;
    }
    if (isInactiveConditionalBranch(branches[line.line]?.branchState ?? "active")) {
      continue;
    }
    if (line.tokens[0].text.toLowerCase() === "expose-deprecated-directives") {
      return true;
    }
  }
  return false;
}
