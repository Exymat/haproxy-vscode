/**
 * The benchmark config bundles the measured feature paths into one module.
 * Calls between extension modules then avoid Vite's export getters.
 */
export { provideCompletionItems } from "../../src/completion";
export { clearDiagnosticsCache } from "../../src/diagnostics";
export { missingReferenceDiagnostics } from "../../src/diagnostics/missingReferenceDiagnostics";
export { formatConfig } from "../../src/formatting";
export { provideHover } from "../../src/hover";
export { provideDefinition, provideReferences } from "../../src/navigation";
export { provideDocumentSymbols } from "../../src/navigation/documentSymbols";
export { parseDocument } from "../../src/parser";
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
