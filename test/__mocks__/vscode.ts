import { vi } from "vitest";

export class Disposable {
  constructor(private readonly callOnDispose: () => unknown) {}

  static from(...disposables: Array<{ dispose: () => unknown }>): Disposable {
    return new Disposable(() => disposables.forEach((entry) => entry.dispose()));
  }

  dispose(): void {
    this.callOnDispose();
  }
}

export interface MockExtension {
  id: string;
  extensionPath: string;
  packageJSON: unknown;
}

let mockExtensions: MockExtension[] = [];
const extensionChangeListeners: Array<() => void> = [];

/** Replaces the enabled extensions without notifying listeners. */
export function setMockExtensions(installed: MockExtension[]): void {
  mockExtensions = installed;
}

export function triggerMockExtensionsChange(): void {
  for (const listener of [...extensionChangeListeners]) {
    listener();
  }
}

export const extensions = {
  get all() {
    return mockExtensions;
  },
  getExtension(id: string) {
    return mockExtensions.find((entry) => entry.id.toLowerCase() === id.toLowerCase());
  },
  onDidChange(listener: () => void) {
    extensionChangeListeners.push(listener);
    return {
      dispose: () => {
        const index = extensionChangeListeners.indexOf(listener);
        if (index >= 0) {
          extensionChangeListeners.splice(index, 1);
        }
      },
    };
  },
};

export class Position {
  constructor(
    public line: number,
    public character: number,
  ) {}
}

export class Range {
  start: Position;
  end: Position;

  constructor(start: Position, end: Position);
  constructor(startLine: number, startChar: number, endLine: number, endChar: number);
  constructor(
    startLineOrPosition: number | Position,
    startCharOrPosition: number | Position,
    endLine?: number,
    endChar?: number,
  ) {
    if (typeof startLineOrPosition === "object" && typeof startCharOrPosition === "object") {
      this.start = new Position(startLineOrPosition.line, startLineOrPosition.character);
      this.end = new Position(startCharOrPosition.line, startCharOrPosition.character);
      return;
    }
    this.start = new Position(startLineOrPosition as number, startCharOrPosition as number);
    this.end = new Position(endLine as number, endChar as number);
  }
}

export class Selection extends Range {
  constructor(start: Position, end: Position) {
    super(start.line, start.character, end.line, end.character);
  }
}

export class Diagnostic {
  source?: string;
  code?: string | { value: string | number; target?: unknown };
  tags?: number[];
  relatedInformation?: DiagnosticRelatedInformation[];

  constructor(
    public range: Range,
    public message: string,
    public severity?: number,
  ) {}
}

export const DiagnosticSeverity = {
  Error: 0,
  Warning: 1,
  Information: 2,
  Hint: 3,
};

export const DiagnosticTag = {
  Unnecessary: 1,
  Deprecated: 2,
};

export class CodeAction {
  diagnostics?: Diagnostic[];
  edit?: WorkspaceEdit;
  isPreferred?: boolean;

  constructor(
    public title: string,
    public kind?: string,
  ) {}
}

export const CodeActionKind = {
  QuickFix: "quickfix",
};

export class CompletionItem {
  detail?: string;
  documentation?: MarkdownString;

  constructor(
    public label: string,
    public kind?: number,
  ) {}
}

export const CompletionItemTag = { Deprecated: 1 };
export const CompletionItemKind = {
  Value: 12,
  Keyword: 14,
  Module: 19,
  Function: 3,
  File: 17,
};

export class Hover {
  constructor(
    public contents: unknown,
    public range?: Range,
  ) {}
}

