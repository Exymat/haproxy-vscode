/** Finds explicitly configured settings supplied by local or workspace defaults. */
import type { Uri } from "vscode";

import {
  recordDependencyDefault,
  type DependencyDefaults,
  type DependencySetting,
} from "../language/sectionDependencies";
import { workspaceUriKey } from "../core/uriKey";
import {
  defaultsSectionName,
  parseSectionHeader,
  ParsedSectionHeader,
} from "../language/sectionUtils";
import { sectionKeywordSet } from "../schema/keywords";
import { sectionHeaderSet } from "../schema/layout";
import { HaproxySchema } from "../schema/types";
import type { WorkspaceDocumentSymbols, WorkspaceSymbolIndex } from "../symbolIndex/workspaceTypes";
import { conditionalBranchInfoForDocument } from "./conditionalDirectives";
import { DefaultsInheritance } from "./defaultsInheritance";
import type { DocumentAnalysis } from "./documentAnalysis";
import { parseDocumentLines, ParsedLine, ParsedToken } from "./index";
import { unquoteConfigToken } from "./tokenUtils";
import { isRuntimeMode } from "./sectionMode";

interface SectionSettings {
  header: ParsedSectionHeader;
  headerLine: number;
  uri: Uri;
  uriKey: string;
  parent: SectionSettings | null | undefined;
  dependencies?: DependencyDefaults;
  local: Map<string, InheritedSetting | null>;
}

interface FileSettings {
  sections: Map<number, SectionSettings>;
  defaults: DefaultsInheritance<SectionSettings | null>;
}

export interface InheritedSetting {
  keyword: string;
  value: string;
  profileName: string | null;
  uri: Uri;
  line: number;
  column: number;
}

export interface ResolvedSectionSettings {
  resolved: boolean;
  header: ParsedSectionHeader;
  headerLine: number;
  local: Map<string, InheritedSetting | null>;
  effective: Map<string, InheritedSetting>;
  dependencyDefaults: DependencyDefaults;
  uncertain: Set<string>;
  parent: {
    header: ParsedSectionHeader;
    headerLine: number;
    uri: Uri;
  } | null;
}

type SettingsTracker = (
  tokens: ParsedToken[],
  schema: HaproxySchema,
) => { keyword: string; value: string | undefined } | undefined;

const documentSettingsCache = new WeakMap<DocumentAnalysis, FileSettings>();
const completenessSettingsCache = new WeakMap<DocumentAnalysis, FileSettings>();
const indexedSettingsCache = new WeakMap<
  WorkspaceDocumentSymbols,
  WeakMap<HaproxySchema, FileSettings>
>();
const indexedCompletenessCache = new WeakMap<
  WorkspaceDocumentSymbols,
  WeakMap<HaproxySchema, FileSettings>
>();
const workspaceSettingsCache = new WeakMap<
  WorkspaceSymbolIndex,
  WeakMap<HaproxySchema, Map<string, FileSettings>>
>();
const workspaceCompletenessCache = new WeakMap<
  WorkspaceSymbolIndex,
  WeakMap<HaproxySchema, Map<string, FileSettings>>
>();

function hoverTrackedKeyword(tokens: ParsedToken[]): string | undefined {
  const directive = tokens[0]?.text.toLowerCase();
  if (directive === "mode") {
    return directive;
  }
  if (directive === "timeout" && tokens[1]) {
    return `timeout ${tokens[1].text.toLowerCase()}`;
  }
  return undefined;
}

function hoverSettingValue(
  keyword: string,
  tokens: ParsedToken[],
  schema: HaproxySchema,
): string | undefined {
  if (keyword === "mode") {
    const value = tokens[1]?.text;
    return tokens.length === 2 && isRuntimeMode(value.toLowerCase(), schema) ? value : undefined;
  }
  return tokens.length === 3 ? tokens[2].text : undefined;
}

function hoverTracker(
  tokens: ParsedToken[],
  schema: HaproxySchema,
): { keyword: string; value: string | undefined } | undefined {
  const keyword = hoverTrackedKeyword(tokens);
  if (!keyword) {
    return undefined;
  }
  return { keyword, value: hoverSettingValue(keyword, tokens, schema) };
}

