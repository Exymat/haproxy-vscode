/**
 * The benchmark config bundles the measured feature paths into one module.
 * Calls between extension modules then avoid Vite's export getters.
 */
export { provideCompletionItems } from "../../src/completion";
export { visibleDiagnostics } from "../../src/diagnostics/visibleDiagnostics";
export { clearDiagnosticsCache } from "../../src/diagnostics";
export { ruleFlowDiagnostics } from "../../src/diagnostics/ruleFlow";
export { missingReferenceDiagnostics } from "../../src/diagnostics/missingReferenceDiagnostics";
export { formatConfig } from "../../src/formatting";
export { provideHover } from "../../src/hover";
export { provideDefinition, provideReferences } from "../../src/navigation";
export { provideFoldingRanges } from "../../src/navigation/folding";
export { provideRenameEdits } from "../../src/navigation/rename";
export { provideSemanticTokens } from "../../src/navigation/semanticTokens";
export { provideDocumentSymbols } from "../../src/navigation/documentSymbols";
export { clearSchemaCache, loadSchemaAsync } from "../../src/schema/load";
export { clearLanguageDataCache, loadLanguageDataAsync } from "../../src/language/languageData";
export {
  SUPPORTED_HAPROXY_VERSIONS,
  HAPEE_SCHEMA_VERSIONS,
  schemaArtifactId,
} from "../../src/extension/version";
export { parseDocument } from "../../src/parser";
export { provideSignatureHelp } from "../../src/signatureHelp";
export { sectionHeaderSet } from "../../src/schema/layout";
export { clearParseCache, getParsedDocument } from "../../src/parser/parseCache";
export {
  buildSymbolIndex,
  buildWorkspaceSymbolIndexFromOpenDocuments,
  clearWorkspaceSymbolIndex,
  findSiteAtPosition,
  fingerprintText,
  getSymbolIndex,
  getWorkspaceSymbolIndex,
  scheduleWorkspaceSymbolIndexRebuild,
} from "../../src/symbolIndex";
export { getDiscoveredUris } from "../../src/symbolIndex/workspaceDiscovery";
export { loadDiskEntry } from "../../src/symbolIndex/workspaceDocuments";
export * as benchVscode from "../__mocks__/vscode";
export { createDocument, updateDocument } from "../helpers/document";
export { runDiagnostics, type DiagnosticsRunOptions } from "./diagnosticsHelpers";