function appendEscapedMarkdownCodeBlockFence(code: string, langId: string): string {
  const longestFenceLength =
    code.match(/^`+/gm)?.reduce((a, b) => (a.length > b.length ? a : b), "").length ?? 0;
  const desiredFenceLength = longestFenceLength >= 3 ? longestFenceLength + 1 : 3;
  return [
    `${"`".repeat(desiredFenceLength)}${langId}`,
    code,
    `${"`".repeat(desiredFenceLength)}`,
  ].join("\n");
}

export class MarkdownString {
  isTrusted?: boolean | { enabledCommands: string[] };

  constructor(public value = "") {}

  appendText(text: string): MarkdownString {
    this.value += text.replace(/[\\`*_{}[\]()#+.!-]/g, "\\$&");
    return this;
  }

  appendMarkdown(text: string): MarkdownString {
    this.value += text;
    return this;
  }

  appendCodeblock(value: string, language = ""): MarkdownString {
    this.value += `\n${appendEscapedMarkdownCodeBlockFence(value, language)}\n`;
    return this;
  }
}

export class DocumentSymbol {
  constructor(
    public name: string,
    public detail: string,
    public kind: number,
    public range: Range,
    public selectionRange: Range,
  ) {}
}

export class FoldingRange {
  constructor(
    public start: number,
    public end: number,
    public kind?: number,
  ) {}
}

export const FoldingRangeKind = { Region: 1 };

export class DocumentHighlight {
  constructor(
    public range: Range,
    public kind?: number,
  ) {}
}

export const DocumentHighlightKind = { Text: 0, Read: 1, Write: 2 };

export class ParameterInformation {
  constructor(
    public label: string | [number, number],
    public documentation?: MarkdownString,
  ) {}
}

export class SignatureInformation {
  parameters: ParameterInformation[] = [];

  constructor(
    public label: string,
    public documentation?: MarkdownString,
  ) {}
}

export interface SignatureHelp {
  signatures: SignatureInformation[];
  activeSignature: number;
  activeParameter: number;
}

export class SymbolInformation {
  constructor(
    public name: string,
    public kind: number,
    public containerName: string,
    public location: Location,
  ) {}
}

export const SymbolKind = {
  Namespace: 1,
  Class: 5,
  Interface: 8,
  Module: 19,
  Field: 8,
  Struct: 22,
  Method: 6,
};

export class EventEmitter<T = void> {
  private listeners: Array<(event: T) => void> = [];
  readonly event = (listener: (event: T) => void) => {
    this.listeners.push(listener);
    return {
      dispose: () => {
        this.listeners = this.listeners.filter((entry) => entry !== listener);
      },
    };
  };
  fire(event: T): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
  dispose(): void {
    this.listeners = [];
  }
}

export class SemanticTokensLegend {
  constructor(
    public tokenTypes: string[],
    public tokenModifiers: string[] = [],
  ) {}
}

export class SemanticTokensBuilder {
  private data: number[] = [];
  private prevLine = 0;
  private prevChar = 0;

  constructor(_legend?: SemanticTokensLegend) {}

  push(line: number, char: number, length: number, tokenType: number, tokenModifiers = 0): void {
    const deltaLine = line - this.prevLine;
    const deltaStart = deltaLine === 0 ? char - this.prevChar : char;
    this.data.push(deltaLine, deltaStart, length, tokenType, tokenModifiers);
    this.prevLine = line;
    this.prevChar = char;
  }

  build(): SemanticTokens {
    return new SemanticTokens(new Uint32Array(this.data));
  }
}

export class SemanticTokens {
  constructor(public data: Uint32Array) {}
}

export class Location {
  constructor(
    public uri: unknown,
    public range: Range,
  ) {}
}

export class DiagnosticRelatedInformation {
  constructor(
    public location: Location,
    public message: string,
  ) {}
}

export class LocationLink {
  constructor(
    public targetUri: unknown,
    public targetRange: Range,
    public targetSelectionRange?: Range,
    public originSelectionRange?: Range,
  ) {}
}

export class WorkspaceEdit {
  edits: Array<{ uri: unknown; range: Range; newText: string }> = [];
  insertions: Array<{ uri: unknown; position: Position; newText: string }> = [];

  get size(): number {
    return this.edits.length + this.insertions.length;
  }

  replace(uri: unknown, range: Range, newText: string): void {
    this.edits.push({ uri, range, newText });
  }

  insert(uri: unknown, position: Position, newText: string): void {
    this.insertions.push({ uri, position, newText });
  }
}