function completenessCheckOption(
  tokens: ParsedToken[],
): { keyword: string; value: string } | undefined {
  const t0 = tokens[0]?.text.toLowerCase();
  const t1 = tokens[1]?.text.toLowerCase();
  const t2 = tokens[2]?.text.toLowerCase();
  if (t0 === "option" && (t1 === "httpchk" || t1 === "tcp-check")) {
    return { keyword: `option ${t1}`, value: "on" };
  }
  if (t0 === "no" && t1 === "option" && (t2 === "httpchk" || t2 === "tcp-check")) {
    return { keyword: `option ${t2}`, value: "off" };
  }
  return undefined;
}

function completenessTracker(
  tokens: ParsedToken[],
  schema: HaproxySchema,
): { keyword: string; value: string | undefined } | undefined {
  const t0 = tokens[0]?.text.toLowerCase();
  const t1 = tokens[1]?.text.toLowerCase();

  if (t0 === "mode") {
    return hoverTracker(tokens, schema);
  }
  if (t0 === "timeout" && t1) {
    return { keyword: `timeout ${t1}`, value: tokens[2] && unquoteConfigToken(tokens[2].text) };
  }
  if (t0 === "disabled" || t0 === "enabled") {
    return { keyword: "disabled", value: t0 === "disabled" ? "on" : "off" };
  }
  if (t0 === "log-format" || t0 === "log-format-sd") {
    return { keyword: t0, value: tokens[1]?.text };
  }
  if (t0 === "log") {
    return { keyword: "log", value: tokens.length >= 2 ? "on" : undefined };
  }
  if (t0 === "no" && t1 === "log") {
    return { keyword: "log", value: "off" };
  }
  if (t0 === "http-check" || t0 === "tcp-check") {
    return { keyword: t0, value: "on" };
  }
  return completenessCheckOption(tokens);
}

