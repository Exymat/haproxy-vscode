/** Collects version-window HAProxy quick fixes that can be dropped with old releases. */

import { rangeMatchesAnyVersion } from "../../haproxyVersion";
import type { CodeActionRule } from "../types";
import { deprecatedFlagCodeActionRule, experimentalFlagCodeActionRule } from "./exposeFlags";
import {
  dynamicServerEnabledCodeActionRule,
  emptyArgumentCodeActionRule,
  unusedExperimentalFlagCodeActionRule,
} from "./rejectedLeftovers";
import { removedKeywordCodeActionRule } from "./removedKeywords";

export const VERSIONED_CODE_ACTION_RULES: readonly CodeActionRule[] = [
  removedKeywordCodeActionRule,
  experimentalFlagCodeActionRule,
  deprecatedFlagCodeActionRule,
  dynamicServerEnabledCodeActionRule,
  emptyArgumentCodeActionRule,
  unusedExperimentalFlagCodeActionRule,
];

export function versionedCodeActionsOutsideSupport(supportedVersions: readonly string[]): string[] {
  return VERSIONED_CODE_ACTION_RULES.filter(
    (rule) => !rangeMatchesAnyVersion(rule.appliesTo, supportedVersions),
  ).map((rule) => rule.id);
}
