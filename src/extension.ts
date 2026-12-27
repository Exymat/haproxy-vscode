/** VS Code extension entry point that activates services and language providers. */
import * as vscode from "vscode";

import { invalidateBundleLoad } from "./extension/extensionBundle";
import {
  createExtensionBundleService,
  ExtensionBundleService,
} from "./extension/extensionBundleService";
import {
  createExtensionDiagnosticsService,
  ExtensionDiagnosticsService,
} from "./extension/extensionDiagnosticsService";
import { registerExtensionLifecycle } from "./extension/extensionLifecycle";
import { registerExtensionProviders } from "./extension/extensionProviders";
import {
  createExtensionWorkspaceSymbolService,
  ExtensionWorkspaceSymbolService,
} from "./extension/extensionWorkspaceSymbols";
import { logExtensionActivated, registerHaproxyOutputChannel } from "./extension/outputChannel";
import { getExtensionSettings, HaproxyExtensionSettings } from "./extension/settings";
import { registerVersionStatusBar } from "./extension/statusBar";
import { registerDiagnosticsLinesStatusBar } from "./extension/diagnosticsLinesStatusBar";
import { registerSymbolLinesStatusBar } from "./extension/symbolLinesStatusBar";
import { clearWorkspaceSymbolIndex, setWorkspaceSymbolIndexChangeListener } from "./symbolIndex";
import { registerWorkspaceIndexStatusBar } from "./extension/workspaceIndexStatusBar";
import { registerWorkspaceIndexStatusCommand } from "./extension/workspaceIndexStatus";
import {
  createExtensionApi,
  HaproxyExtensionApi,
  registerVersionPackDiscovery,
} from "./extension/versionPacks";
import { clearVersionPacks } from "./extension/versionRegistry";
import { clearDiagnosticsCache } from "./diagnostics";
import { resetLanguagePromotionState } from "./extension/languagePromotion";

let activeBundleService: ExtensionBundleService | undefined;
let activeDiagnosticsService: ExtensionDiagnosticsService | undefined;
let activeWorkspaceSymbolService: ExtensionWorkspaceSymbolService | undefined;

export function activate(context: vscode.ExtensionContext): HaproxyExtensionApi {
  const extensionVersion = (context.extension.packageJSON as { version: string }).version;
  registerHaproxyOutputChannel(context);
  logExtensionActivated(extensionVersion);
  // Before anything reads the configured version, so pack versions resolve from the start.
  registerVersionPackDiscovery(context);

  let cachedSettings: HaproxyExtensionSettings = getExtensionSettings();
  const getSettings = (): HaproxyExtensionSettings => cachedSettings;
  const refreshSettings = (): void => {
    cachedSettings = getExtensionSettings();
  };

  const refreshWorkspaceIndexStatusBar = registerWorkspaceIndexStatusBar(context);
  registerWorkspaceIndexStatusCommand(context);
  const refreshSymbolLinesStatusBar = registerSymbolLinesStatusBar(context, getSettings);
  const refreshDiagnosticsLinesStatusBar = registerDiagnosticsLinesStatusBar(context, getSettings);
  registerVersionStatusBar(context);

  const bundle = createExtensionBundleService(context);
  const diagnostics = createExtensionDiagnosticsService(context, {
    getSettings,
    ensureBundle: (document) => bundle.ensureBundleResilient(document.uri),
    onBundleError: bundle.reportBundleError,
  });
  const workspaceSymbols = createExtensionWorkspaceSymbolService({
    getSettings,
    getMaxSymbolLines: () => getSettings().maxSymbolLines,
    resolveWorkspaceSchema: bundle.resolveWorkspaceSchema,
    safeEnsureBundle: bundle.safeEnsureBundle,
    scheduler: diagnostics.scheduler,
    refreshWorkspaceIndexStatusBar,
  });

  activeBundleService = bundle;
  activeDiagnosticsService = diagnostics;
  activeWorkspaceSymbolService = workspaceSymbols;

  workspaceSymbols.configureWatchers();

  const semanticTokensChanged = new vscode.EventEmitter<void>();
  context.subscriptions.push(semanticTokensChanged);

  registerExtensionLifecycle({
    context,
    extensionVersion,
    getSettings,
    refreshSettings,
    bundle,
    diagnostics,
    workspaceSymbols,
    notifySemanticTokensChanged: () => semanticTokensChanged.fire(),
    refreshStatusBars: () => {
      refreshSymbolLinesStatusBar();
      refreshDiagnosticsLinesStatusBar();
      refreshWorkspaceIndexStatusBar();
    },
  });

  registerExtensionProviders(context, {
    getSettings,
    safeEnsureBundle: bundle.safeEnsureBundle,
    onDidChangeSemanticTokens: semanticTokensChanged.event,
  });

  return createExtensionApi({
    onRulesChanged: () => {
      clearDiagnosticsCache();
      diagnostics.refreshAllDocuments();
    },
  });
}

export function deactivate(): void {
  activeDiagnosticsService?.dispose();
  activeDiagnosticsService = undefined;
  activeWorkspaceSymbolService?.dispose();
  activeWorkspaceSymbolService = undefined;
  activeBundleService?.dispose();
  activeBundleService = undefined;
  setWorkspaceSymbolIndexChangeListener(undefined);
  clearWorkspaceSymbolIndex();
  invalidateBundleLoad();
  clearVersionPacks();
  resetLanguagePromotionState();
}