function keywordAllowed(
  schema: HaproxySchema,
  sectionType: string,
  keyword: string,
  completeness: boolean,
): boolean {
  const allowed = sectionKeywordSet(schema, sectionType);
  if (allowed.has(keyword)) {
    return true;
  }
  if (!completeness) {
    return false;
  }
  const prefix = `${keyword} `;
  for (const candidate of allowed) {
    if (candidate.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function recordSetting(
  current: SectionSettings,
  line: ParsedLine,
  schema: HaproxySchema,
  tracker: SettingsTracker,
  completeness: boolean,
  certain: boolean,
  uri: Uri,
): void {
  if (completeness && current.header.sectionType === defaultsSectionName(schema)) {
    recordDependencyDefault(
      (current.dependencies ??= new Map<string, DependencySetting | null>()),
      schema,
      line,
      certain,
      uri,
      current.header.name,
    );
  }
  const tracked = tracker(line.tokens, schema);
  if (
    !tracked ||
    !keywordAllowed(schema, current.header.sectionType, tracked.keyword, completeness)
  ) {
    return;
  }
  const value = certain ? tracked.value : undefined;
  // An uncertain or incomplete declaration can mask an earlier setting.
  current.local.set(
    tracked.keyword,
    value === undefined
      ? null
      : {
          keyword: tracked.keyword,
          value,
          profileName: current.header.name,
          uri,
          line: line.line,
          column: line.tokens[0].start,
        },
  );
}

// Incremental parsing preserves token-array identity even when a line moves.
// Cache only local declarations. Always re-link defaults in current file order.
interface LocalSection {
  schema: HaproxySchema;
  lines: ParsedToken[][];
  start: number;
  local: SectionSettings["local"];
  dependencies?: DependencyDefaults;
}
const hoverSections = new WeakMap<ParsedToken[], LocalSection>();
const completenessSections = new WeakMap<ParsedToken[], LocalSection>();

function reuseLocalSettings(current: SectionSettings, old: LocalSection): void {
  const delta = current.headerLine - old.start;
  current.dependencies = old.dependencies;
  if (delta && old.dependencies) {
    current.dependencies = new Map(
      [...old.dependencies].map(([key, setting]) => [
        key,
        setting && { ...setting, line: setting.line + delta },
      ]),
    );
  }
  if (!delta) {
    current.local = old.local;
    return;
  }
  for (const [key, value] of old.local) {
    current.local.set(key, value && { ...value, line: value.line + delta });
  }
}

function analyzeSection(
  current: SectionSettings,
  parsed: ParsedLine[],
  schema: HaproxySchema,
  tracker: SettingsTracker,
  completeness: boolean,
): number {
  const start = current.headerLine;
  let end = start + 1;
  while (end < parsed.length && !parsed[end].isSectionHeader) end++;
  const cache = completeness ? completenessSections : hoverSections;
  const key = parsed[start].tokens;
  const old = cache.get(key);
  if (
    old?.schema === schema &&
    old.lines.length === end - start &&
    old.lines.every((tokens, i) => parsed[start + i].tokens === tokens)
  ) {
    reuseLocalSettings(current, old);
    return end;
  }
  const lines = [key];
  for (let i = start + 1; i < end; i++) {
    lines.push(parsed[i].tokens);
    recordSetting(current, parsed[i], schema, tracker, completeness, true, current.uri);
  }
  cache.set(key, {
    schema,
    lines,
    start,
    local: current.local,
    dependencies: current.dependencies,
  });
  return end;
}

function buildFileSettings(
  uri: Uri,
  parsed: ParsedLine[],
  schema: HaproxySchema,
  tracker: SettingsTracker,
  completeness: boolean,
): FileSettings {
  const uriKey = workspaceUriKey(uri);
  const sections = new Map<number, SectionSettings>();
  const defaults = new DefaultsInheritance<SectionSettings | null>(schema);
  const branches = conditionalBranchInfoForDocument(parsed);
  let current: SectionSettings | undefined;
  let uncertainBoundary = false;

  const simple = branches.every((b) => b.branchState === "active");
  for (let i = 0; i < parsed.length; i++) {
    const line = parsed[i];
    const { branchState } = branches[line.line];
    if (branchState === "inactive") {
      continue;
    }

    const header = parseSectionHeader(line, schema);
    if (header) {
      uncertainBoundary = branchState === "unknown";
      if (uncertainBoundary) {
        defaults.add(header, null);
        continue;
      }
      current = {
        header,
        headerLine: line.line,
        uri,
        uriKey,
        parent: defaults.parentFor(header),
        local: new Map(),
      };
      defaults.add(header, current);
      sections.set(line.line, current);
      if (simple) i = analyzeSection(current, parsed, schema, tracker, completeness) - 1;
      continue;
    }

    if (current)
      recordSetting(
        current,
        line,
        schema,
        tracker,
        completeness,
        branchState === "active" && !uncertainBoundary,
        uri,
      );
  }
  return { sections, defaults };
}

function indexedFileSettings(
  entry: WorkspaceDocumentSymbols,
  schema: HaproxySchema,
  completeness: boolean,
): FileSettings {
  const cache = completeness ? indexedCompletenessCache : indexedSettingsCache;
  let bySchema = cache.get(entry);
  if (!bySchema) {
    bySchema = new WeakMap();
    cache.set(entry, bySchema);
  }
  let file = bySchema.get(schema);
  if (!file) {
    const parsed = parseDocumentLines(entry.lineTexts, {
      sectionHeaders: sectionHeaderSet(schema),
    });
    file = buildFileSettings(
      entry.uri,
      parsed,
      schema,
      completeness ? completenessTracker : hoverTracker,
      completeness,
    );
    bySchema.set(schema, file);
  }
  return file;
}

function workspaceDefaultFiles(
  index: WorkspaceSymbolIndex,
  schema: HaproxySchema,
  completeness: boolean,
): Map<string, FileSettings> {
  const cache = completeness ? workspaceCompletenessCache : workspaceSettingsCache;
  let bySchema = cache.get(index);
  if (!bySchema) {
    bySchema = new WeakMap();
    cache.set(index, bySchema);
  }
  let files = bySchema.get(schema);
  if (!files) {
    files = new Map();
    for (const [uriKey, entry] of index.documents) {
      if (entry.defaultsFingerprint) {
        files.set(uriKey, indexedFileSettings(entry, schema, completeness));
      }
    }
    bySchema.set(schema, files);
  }
  return files;
}

function parentCandidate(
  file: FileSettings,
  header: ParsedSectionHeader,
): SectionSettings | null | undefined {
  const parent = file.defaults.parentFor(header);
  if (parent === undefined && header.profileName && file.defaults.hasNamed(header.profileName)) {
    // An ambiguous name still counts as a candidate and must block other files.
    return null;
  }
  return parent;
}

function workspaceParent(
  section: SectionSettings,
  currentKey: string,
  currentFile: FileSettings,
  index: WorkspaceSymbolIndex,
  schema: HaproxySchema,
  completeness: boolean,
): SectionSettings | null | undefined {
  const { header, uriKey } = section;
  if (header.fromIndex < 0 && header.sectionType === defaultsSectionName(schema)) {
    return undefined;
  }
  const files = workspaceDefaultFiles(index, schema, completeness);
  const parentFile = uriKey === currentKey ? currentFile : files.get(uriKey);
  const name = header.profileName;
  if (header.fromIndex >= 0 && (!name || parentFile?.defaults.hasNamed(name))) {
    return undefined;
  }

  // The graph has no HAProxy load order. Only use an unambiguous external source.
  let match = uriKey === currentKey ? undefined : parentCandidate(currentFile, header);
  for (const [key, file] of files) {
    if (key === uriKey || key === currentKey) {
      continue;
    }
    const parent = parentCandidate(file, header);
    if (parent === undefined) {
      continue;
    }
    if (match !== undefined) {
      return null;
    }
    match = parent;
  }
  return match;
}

function fileSettingsFor(
  uri: Uri,
  analysis: DocumentAnalysis,
  completeness: boolean,
): FileSettings {
  const cache = completeness ? completenessSettingsCache : documentSettingsCache;
  let cached = cache.get(analysis);
  if (!cached) {
    cached = buildFileSettings(
      uri,
      analysis.parsed,
      analysis.schema,
      completeness ? completenessTracker : hoverTracker,
      completeness,
    );
    cache.set(analysis, cached);
  }
  return cached;
}

function resolveParent(
  child: SectionSettings,
  currentKey: string,
  currentFile: FileSettings,
  crossFileIndex: WorkspaceSymbolIndex | null,
  schema: HaproxySchema,
  completeness: boolean,
): SectionSettings | null | undefined {
  return child.parent !== undefined || !crossFileIndex
    ? child.parent
    : workspaceParent(child, currentKey, currentFile, crossFileIndex, schema, completeness);
}

function inheritDependencies(
  target: DependencyDefaults,
  ancestor: SectionSettings,
  self: SectionSettings,
) {
  if (ancestor === self || !ancestor.dependencies) return;
  for (const [key, value] of ancestor.dependencies) {
    if (!target.has(key)) target.set(key, value);
  }
}

function collectEffective(
  section: SectionSettings,
  currentFile: FileSettings,
  workspaceIndex: WorkspaceSymbolIndex | null,
  schema: HaproxySchema,
  completeness: boolean,
) {
  const crossFileIndex = workspaceIndex?.documents.has(section.uriKey) ? workspaceIndex : null;
  const visitedFiles = new Set([section.uriKey]);
  const effective = new Map<string, InheritedSetting>();
  const dependencyDefaults: DependencyDefaults = new Map();
  const uncertain = new Set<string>();
  let child = section;
  let immediateParent: SectionSettings | null = null;
  let resolved: boolean;
  while (true) {
    inheritDependencies(dependencyDefaults, child, section);
    for (const [keyword, setting] of child.local) {
      if (
        effective.has(keyword) ||
        uncertain.has(keyword) ||
        !keywordAllowed(schema, section.header.sectionType, keyword, completeness)
      ) {
        continue;
      }
      if (setting) {
        effective.set(keyword, setting);
      } else {
        uncertain.add(keyword);
      }
    }

    const parent = resolveParent(
      child,
      section.uriKey,
      currentFile,
      crossFileIndex,
      schema,
      completeness,
    );
    // An explicit reference must resolve at every level of the defaults chain.
    if (!parent || (workspaceIndex?.incomplete && child.parent === undefined)) {
      resolved =
        parent !== null &&
        child.header.fromIndex < 0 &&
        (!workspaceIndex?.incomplete || child.header.sectionType === defaultsSectionName(schema));
      break;
    }
    immediateParent ??= parent;
    if (parent.uriKey !== child.uriKey) {
      if (visitedFiles.has(parent.uriKey)) {
        effective.clear();
        resolved = false;
        break;
      }
      visitedFiles.add(parent.uriKey);
    }
    child = parent;
  }
  return { resolved, effective, uncertain, dependencyDefaults, parent: immediateParent };
}

export function inheritedSettingsForSection(
  uri: Uri,
  analysis: DocumentAnalysis,
  headerLine: number,
  workspaceIndex: WorkspaceSymbolIndex | null,
): InheritedSetting[] {
  const file = fileSettingsFor(uri, analysis, false);
  const section = file.sections.get(headerLine);
  if (!section) {
    return [];
  }

  const { schema } = analysis;
  const collected = collectEffective(section, file, workspaceIndex, schema, false);
  return [...collected.effective.values()]
    .filter((setting) => !section.local.has(setting.keyword))
    .sort((a, b) => a.keyword.localeCompare(b.keyword));
}

export function resolvedSettingsForSection(
  uri: Uri,
  analysis: DocumentAnalysis,
  headerLine: number,
  workspaceIndex: WorkspaceSymbolIndex | null,
): ResolvedSectionSettings | null {
  const file = fileSettingsFor(uri, analysis, true);
  const section = file.sections.get(headerLine);
  if (!section) {
    return null;
  }
  return resolveSettings(section, file, workspaceIndex, analysis.schema);
}

/** Resolve the defaults in scope where a generated backend will be appended. */
export function settingsForAppendedBackend(
  uri: Uri,
  analysis: DocumentAnalysis,
  workspaceIndex: WorkspaceSymbolIndex | null,
) {
  const file = fileSettingsFor(uri, analysis, true);
  const header = { sectionType: "backend", name: null, profileName: null, fromIndex: -1 };
  return resolveSettings(
    {
      uri,
      uriKey: workspaceUriKey(uri),
      header,
      headerLine: analysis.parsed.length,
      local: new Map(),
      parent: file.defaults.parentFor(header),
    },
    file,
    workspaceIndex,
    analysis.schema,
  );
}

function resolveSettings(
  section: SectionSettings,
  file: FileSettings,
  workspaceIndex: WorkspaceSymbolIndex | null,
  schema: HaproxySchema,
): ResolvedSectionSettings {
  const collected = collectEffective(section, file, workspaceIndex, schema, true);
  return {
    resolved: collected.resolved,
    header: section.header,
    headerLine: section.headerLine,
    local: section.local,
    uncertain: collected.uncertain,
    effective: collected.effective,
    dependencyDefaults: collected.dependencyDefaults,
    parent: collected.parent
      ? {
          header: collected.parent.header,
          headerLine: collected.parent.headerLine,
          uri: collected.parent.uri,
        }
      : null,
  };
}

/** Resolve assignments at a server, or at the end of the hovered section. */
export function dependenciesAt(
  uri: Uri,
  analysis: DocumentAnalysis,
  lineNumber: number,
  index: WorkspaceSymbolIndex | null,
  wholeSection = false,
): DependencyDefaults {
  const branches = conditionalBranchInfoForDocument(analysis.parsed);
  const lines = analysis.parsed;
  let start = lineNumber;
  while (
    start >= 0 &&
    (!lines[start].isSectionHeader || branches[start].branchState === "inactive")
  )
    start--;
  const settings = resolvedSettingsForSection(uri, analysis, start, index);
  if (!settings?.resolved || branches[lineNumber].branchState !== "active") return new Map();
  const result = new Map(settings.dependencyDefaults);
  for (let i = start + 1; i < (wholeSection ? lines.length : lineNumber); i++) {
    if (branches[i].branchState === "inactive") continue;
    if (lines[i].isSectionHeader) break;
    recordDependencyDefault(
      result,
      analysis.schema,
      lines[i],
      branches[i].branchState === "active",
      uri,
      null,
    );
  }
  return result;
}
