/** Finds explicitly configured settings supplied by preceding defaults sections. */
import { parseSectionHeader } from "../language/sectionUtils";
import { sectionKeywordSet } from "../schema/keywords";
import { HaproxySchema } from "../schema/types";
import { conditionalBranchInfoForDocument } from "./conditionalDirectives";
import { DefaultsInheritance } from "./defaultsInheritance";
import type { DocumentAnalysis } from "./documentAnalysis";
import type { ParsedToken } from "./index";
import { isRuntimeMode } from "./sectionMode";

interface SectionSettings {
  name: string | null;
  kind: string;
  parent: SectionSettings | undefined;
  local: Map<string, InheritedSetting | null>;
}

interface InheritedSetting {
  keyword: string;
  value: string;
  profileName: string | null;
  line: number;
  column: number;
}

const sectionSettingsCache = new WeakMap<DocumentAnalysis, Map<number, SectionSettings>>();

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

function buildSectionSettings(analysis: DocumentAnalysis): Map<number, SectionSettings> {
  const { parsed, schema } = analysis;
  const sections = new Map<number, SectionSettings>();
  const defaults = new DefaultsInheritance<SectionSettings | undefined>(schema);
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
        defaults.add(header, undefined);
        continue;
      }
      current = {
        kind: header.sectionType,
        name: header.name,
        parent: defaults.parentFor(header),
        local: new Map(),
      };
      defaults.add(header, current);
      sections.set(line.line, current);
      continue;
    }

    const keyword = trackedKeyword(line.tokens);
    if (!current || !keyword || !sectionKeywordSet(schema, current.kind).has(keyword)) {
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
            profileName: current.name,
            line: line.line,
            column: line.tokens[0].start,
          },
    );
  }
  return sections;
}

export function inheritedSettingsForSection(
  analysis: DocumentAnalysis,
  headerLine: number,
): InheritedSetting[] {
  let sections = sectionSettingsCache.get(analysis);
  if (!sections) {
    sections = buildSectionSettings(analysis);
    sectionSettingsCache.set(analysis, sections);
  }
  const section = sections.get(headerLine);
  if (!section?.parent) {
    return [];
  }

  const allowed = sectionKeywordSet(analysis.schema, section.kind);
  const seen = new Set(section.local.keys());
  const inherited: InheritedSetting[] = [];
  for (let parent: SectionSettings | undefined = section.parent; parent; parent = parent.parent) {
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
