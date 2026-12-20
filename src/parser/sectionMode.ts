/** Tracks runtime mode inheritance across HAProxy section blocks. */
import { ParsedLine } from "./index";
import { ParsedDocumentReuse } from "./parseIncremental";
import { RuntimeMode } from "../core/editorKinds";
import { HaproxySchema } from "../schema/types";
import { symbolStringSet } from "../schema/symbols";
import { parseSectionHeader } from "../language/sectionUtils";
import { DefaultsInheritance } from "./defaultsInheritance";
import { conditionalBranchInfoForDocument } from "./conditionalDirectives";

export type { RuntimeMode } from "../core/editorKinds";

export interface RuntimeModeCacheEntry {
  version: number;
  modes: Array<RuntimeMode | null>;
}

interface SectionBlock {
  parent: number | undefined;
  explicitMode: RuntimeMode | null;
}

export function isRuntimeMode(value: string, schema: HaproxySchema): value is RuntimeMode {
  return symbolStringSet(schema, "runtime_modes").has(value);
}

export function runtimeModeForLine(
  parsed: ParsedLine[],
  schema: HaproxySchema,
  branches = conditionalBranchInfoForDocument(parsed),
): Array<RuntimeMode | null> {
  const blocks: SectionBlock[] = [];
  const blockByLine: number[] = [];
  const defaults = new DefaultsInheritance<number>(schema);
  let currentBlock = -1;
  for (const line of parsed) {
    if (branches[line.line]?.branchState === "inactive") {
      blockByLine.push(currentBlock);
      continue;
    }
    if (line.isSectionHeader) {
      const header = parseSectionHeader(line, schema);
      if (header) {
        blocks.push({ parent: defaults.parentFor(header), explicitMode: null });
        currentBlock = blocks.length - 1;
        defaults.add(header, currentBlock);
      }
    }
    blockByLine.push(currentBlock);
    const t0 = line.tokens[0]?.text.toLowerCase();
    const t1 = line.tokens[1]?.text.toLowerCase();
    if (currentBlock >= 0 && t0 === "mode" && t1 && isRuntimeMode(t1, schema)) {
      blocks[currentBlock].explicitMode = t1;
    }
  }

  const blockModes: Array<RuntimeMode | null> = [];
  for (const block of blocks) {
    blockModes.push(block.explicitMode ?? blockModes[block.parent ?? -1] ?? null);
  }
  return blockByLine.map((idx) => blockModes[idx] ?? null);
}

function changedLinesCanReuseModes(parsed: ParsedLine[], reuse: ParsedDocumentReuse): boolean {
  if (reuse.previousVersion === null || reuse.prefixLines === parsed.length) {
    return true;
  }
  if (reuse.prefixLines + reuse.suffixLines !== parsed.length) {
    return false;
  }
  for (let i = reuse.prefixLines; i < reuse.newSuffixStart; i += 1) {
    const line = parsed[i];
    const t0 = line.tokens[0]?.text.toLowerCase();
    if (line.isSectionHeader || t0 === "mode") {
      return false;
    }
  }
  return true;
}

export function runtimeModeForDocument(
  parsed: ParsedLine[],
  version: number,
  reuse: ParsedDocumentReuse,
  previous: RuntimeModeCacheEntry | undefined,
  schema: HaproxySchema,
  branches?: ReturnType<typeof conditionalBranchInfoForDocument>,
): RuntimeModeCacheEntry {
  if (
    previous &&
    previous.version === reuse.previousVersion &&
    previous.modes.length === parsed.length &&
    changedLinesCanReuseModes(parsed, reuse)
  ) {
    return {
      version,
      modes: previous.modes,
    };
  }
  return {
    version,
    modes: runtimeModeForLine(parsed, schema, branches),
  };
}
