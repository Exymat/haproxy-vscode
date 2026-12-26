/** Re-exports workspace symbol-index APIs. */
export { buildWorkspaceSymbolIndexFromOpenDocuments } from "./workspaceDocuments";
export {
  effectiveWorkspaceSymbolIncludePatterns,
  isUriExcludedFromWorkspaceSymbols,
  isUriIncludedInWorkspaceSymbols,
} from "./workspaceDiscovery";
export {
  findAllWorkspaceSites,
  findWorkspaceDefinitions,
  findWorkspaceReferences,
  symbolIndexForWorkspaceDiagnostics,
  workspaceSiteRange,
  workspaceSiteText,
} from "./workspaceQueries";
export {
  activeWorkspaceSymbolSettings,
  clearWorkspaceSymbolIndex,
  isWorkspaceIndexingActive,
  isWorkspaceRebuildPending,
  refreshWorkspaceSymbolIndexNow,
  removeWorkspaceSymbolFolders,
  resolveWorkspaceRebuildScopeOnOpen,
  scheduleWorkspaceSymbolIndexRebuild,
  setWorkspaceSymbolIndexChangeListener,
} from "./workspaceRebuild";
export type { WorkspaceSchemaSource } from "./workspaceRebuild";
export {
  getWorkspaceSymbolIndex,
  getWorkspaceSymbolIndexes,
  hasCappedWorkspaceFolders,
  isDocumentWorkspaceIndexCapped,
  isDocumentWorkspaceIndexIncomplete,
  workspaceEntryForDocument,
  workspaceFolderFailureReason,
} from "./workspaceState";
export type {
  WorkspaceIndexChangeEvent,
  WorkspaceRebuildOptions,
  WorkspaceRebuildScope,
  WorkspaceSymbolIndex,
  WorkspaceSymbolSettings,
  WorkspaceSymbolSite,
} from "./workspaceTypes";
export { workspaceUriKey } from "./workspaceUri";