export interface ReferenceContext {
  includeDeclaration: boolean;
}

export class TextEdit {
  static replace(range: Range, newText: string) {
    return { range, newText };
  }
}

export const StatusBarAlignment = { Right: 2 };

export class StatusBarItem {
  text = "";
  tooltip = "";
  command?: string;
  show = vi.fn();
  hide = vi.fn();
  dispose = vi.fn();
}

export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 };

export class FileSystemError extends Error {
  readonly code: string;

  constructor(message: string, code: string) {
    super(message);
    this.name = code;
    this.code = code;
  }

  static FileNotFound(
    messageOrUri: string | { fsPath?: string; toString: () => string },
  ): FileSystemError {
    const message =
      typeof messageOrUri === "string"
        ? messageOrUri
        : `EntryNotFound (FileSystemError): ${messageOrUri.fsPath ?? messageOrUri.toString()}`;
    return new FileSystemError(message, "FileNotFound");
  }

  static FilePermissionDenied(
    messageOrUri: string | { fsPath?: string; toString: () => string },
  ): FileSystemError {
    const message =
      typeof messageOrUri === "string"
        ? messageOrUri
        : `NoPermissions (FileSystemError): ${messageOrUri.fsPath ?? messageOrUri.toString()}`;
    return new FileSystemError(message, "FilePermissionDenied");
  }
}

export class RelativePattern {
  baseUri: { fsPath?: string; toString: () => string };

  constructor(
    base: {
      uri?: { fsPath?: string; toString: () => string };
      fsPath?: string;
      toString?: () => string;
    },
    public pattern: string,
  ) {
    this.baseUri =
      "uri" in base && base.uri
        ? base.uri
        : { fsPath: base.fsPath, toString: () => base.toString?.() ?? base.fsPath ?? "" };
  }
}

const configValues = new Map<string, unknown>();
const configListeners: Array<
  (event: {
    affectsConfiguration: (section: string, resource?: { toString: () => string }) => boolean;
  }) => void
> = [];
const workspaceFolderChangeListeners: Array<
  (event: {
    added: NonNullable<typeof mockWorkspaceFolders>;
    removed: NonNullable<typeof mockWorkspaceFolders>;
  }) => void
> = [];
const activeEditorListeners: Array<() => void> = [];
const textDocumentChangeListeners: Array<
  (event: { document: (typeof mockTextDocuments)[0] }) => void
> = [];
const openTextDocumentListeners: Array<(doc: (typeof mockTextDocuments)[0]) => void> = [];
const closeTextDocumentListeners: Array<(doc: (typeof mockTextDocuments)[0]) => void> = [];
const mockWorkspaceFiles = new Map<string, string>();
const mockWorkspaceFileStats = new Map<string, { mtime: number; size: number }>();
const mockWorkspaceReadFailures = new Set<string>();

export let mockTextDocuments: Array<{
  uri: { toString: () => string };
  languageId: string;
  version: number;
  lineCount: number;
  lineAt: (line: number) => { text: string };
  getText: (range?: Range) => string;
  positionAt: (offset: number) => Position;
}> = [];

export let mockActiveTextEditor: { document: (typeof mockTextDocuments)[0] } | undefined;
export let mockWorkspaceFolders:
  Array<{ uri: { fsPath?: string; toString: () => string }; name?: string }> | undefined;

export function resetVscodeMock(): void {
  configValues.clear();
  mockWorkspaceFiles.clear();
  mockWorkspaceFileStats.clear();
  mockWorkspaceReadFailures.clear();
  configListeners.length = 0;
  mockExtensions = [];
  extensionChangeListeners.length = 0;
  workspaceFolderChangeListeners.length = 0;
  activeEditorListeners.length = 0;
  textDocumentChangeListeners.length = 0;
  openTextDocumentListeners.length = 0;
  closeTextDocumentListeners.length = 0;
  mockTextDocuments = [];
  mockActiveTextEditor = undefined;
  mockWorkspaceFolders = undefined;
  diagnosticCollections.length = 0;
  registeredCommands.clear();
  registeredDisposables.length = 0;
  lastQuickPickItems = undefined;
  lastQuickPickResult = undefined;
  lastInfoMessageResult = undefined;
  lastOutputChannel = undefined;
  window.showErrorMessage.mockClear();
  window.showWarningMessage.mockClear();
}

