/** Records the first active global exposure directives for each parsed document. */

import { ParsedLine } from "../parser";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "../parser/conditionalDirectives";

interface ExposureLines {
  readonly experimentalFlagLine: number;
  readonly deprecatedFlagLine: number;
}

const exposureCache = new WeakMap<ParsedLine[], ExposureLines>();

export function exposureLines(parsed: ParsedLine[]): ExposureLines {
  const cached = exposureCache.get(parsed);
  if (cached) {
    return cached;
  }
  const branches = conditionalBranchInfoForDocument(parsed);
  let experimentalFlagLine = -1;
  let deprecatedFlagLine = -1;
  for (const line of parsed) {
    if (
      line.section !== "global" ||
      isInactiveConditionalBranch(branches[line.line]?.branchState ?? "active")
    ) {
      continue;
    }
    const keyword = line.tokens[0]?.text.toLowerCase();
    if (keyword === "expose-experimental-directives" && experimentalFlagLine < 0) {
      experimentalFlagLine = line.line;
    }
    if (keyword === "expose-deprecated-directives" && deprecatedFlagLine < 0) {
      deprecatedFlagLine = line.line;
    }
    if (experimentalFlagLine >= 0 && deprecatedFlagLine >= 0) {
      break;
    }
  }
  const lines = { experimentalFlagLine, deprecatedFlagLine };
  exposureCache.set(parsed, lines);
  return lines;
}

export function documentUsesExposeDeprecatedDirectives(parsed: ParsedLine[]): boolean {
  return exposureLines(parsed).deprecatedFlagLine >= 0;
}
