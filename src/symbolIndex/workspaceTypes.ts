/** Shared types for workspace symbol indexes, settings, and rebuild scopes. */
import type * as vscode from "vscode";
import type { WorkspaceEntrySkipReason } from "../extension/outputChannel";

import type { SymbolIndex, SymbolKind, SymbolSite } from "./types";

export interface WorkspaceSymbolSettings {
  enabled: boolean;
  include: string[];
  exclude: string[];
  roots: string[];
  maxFiles: number;
  maxTotalLines: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxLineBytes: number;
  debounceMs: number;
}

export type WorkspaceRebuildScope = "full" | "content" | "incremental" | "none";

export interface WorkspaceRebuildOptions {
  scope?: WorkspaceRebuildScope;
  document?: vscode.TextDocument;
  uri?: vscode.Uri;
}

export interface WorkspaceSymbolSite extends SymbolSite {
  uri: vscode.Uri;
  uriKey: string;
}

export interface SectionRange {
  endLine: number;
  endColumn: number;
  headerKeyword: string;
}

export interface WorkspaceDocumentSymbols {
  uri: vscode.Uri;
  uriKey: string;
  version: number | null;
  fingerprint: string;
  diskStatKey: string | null;
  byteLength: number;
  lineCount: number;
  lineTexts: string[];
  firstTokens: string[];
  /** Cross-file diagnostic inputs that can change without moving any symbols. */
  defaultsFingerprint?: string;
  localpeer?: string;
  index: SymbolIndex;
  sectionRangesByStartLine: Map<number, SectionRange>;
}

export interface WorkspaceSymbolIndex {
  totalLines: number;
  totalBytes: number;
  generation: number;
  /** Monotonic id for published graph contents; used to invalidate diagnostics caches. */
  revision: number;
  capped: boolean;
  capReason?: string;
  /** Keep rejected URIs so editing one can recover without rediscovering the folder. */
  skipped?: ReadonlyMap<string, WorkspaceEntrySkipReason>;
  /** True when eligible files were skipped for line, size, or read limits. */
  incomplete: boolean;
  documents: Map<string, WorkspaceDocumentSymbols>;
  definitions: Map<string, WorkspaceSymbolSite[]>;
  references: WorkspaceSymbolSite[];
  referencesByKey: Map<string, WorkspaceSymbolSite[]>;
  scopedSymbolKinds: Set<SymbolKind>;
}

export interface WorkspaceIndexChangeEvent {
  scope: WorkspaceRebuildScope;
  document?: vscode.TextDocument;
  /** Target of a folder rebuild; absent only for a workspace-wide reset. */
  uri?: vscode.Uri;
}

export interface FolderRef {
  folder: vscode.WorkspaceFolder | undefined;
  folderKey: string;
}
