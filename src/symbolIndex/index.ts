/** Public barrel for document and workspace symbol-index APIs. */
export { fingerprintText } from "../core/contentFingerprint";
export {
  buildScopeKeyByLine,
  buildSymbolIndex,
  buildSymbolIndexWithFingerprints,
  patchSymbolIndexLine,
} from "./build";
export { getSymbolIndex, getSymbolIndexVersion } from "./cache";
export { scopedSymbolKindSet, symbolKeyForSchema, symbolKeyForScopedKinds } from "./types";
export {
  findAllSites,
  findDefinitions,
  findReferences,
  findSiteAtPosition,
  hasReferences,
  resolveSymbolAtPosition,
} from "./resolve";
export {
  listDefinitionNames,
  resolveExpectedSymbolReferenceAtCompletion,
} from "./expectedReference";
export type { ExpectedSymbolReference } from "./expectedReference";
export {
  clearWorkspaceSymbolIndex,
  buildWorkspaceSymbolIndexFromOpenDocuments,
  findAllWorkspaceSites,
  findWorkspaceDefinitions,
  findWorkspaceReferences,
  getWorkspaceSymbolIndex,
  getWorkspaceSymbolIndexes,
  hasCappedWorkspaceFolders,
  isDocumentWorkspaceIndexCapped,
  isDocumentWorkspaceIndexIncomplete,
  isUriExcludedFromWorkspaceSymbols,
  isUriIncludedInWorkspaceSymbols,
  effectiveWorkspaceSymbolIncludePatterns,
  activeWorkspaceSymbolSettings,
  isWorkspaceIndexingActive,
  isWorkspaceRebuildPending,
  refreshWorkspaceSymbolIndexNow,
  removeWorkspaceSymbolFolders,
  resolveWorkspaceRebuildScopeOnOpen,
  scheduleWorkspaceSymbolIndexRebuild,
  setWorkspaceSymbolIndexChangeListener,
  symbolIndexForWorkspaceDiagnostics,
  workspaceEntryForDocument,
  workspaceUriKey,
  workspaceSiteRange,
  workspaceSiteText,
} from "./workspace";
export type { ProxyCapability, SymbolIndex, SymbolKind, SymbolSite } from "./types";
export type {
  WorkspaceIndexChangeEvent,
  WorkspaceRebuildOptions,
  WorkspaceRebuildScope,
  WorkspaceSchemaSource,
  WorkspaceSymbolIndex,
  WorkspaceSymbolSettings,
  WorkspaceSymbolSite,
} from "./workspace";
export { invalidateDiscoveryCache } from "./workspaceDiscovery";
