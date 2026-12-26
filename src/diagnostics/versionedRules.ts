/** Public entry point for custom HAProxy rules that apply to a version window. */

export {
  VERSIONED_RULES,
  runDocumentVersionedRules,
  runLineVersionedRules,
  runWorkspaceVersionedRules,
  versionedRulesOutsideSupport,
} from "./versioned/registry";
export type {
  DocumentVersionedRule,
  LineVersionedRule,
  LineVersionedScope,
  VersionedRule,
  VersionedRuleScope,
  WorkspaceVersionedRule,
} from "./versioned/registry";
