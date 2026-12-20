/** Public entry point for HAProxy quick fixes. */

export { provideHaproxyCodeActions } from "./registry";
export { CODE_ACTION_RULES } from "./registry";
export {
  VERSIONED_CODE_ACTION_RULES,
  versionedCodeActionsOutsideSupport,
} from "./versioned/registry";
export type { CodeActionProvideContext, CodeActionRule } from "./types";
