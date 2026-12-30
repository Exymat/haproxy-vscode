/** Registers settings, version, and document lifecycle hooks for the extension. */
import * as vscode from "vscode";

import { updateHeaderIndex } from "../parser/sectionOutline";
import { hasWarmUriDocumentCache } from "../parser/documentCache";
import { finalizeParseCacheForClosedDocument } from "../parser/parseCache";
import { finalizeDiagnosticsCacheForClosedDocument } from "../diagnostics";
import { ExtensionBundleService } from "./extensionBundleService";
import { ExtensionDiagnosticsService } from "./extensionDiagnosticsService";
import { ExtensionWorkspaceSymbolService } from "./extensionWorkspaceSymbols";
import {
  isHaproxyLanguageId,
  syncAllOpenDocumentGrammarLanguages,
  syncDocumentGrammarLanguage,
} from "./grammar";
import {
  beginTextDocumentOpen,
  considerPlaintextEdit,
  noteTextDocumentClosed,
  promoteOpenPlaintextDocuments,
  promotePlaintextDocument,
  resetLanguagePromotionState,
} from "./languagePromotion";
import { logConfiguredVersion, logSupportSnapshot } from "./outputChannel";
import { HaproxyExtensionSettings, onSettingsChanged } from "./settings";
import { isDocumentWorkspaceIndexCapped, resolveWorkspaceRebuildScopeOnOpen } from "../symbolIndex";
import { isWorkspaceSymbolUri } from "../symbolIndex/workspaceDiscovery";
import {
  getConfiguredVersionForUri,
  HaproxyVersion,
  onVersionConfigurationChanged,
  VersionConfigurationChange,
} from "./version";
import { onVersionPacksChanged } from "./versionRegistry";

interface ExtensionLifecycleOptions {
  context: vscode.ExtensionContext;
  extensionVersion: string;
  getSettings: () => HaproxyExtensionSettings;
  refreshSettings: () => void;
  diagnostics: ExtensionDiagnosticsService;
  bundle: ExtensionBundleService;
  workspaceSymbols: ExtensionWorkspaceSymbolService;
  notifySemanticTokensChanged?: () => void;
  refreshStatusBars?: () => void;
}

