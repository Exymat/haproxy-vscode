/** Finds explicitly configured settings supplied by local or workspace defaults. */
import type { Uri } from "vscode";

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
import { isRuntimeMode } from "./sectionMode";

interface SectionSettings {
  header: ParsedSectionHeader;
  uriKey: string;
  parent: SectionSettings | null | undefined;
  local: Map<string, InheritedSetting | null>;
}

interface FileSettings {
  sections: Map<number, SectionSettings>;
  defaults: DefaultsInheritance<SectionSettings | null>;
}

interface InheritedSetting {
  keyword: string;
  value: string;
  profileName: string | null;
  uri: Uri;
  line: number;
  column: number;
}

const documentSettingsCache = new WeakMap<DocumentAnalysis, FileSettings>();
const indexedSettingsCache = new WeakMap<
  WorkspaceDocumentSymbols,
  WeakMap<HaproxySchema, FileSettings>
>();
const workspaceSettingsCache = new WeakMap<
  WorkspaceSymbolIndex,
  WeakMap<HaproxySchema, Map<string, FileSettings>>
>();

function trackedKeyword(tokens: ParsedToken[]): string | undefined {
  const directive = tokens[0]?.text.toLowerCase();
  if (directive === "mode") {
    return directive;
  }
  if (directive === "timeout" && tokens[1]) {
    return `timeout ${tokens[1].text.toLowerCase()}`;
  }
  return undefined;
}

function settingValue(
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

function buildFileSettings(uri: Uri, parsed: ParsedLine[], schema: HaproxySchema): FileSettings {
  const uriKey = workspaceUriKey(uri);
  const sections = new Map<number, SectionSettings>();
  const defaults = new DefaultsInheritance<SectionSettings | null>(schema);
  const branches = conditionalBranchInfoForDocument(parsed);
  let current: SectionSettings | undefined;
  let uncertainBoundary = false;

  for (const line of parsed) {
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
        uriKey,
        parent: defaults.parentFor(header),
        local: new Map(),
      };
      defaults.add(header, current);
      sections.set(line.line, current);
      continue;
    }

    const keyword = trackedKeyword(line.tokens);
    if (
      !current ||
      !keyword ||
      !sectionKeywordSet(schema, current.header.sectionType).has(keyword)
    ) {
      continue;
    }
    const value =
      branchState === "active" && !uncertainBoundary
        ? settingValue(keyword, line.tokens, schema)
        : undefined;
    // An uncertain or incomplete declaration can mask an earlier setting.
    current.local.set(
      keyword,
      value === undefined
        ? null
        : {
            keyword,
            value,
            profileName: current.header.name,
            uri,
            line: line.line,
            column: line.tokens[0].start,
          },
    );
  }
  return { sections, defaults };
}

function indexedFileSettings(entry: WorkspaceDocumentSymbols, schema: HaproxySchema): FileSettings {
  let bySchema = indexedSettingsCache.get(entry);
  if (!bySchema) {
    bySchema = new WeakMap();
    indexedSettingsCache.set(entry, bySchema);
  }
  let file = bySchema.get(schema);
  if (!file) {
    const parsed = parseDocumentLines(entry.lineTexts, {
      sectionHeaders: sectionHeaderSet(schema),
    });
    file = buildFileSettings(entry.uri, parsed, schema);
    bySchema.set(schema, file);
  }
  return file;
}

function workspaceDefaultFiles(
  index: WorkspaceSymbolIndex,
  schema: HaproxySchema,
): Map<string, FileSettings> {
  let bySchema = workspaceSettingsCache.get(index);
  if (!bySchema) {
    bySchema = new WeakMap();
    workspaceSettingsCache.set(index, bySchema);
  }
  let files = bySchema.get(schema);
  if (!files) {
    files = new Map();
    const defaultsName = defaultsSectionName(schema);
    for (const [uriKey, entry] of index.documents) {
      if (entry.firstTokens.some((token) => token.toLowerCase() === defaultsName)) {
        files.set(uriKey, indexedFileSettings(entry, schema));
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
): SectionSettings | null | undefined {
  const { header, uriKey } = section;
  if (header.fromIndex < 0 && header.sectionType === defaultsSectionName(schema)) {
    return undefined;
  }
  const files = workspaceDefaultFiles(index, schema);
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
      return undefined;
    }
    match = parent;
  }
  return match;
}

export function inheritedSettingsForSection(
  uri: Uri,
  analysis: DocumentAnalysis,
  headerLine: number,
  workspaceIndex: WorkspaceSymbolIndex | null,
): InheritedSetting[] {
  let cached = documentSettingsCache.get(analysis);
  if (!cached) {
    cached = buildFileSettings(uri, analysis.parsed, analysis.schema);
    documentSettingsCache.set(analysis, cached);
  }
  const file = cached;
  const section = file.sections.get(headerLine);
  if (!section) {
    return [];
  }

  const { schema } = analysis;
  const crossFileIndex = workspaceIndex?.documents.has(section.uriKey) ? workspaceIndex : null;
  const resolveParent = (child: SectionSettings) =>
    child.parent !== undefined || !crossFileIndex
      ? child.parent
      : workspaceParent(child, section.uriKey, file, crossFileIndex, schema);
  const allowed = sectionKeywordSet(schema, section.header.sectionType);
  const seen = new Set(section.local.keys());
  const visitedFiles = new Set([section.uriKey]);
  let child = section;
  const inherited: InheritedSetting[] = [];
  for (let parent = resolveParent(section); parent; parent = resolveParent(parent)) {
    if (parent.uriKey !== child.uriKey) {
      if (visitedFiles.has(parent.uriKey)) {
        return [];
      }
      visitedFiles.add(parent.uriKey);
    }
    child = parent;
    for (const [keyword, setting] of parent.local) {
      if (!seen.has(keyword) && allowed.has(keyword)) {
        seen.add(keyword);
        if (setting) {
          inherited.push(setting);
        }
      }
    }
  }
  return inherited.sort((a, b) => a.keyword.localeCompare(b.keyword));
}
