import { computeDiagnostics as computeDiagnosticsImpl } from "../../src/diagnostics";
import type { HaproxyLanguageData } from "../../src/language/languageData";
import type { HaproxySchema } from "../../src/schema/types";
import type { MockTextDocument } from "../helpers/document";

const computeDiagnostics = computeDiagnosticsImpl;

export interface DiagnosticsBundle {
  schema: HaproxySchema;
  languageData: HaproxyLanguageData;
}

export interface DiagnosticsRunOptions {
  deprecatedWarnings?: boolean;
  unusedSymbols?: boolean;
  maxSymbolLines?: number;
}

function computeOptions(
  bundle: DiagnosticsBundle,
  options: DiagnosticsRunOptions = {},
): Parameters<typeof computeDiagnostics>[2] {
  return {
    languageData: bundle.languageData,
    deprecatedWarnings: options.deprecatedWarnings ?? true,
    unusedSymbols: options.unusedSymbols,
    maxSymbolLines: options.maxSymbolLines,
  };
}

export function runDiagnostics(
  document: MockTextDocument,
  bundle: DiagnosticsBundle,
  options: DiagnosticsRunOptions = {},
): ReturnType<typeof computeDiagnostics> {
  return computeDiagnostics(document, bundle.schema, computeOptions(bundle, options));
}