export function registerExtensionLifecycle(options: ExtensionLifecycleOptions): void {
  const { context, extensionVersion, refreshSettings, bundle, diagnostics, workspaceSymbols } =
    options;
  const { scheduler } = diagnostics;
  resetLanguagePromotionState();
  let settingsSnapshot = JSON.stringify(options.getSettings());

  const logSupportSnapshotIfReady = (bundleVersion: HaproxyVersion): void => {
    logSupportSnapshot({
      extensionVersion,
      bundleVersion,
      workspaceSymbolSettings: workspaceSymbols.settings(),
    });
  };

  const reloadBundleForChange = async (change: VersionConfigurationChange): Promise<void> => {
    for (const version of change.versions) {
      bundle.invalidate(version);
    }
    bundle.resetErrorReporting();
    for (const folderUri of change.affectedFolderUris) {
      const uri = folderUri ? vscode.Uri.parse(folderUri) : undefined;
      logConfiguredVersion(getConfiguredVersionForUri(uri), "config-change", uri);
    }
    await syncAllOpenDocumentGrammarLanguages();
    for (const folderUri of change.affectedFolderUris) {
      const loadedBundle = folderUri
        ? await bundle.safeEnsureBundle(vscode.Uri.parse(folderUri))
        : await bundle.safeEnsureBundle();
      if (loadedBundle) {
        logSupportSnapshotIfReady(loadedBundle.version);
      }
      if (folderUri) {
        await workspaceSymbols.schedule("full", undefined, vscode.Uri.parse(folderUri));
      } else {
        await workspaceSymbols.schedule("full");
      }
    }
    diagnostics.refreshDocumentsInWorkspaceFolders(change.affectedFolderUris);
  };

  const handleHaproxyDocumentOpened = (document: vscode.TextDocument): void => {
    logConfiguredVersion(getConfiguredVersionForUri(document.uri), "document-open", document.uri);
    void syncDocumentGrammarLanguage(document);
    const scope = resolveWorkspaceRebuildScopeOnOpen(document);
    if (scope !== "none") {
      void workspaceSymbols.schedule(scope, document);
    }
    if (hasWarmUriDocumentCache(document)) {
      scheduler.runNow(document);
      return;
    }
    scheduler.schedule(document);
  };

  const onTextDocumentOpened = async (document: vscode.TextDocument): Promise<void> => {
    const disposition = beginTextDocumentOpen(document);
    if (disposition === "haproxy") {
      handleHaproxyDocumentOpened(document);
      return;
    }
    if (disposition === "promote") {
      const promoted = await promotePlaintextDocument(document);
      if (!promoted) {
        scheduler.schedule(document);
      }
      return;
    }
    scheduler.schedule(document);
  };

  const refreshVisibleChecks = (document: vscode.TextDocument): void => {
    if (
      !document.isClosed &&
      isHaproxyLanguageId(document.languageId) &&
      document.lineCount > options.getSettings().maxDiagnosticsLines
    ) {
      scheduler.schedule(document);
    }
  };
  let visibleDocuments = vscode.window.visibleTextEditors.map((editor) => editor.document);
  context.subscriptions.push(
    vscode.window.onDidChangeVisibleTextEditors((editors) => {
      const next = editors.map((editor) => editor.document);
      for (const document of new Set([...visibleDocuments, ...next]))
        refreshVisibleChecks(document);
      visibleDocuments = next;
    }),
    vscode.window.onDidChangeTextEditorVisibleRanges(({ textEditor }) => {
      refreshVisibleChecks(textEditor.document);
    }),
    vscode.workspace.onDidOpenTextDocument((document) => {
      void onTextDocumentOpened(document);
    }),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.contentChanges?.length === 0) {
        return;
      }
      scheduler.schedule(event.document);
      if (isHaproxyLanguageId(event.document.languageId)) {
        updateHeaderIndex(event);
        options.notifySemanticTokensChanged?.();
        void workspaceSymbols.schedule("incremental", event.document);
        return;
      }
      considerPlaintextEdit(event.document);
    }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      scheduler.schedule(document);
      if (isHaproxyLanguageId(document.languageId)) {
        // A capped folder has no entries to update incrementally. A save is
        // a chance to recover after the user trims a file below the limit.
        const scope = isDocumentWorkspaceIndexCapped(document) ? "content" : "incremental";
        void workspaceSymbols.schedule(scope, document);
      }
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      noteTextDocumentClosed(document);
      finalizeParseCacheForClosedDocument(document);
      finalizeDiagnosticsCacheForClosedDocument(document);
      scheduler.disposeDocument(document);
      if (isHaproxyLanguageId(document.languageId) && workspaceSymbols.settings().enabled) {
        void workspaceSymbols.scheduleForUri(document.uri, "incremental");
      }
    }),
    // Drop every bundle, since a removed version no longer shows up in the reload that follows.
    onVersionPacksChanged(() => bundle.invalidate()),
    onVersionConfigurationChanged((change) => {
      void reloadBundleForChange(change).catch((error: unknown) => {
        bundle.reportBundleError(error instanceof Error ? error.message : String(error));
      });
    }),
    onSettingsChanged(() => {
      const previousWorkspaceSettings = JSON.stringify(workspaceSymbols.settings());
      const previousMaxSymbolLines = options.getSettings().maxSymbolLines;
      refreshSettings();
      options.refreshStatusBars?.();
      const nextSnapshot = JSON.stringify(options.getSettings());
      if (nextSnapshot === settingsSnapshot) {
        return;
      }
      settingsSnapshot = nextSnapshot;
      if (
        previousWorkspaceSettings !== JSON.stringify(workspaceSymbols.settings()) ||
        previousMaxSymbolLines !== options.getSettings().maxSymbolLines
      ) {
        workspaceSymbols.configureWatchers();
        void workspaceSymbols.schedule("full");
      }
      diagnostics.refreshAllDocuments();
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      workspaceSymbols.handleWorkspaceFoldersChanged();
    }),
  );

  setImmediate(() => {
    void (async () => {
      const openHaproxyDocs = vscode.workspace.textDocuments.filter(
        (document) =>
          isHaproxyLanguageId(document.languageId) && isWorkspaceSymbolUri(document.uri),
      );
      const hasWorkspaceFolders = (vscode.workspace.workspaceFolders?.length ?? 0) > 0;
      if (openHaproxyDocs.length === 0 && !hasWorkspaceFolders) {
        return;
      }
      if (openHaproxyDocs.length === 0) {
        const loadedBundle = await bundle.safeEnsureBundle();
        if (!loadedBundle) {
          return;
        }
        logSupportSnapshotIfReady(loadedBundle.version);
      } else {
        let loadedAny = false;
        for (const document of openHaproxyDocs) {
          const loadedBundle = await bundle.safeEnsureBundle(document.uri);
          if (!loadedBundle) {
            continue;
          }
          loadedAny = true;
          logSupportSnapshotIfReady(loadedBundle.version);
        }
        if (!loadedAny) {
          return;
        }
      }
      await syncAllOpenDocumentGrammarLanguages();
      workspaceSymbols.scheduleRebuildWithReadyBundle("full");
    })();
    diagnostics.refreshAllDocuments();
  });

  promoteOpenPlaintextDocuments();
}
