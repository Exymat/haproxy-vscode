/**
 * esbuild entry for the diagnostics benchmarks.
 * The bench config bundles this file so the measured path is one module.
 * Vite's module runner wraps every export in a getter; a multi-file diagnostics
 * pass trips Vitest's export-getter warning and adds overhead to the timings.
 */
export { clearDiagnosticsCache } from "../../src/diagnostics";
export { clearParseCache } from "../../src/parser/parseCache";
export { runDiagnostics } from "./diagnosticsHelpers";