export function setMockActiveTextEditor(editor: typeof mockActiveTextEditor): void {
  mockActiveTextEditor = editor;
}

export function setMockWorkspaceFolders(folders: typeof mockWorkspaceFolders): void {
  mockWorkspaceFolders = folders;
}

export function setMockQuickPickResult(result: typeof lastQuickPickResult): void {
  lastQuickPickResult = result;
}

export function setMockInfoMessageResult(result: typeof lastInfoMessageResult): void {
  lastInfoMessageResult = result;
}

export function setMockConfig(section: string, key: string, value: unknown): void {
  configValues.set(`${section}.${key}`, value);
}

export function setMockConfigForUri(
  resource: { toString: () => string },
  section: string,
  key: string,
  value: unknown,
): void {
  configValues.set(`${uriKey(resource)}::${section}.${key}`, value);
}

function readMockConfig<T>(
  section: string,
  key: string,
  resource: { toString: () => string } | undefined,
  defaultValue?: T,
): T {
  if (resource) {
    const scoped = configValues.get(`${uriKey(resource)}::${section}.${key}`);
    if (scoped !== undefined) {
      return scoped as T;
    }
  }
  const value = configValues.get(`${section}.${key}`);
  return (value !== undefined ? value : defaultValue) as T;
}

export function setMockWorkspaceFile(path: string, content: string): void {
  mockWorkspaceFiles.set(path, content);
  mockWorkspaceFileStats.set(path, { mtime: Date.now(), size: content.length });
}

export function removeMockWorkspaceFile(path: string): void {
  mockWorkspaceFiles.delete(path);
  mockWorkspaceFileStats.delete(path);
  mockWorkspaceReadFailures.delete(path);
}

export function setMockWorkspaceFileStat(path: string, mtime: number, size: number): void {
  mockWorkspaceFileStats.set(path, { mtime, size });
}

export function setMockWorkspaceReadFailure(path: string, failing: boolean): void {
  if (failing) {
    mockWorkspaceReadFailures.add(path);
  } else {
    mockWorkspaceReadFailures.delete(path);
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}

function globPatternToRegExp(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, "/");
  let source = "";
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (ch === "*") {
      const next = normalized[i + 1];
      if (next === "*") {
        const after = normalized[i + 2];
        if (after === "/") {
          source += "(?:.*/)?";
          i += 2;
        } else {
          source += ".*";
          i += 1;
        }
        continue;
      }
      source += "[^/]*";
      continue;
    }
    if (ch === "?") {
      source += "[^/]";
      continue;
    }
    source += escapeRegExp(ch);
  }
  return new RegExp(`^${source}$`, "i");
}

function expandBracePattern(pattern: string): string[] {
  if (!pattern.startsWith("{") || !pattern.endsWith("}")) {
    return [pattern];
  }
  return pattern.slice(1, -1).split(",");
}

function globMatches(pattern: string | undefined, value: string): boolean {
  if (!pattern) {
    return true;
  }
  const normalized = value.replace(/\\/g, "/");
  return expandBracePattern(pattern).some((part) => globPatternToRegExp(part).test(normalized));
}

function uriKey(value: { toString: () => string }): string {
  return value.toString().toLowerCase().replace(/\/+$/, "");
}

