/** Rewrites parsed section state so inactive conditional headers do not leak. */
import { ParsedLine } from "./index";
import {
  conditionalBranchInfoForDocument,
  isInactiveConditionalBranch,
} from "./conditionalDirectives";

export function applyEffectiveParseState(parsed: ParsedLine[]): ParsedLine[] {
  const branches = conditionalBranchInfoForDocument(parsed);
  let currentSection: string | null = null;
  let inAnonymousDefaults = false;

  for (let index = 0; index < parsed.length; index += 1) {
    const line = parsed[index];
    if (!line) {
      continue;
    }
    const inactive = isInactiveConditionalBranch(branches[line.line].branchState);
    if (!inactive && line.isSectionHeader) {
      currentSection = line.tokens[0].text.toLowerCase();
      inAnonymousDefaults = currentSection === "defaults" && line.tokens.length === 1;
    }
    if (line.section !== currentSection || line.anonymousDefaults !== inAnonymousDefaults) {
      parsed[index] = {
        ...line,
        section: currentSection,
        anonymousDefaults: inAnonymousDefaults,
      };
    }
  }

  return parsed;
}