function mockFsLookupKeys(uri: { fsPath?: string; toString: () => string }): string[] {
  const keys = new Set<string>();
  const add = (value?: string) => {
    if (!value) {
      return;
    }
    keys.add(value);
    const slashes = value.replace(/\\/g, "/");
    keys.add(slashes);
    if (slashes.startsWith("file://")) {
      const withoutScheme = slashes.replace(/^file:\/\//, "");
      keys.add(withoutScheme);
      keys.add(`file://${withoutScheme}`);
      return;
    }
    keys.add(`file://${slashes}`);
    if (slashes.startsWith("/")) {
      keys.add(`file://${slashes}`);
    } else {
      keys.add(`file:///${slashes}`);
    }
  };
  add(uri.fsPath);
  add(uri.toString());
  return [...keys];
}

function mockFsGet<T>(
  store: Map<string, T>,
  uri: { fsPath?: string; toString: () => string },
): T | undefined {
  for (const key of mockFsLookupKeys(uri)) {
    if (store.has(key)) {
      return store.get(key);
    }
  }
  return undefined;
}

function mockFsHas(
  store: Map<string, unknown> | Set<string>,
  uri: { fsPath?: string; toString: () => string },
): boolean {
  for (const key of mockFsLookupKeys(uri)) {
    if (store.has(key)) {
      return true;
    }
  }
  return false;
}

function relativePatternParts(pattern: string | RelativePattern): {
  base?: string;
  pattern: string;
} {
  if (pattern instanceof RelativePattern) {
    return { base: uriKey(pattern.baseUri), pattern: pattern.pattern };
  }
  return { pattern };
}

function relativePath(base: string | undefined, path: string): string | null {
  if (!base) {
    return path;
  }
  const normalized = path.replace(/\\/g, "/");
  const lower = normalized.toLowerCase();
  if (lower === base) {
    return "";
  }
  if (!lower.startsWith(`${base}/`)) {
    return null;
  }
  return normalized.slice(base.length + 1);
}

export function triggerMockConfigurationChange(section = "haproxy"): void {
  for (const listener of configListeners) {
    listener({
      affectsConfiguration: (s: string) => s === section || section.startsWith(s),
    });
  }
}

export function triggerMockFolderConfigurationChange(
  section: string,
  options: { global?: boolean; folderUris?: string[] } = {},
): void {
  for (const listener of configListeners) {
    listener({
      affectsConfiguration: (s: string, resource?: { toString: () => string }) => {
        if (s !== section && !section.startsWith(s)) {
          return false;
        }
        if (!resource) {
          return options.global ?? Boolean(options.folderUris?.length);
        }
        return options.folderUris?.includes(resource.toString()) ?? false;
      },
    });
  }
}

export function triggerMockWorkspaceFoldersChange(
  added: NonNullable<typeof mockWorkspaceFolders> = [],
  removed: NonNullable<typeof mockWorkspaceFolders> = [],
): void {
  for (const listener of workspaceFolderChangeListeners) {
    listener({ added, removed });
  }
}

export function triggerMockActiveEditorChange(): void {
  for (const listener of activeEditorListeners) {
    listener();
  }
}

export function triggerMockTextDocumentChange(
  doc: (typeof mockTextDocuments)[0] = mockTextDocuments[0] ?? {
    uri: { toString: () => "file:///test.cfg" },
    languageId: "haproxy",
    version: 1,
    lineCount: 1,
    lineAt: () => ({ text: "" }),
    getText: () => "",
  },
): void {
  for (const listener of textDocumentChangeListeners) {
    listener({ document: doc });
  }
}

export function triggerMockCloseTextDocument(
  doc: (typeof mockTextDocuments)[0] = mockTextDocuments[0] ?? {
    uri: { toString: () => "file:///test.cfg" },
    languageId: "haproxy",
    version: 1,
    lineCount: 1,
    lineAt: () => ({ text: "" }),
    getText: () => "",
  },
): void {
  for (const listener of closeTextDocumentListeners) {
    listener(doc);
  }
}

export function triggerMockOpenTextDocument(
  doc: (typeof mockTextDocuments)[0] = mockTextDocuments[0] ?? {
    uri: { toString: () => "file:///test.cfg" },
    languageId: "haproxy",
    version: 1,
    lineCount: 1,
    lineAt: () => ({ text: "" }),
    getText: () => "",
  },
): void {
  for (const listener of openTextDocumentListeners) {
    listener(doc);
  }
}

export class OutputChannel {
  lines: string[] = [];
  appendLine = vi.fn((value: string) => {
    this.lines.push(value);
  });
  append = vi.fn((value: string) => {
    this.lines.push(value);
  });
  clear = vi.fn();
  show = vi.fn();
  hide = vi.fn();
  dispose = vi.fn();
}

export let lastOutputChannel: OutputChannel | undefined;
export let lastQuickPickItems: unknown;
export let lastQuickPickResult: { label: string; version?: string; edition?: string } | undefined;
export let lastInfoMessageResult: string | undefined;

const registeredCommands = new Map<string, (...args: unknown[]) => unknown>();
const registeredDisposables: Array<{ dispose: () => void }> = [];
const diagnosticCollections: Array<{
  set: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
}> = [];

export function getRegisteredCommand(name: string) {
  return registeredCommands.get(name);
}

export function getLastDiagnosticCollection() {
  return diagnosticCollections[diagnosticCollections.length - 1];
}

export const workspace = {
  getConfiguration(section: string, resource?: { toString: () => string }) {
    return {
      get<T>(key: string, defaultValue?: T): T {
        return readMockConfig(section, key, resource, defaultValue);
      },
      update(key: string, value: unknown, _target?: number) {
        if (resource) {
          configValues.set(`${uriKey(resource)}::${section}.${key}`, value);
          return;
        }
        configValues.set(`${section}.${key}`, value);
      },
    };
  },
  get textDocuments() {
    return mockTextDocuments;
  },
  get workspaceFolders() {
    return mockWorkspaceFolders;
  },
  findFiles(
    include: string | RelativePattern,
    exclude?: string | RelativePattern,
    maxResults?: number,
  ) {
    const includeParts = relativePatternParts(include);
    const excludeParts = exclude ? relativePatternParts(exclude) : undefined;
    const cfgOnly = includeParts.pattern.includes(".cfg");
    const uris = [...mockWorkspaceFiles.keys()]
      .filter((path) => !cfgOnly || path.endsWith(".cfg"))
      .filter((path) => {
        if (includeParts.base) {
          const rel = relativePath(includeParts.base, path);
          return rel !== null && globMatches(includeParts.pattern, rel);
        }
        return globMatches(includeParts.pattern, path.replace(/^file:\/\//, ""));
      })
      .filter((path) => {
        if (!excludeParts) {
          return true;
        }
        const rel = relativePath(excludeParts.base, path);
        return rel === null || !globMatches(excludeParts.pattern, rel);
      })
      .slice(0, maxResults)
      .map((path) => Uri.file(path));
    return Promise.resolve(uris);
  },
  getWorkspaceFolder(uri: { toString: () => string }) {
    const key = uriKey(uri);
    return mockWorkspaceFolders
      ?.filter((folder) => {
        const folderKey = uriKey(folder.uri);
        return key === folderKey || key.startsWith(`${folderKey}/`);
      })
      .sort((left, right) => uriKey(right.uri).length - uriKey(left.uri).length)[0];
  },
  asRelativePath(
    uri: { fsPath?: string; toString: () => string },
    includeWorkspaceFolder?: boolean,
  ) {
    const normalizedPath = (uri.fsPath ?? uri.toString())
      .replace(/^file:\/\/+/, "/")
      .replace(/\\/g, "/");
    const folder = this.getWorkspaceFolder(uri);
    if (!folder) {
      return normalizedPath;
    }
    const normalizedFolder = (folder.uri.fsPath ?? folder.uri.toString())
      .replace(/^file:\/\/+/, "/")
      .replace(/\\/g, "/");
    const relative = relativePath(normalizedFolder.toLowerCase(), normalizedPath);
    if (relative === null) {
      return normalizedPath;
    }
    return includeWorkspaceFolder && mockWorkspaceFolders && mockWorkspaceFolders.length > 1
      ? `${folder.name ?? "workspace"}/${relative}`
      : relative;
  },
  fs: {
    stat(uri: { fsPath?: string; toString: () => string }) {
      const stat = mockFsGet(mockWorkspaceFileStats, uri);
      if (!stat) {
        return Promise.reject(FileSystemError.FileNotFound(uri));
      }
      return Promise.resolve({ mtime: stat.mtime, size: stat.size });
    },
    readFile(uri: { fsPath?: string; toString: () => string }) {
      if (mockFsHas(mockWorkspaceReadFailures, uri)) {
        return Promise.reject(FileSystemError.FilePermissionDenied(uri));
      }
      if (!mockFsHas(mockWorkspaceFiles, uri)) {
        return Promise.reject(FileSystemError.FileNotFound(uri));
      }
      const content = mockFsGet(mockWorkspaceFiles, uri) ?? "";
      return Promise.resolve(new TextEncoder().encode(content));
    },
  },
  openTextDocument(_uri: unknown) {
    return Promise.resolve(mockTextDocuments[0]);
  },
  createFileSystemWatcher(_globPattern: unknown) {
    const listeners = {
      create: [] as Array<(uri: { fsPath?: string; toString: () => string }) => void>,
      change: [] as Array<(uri: { fsPath?: string; toString: () => string }) => void>,
      delete: [] as Array<(uri: { fsPath?: string; toString: () => string }) => void>,
    };
    return {
      onDidCreate(listener: (uri: { fsPath?: string; toString: () => string }) => void) {
        listeners.create.push(listener);
        return { dispose: () => {} };
      },
      onDidChange(listener: (uri: { fsPath?: string; toString: () => string }) => void) {
        listeners.change.push(listener);
        return { dispose: () => {} };
      },
      onDidDelete(listener: (uri: { fsPath?: string; toString: () => string }) => void) {
        listeners.delete.push(listener);
        return { dispose: () => {} };
      },
      dispose: vi.fn(),
      triggerCreate(
        uri: { fsPath?: string; toString: () => string } = Uri.file("file:///test.cfg"),
      ) {
        for (const listener of listeners.create) {
          listener(uri);
        }
      },
      triggerChange(
        uri: { fsPath?: string; toString: () => string } = Uri.file("file:///test.cfg"),
      ) {
        for (const listener of listeners.change) {
          listener(uri);
        }
      },
      triggerDelete(
        uri: { fsPath?: string; toString: () => string } = Uri.file("file:///test.cfg"),
      ) {
        for (const listener of listeners.delete) {
          listener(uri);
        }
      },
    };
  },
  onDidChangeConfiguration(
    listener: (event: { affectsConfiguration: (section: string) => boolean }) => void,
  ) {
    configListeners.push(listener);
    return {
      dispose: () => {
        const index = configListeners.indexOf(listener);
        if (index >= 0) {
          configListeners.splice(index, 1);
        }
      },
    };
  },
  onDidChangeWorkspaceFolders(
    listener: (event: {
      added: NonNullable<typeof mockWorkspaceFolders>;
      removed: NonNullable<typeof mockWorkspaceFolders>;
    }) => void,
  ) {
    workspaceFolderChangeListeners.push(listener);
    return { dispose: () => {} };
  },
  onDidOpenTextDocument(listener: (doc: (typeof mockTextDocuments)[0]) => void) {
    openTextDocumentListeners.push(listener);
    for (const doc of mockTextDocuments) {
      listener(doc);
    }
    return { dispose: () => {} };
  },
  onDidChangeTextDocument(listener: (event: { document: (typeof mockTextDocuments)[0] }) => void) {
    textDocumentChangeListeners.push(listener);
    return { dispose: () => {} };
  },
  onDidSaveTextDocument(_listener: (doc: (typeof mockTextDocuments)[0]) => void) {
    return { dispose: () => {} };
  },
  onDidCloseTextDocument(listener: (doc: (typeof mockTextDocuments)[0]) => void) {
    closeTextDocumentListeners.push(listener);
    return { dispose: () => {} };
  },
};

export const window = {
  get visibleTextEditors() {
    return [] as unknown[];
  },
  onDidChangeVisibleTextEditors() {
    return { dispose: () => {} };
  },
  onDidChangeTextEditorVisibleRanges() {
    return { dispose: () => {} };
  },
  get activeTextEditor() {
    return mockActiveTextEditor;
  },
  createStatusBarItem(_alignment?: number, _priority?: number) {
    return new StatusBarItem();
  },
  createOutputChannel(name: string) {
    const channel = new OutputChannel();
    channel.appendLine(`[channel:${name}]`);
    lastOutputChannel = channel;
    return channel;
  },
  showTextDocument(document: (typeof mockTextDocuments)[0], _options?: unknown) {
    return Promise.resolve({ document, selection: undefined });
  },
  onDidChangeActiveTextEditor(listener: () => void) {
    activeEditorListeners.push(listener);
    return { dispose: () => {} };
  },
  showInformationMessage(_message: string, ...actions: string[]) {
    return Promise.resolve(lastInfoMessageResult ?? actions[0]);
  },
  showWarningMessage: vi.fn().mockResolvedValue(undefined),
  showErrorMessage: vi.fn().mockResolvedValue(undefined),
  showQuickPick(items: Array<{ label: string; picked?: boolean }>, _options?: unknown) {
    lastQuickPickItems = items;
    return Promise.resolve(lastQuickPickResult);
  },
};

export const languages = {
  match: (_selector: unknown, _document: unknown): number => 0,
  setTextDocumentLanguage: vi.fn(
    (document: { languageId: string }, languageId: string): Promise<void> => {
      Object.defineProperty(document, "languageId", {
        value: languageId,
        writable: true,
        configurable: true,
      });
      for (const listener of closeTextDocumentListeners) {
        listener(document as (typeof mockTextDocuments)[0]);
      }
      for (const listener of openTextDocumentListeners) {
        listener(document as (typeof mockTextDocuments)[0]);
      }
      return Promise.resolve();
    },
  ),
  createDiagnosticCollection(_name: string) {
    const collection = {
      set: vi.fn(),
      delete: vi.fn(),
      dispose: vi.fn(),
    };
    diagnosticCollections.push(collection);
    return collection;
  },
  registerCompletionItemProvider(_selector: unknown, provider: unknown, ..._triggers: string[]) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerCodeActionsProvider(_selector: unknown, provider: unknown, _metadata?: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerHoverProvider(_selector: unknown, provider: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerDocumentFormattingEditProvider(_selector: unknown, provider: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerDocumentRangeFormattingEditProvider(_selector: unknown, provider: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerDocumentSymbolProvider(_selector: unknown, provider: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerFoldingRangeProvider(_selector: unknown, provider: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerDefinitionProvider(_selector: unknown, provider: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerReferenceProvider(_selector: unknown, provider: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerRenameProvider(_selector: unknown, provider: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerWorkspaceSymbolProvider(provider: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerDocumentHighlightProvider(_selector: unknown, provider: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerSignatureHelpProvider(_selector: unknown, provider: unknown, ..._triggers: string[]) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
  registerDocumentSemanticTokensProvider(_selector: unknown, provider: unknown) {
    registeredDisposables.push({ dispose: () => {} });
    return { provider, dispose: () => {} };
  },
};

export const commands = {
  registerCommand(name: string, handler: (...args: unknown[]) => unknown) {
    registeredCommands.set(name, handler);
    return { dispose: () => {} };
  },
  executeCommand: vi.fn(() => Promise.resolve(undefined)),
};

export const Uri = {
  parse(value: string) {
    const match = /^([^:]+):/.exec(value);
    return {
      toString: () => value,
      fsPath: value.replace(/^file:\/\//, ""),
      scheme: match?.[1] ?? "file",
    };
  },
  file(value: string) {
    const fsPath = value
      .replace(/^file:\/\//, "")
      .replace(/\//g, process.platform === "win32" ? "\\" : "/");
    const normalized = value.startsWith("file://") ? value : `file://${value.replace(/\\/g, "/")}`;
    return {
      toString: () => normalized,
      fsPath,
      scheme: "file",
    };
  },
};

export function createMockExtensionContext(extensionPath: string) {
  return {
    extensionPath,
    extension: {
      packageJSON: {
        version: "0.17.1",
      },
    },
    subscriptions: registeredDisposables,
  };
}
