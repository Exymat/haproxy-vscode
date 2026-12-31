/** Builds and patches per-document symbol indexes from parsed lines. */
import {
  conditionalBranchInfoForDocument as conditionalBranchInfoForDocumentImpl,
  isInactiveConditionalBranch as isInactiveConditionalBranchImpl,
} from "../parser/conditionalDirectives";
import { finishAnalysis, type AnalysisTask } from "../core/analysisTasks";
import { previousLineNumber, type ParsedDocumentReuse } from "../parser/parseIncremental";
import { ParsedLine } from "../parser";
import { HaproxySchema } from "../schema/types";

import { aclReferenceAt } from "./aclReferences";
import { createSymbolBuildContext, SymbolBuildContext } from "./context";
import { collectLineSitesInto as collectLineSitesIntoImpl } from "./lineSites";
import { buildScopeKeyByLine, updateScopeKeyForLine as updateScopeKeyForLineImpl } from "./scope";
import {
  generatedByTemplate,
  proxyCapabilitiesOverlap,
  proxySectionSet,
  symbolKeyForScopedKinds,
  SymbolIndex,
  SymbolSite,
} from "./types";
import {
  addSite,
  buildReferencesByKey,
  buildSitesByLine,
  ensureSitesByLine as ensureSitesByLineImpl,
} from "./utils";

const conditionalBranchInfoForDocument = conditionalBranchInfoForDocumentImpl;
const isInactiveConditionalBranch = isInactiveConditionalBranchImpl;
const collectLineSitesInto = collectLineSitesIntoImpl;
const updateScopeKeyForLine = updateScopeKeyForLineImpl;
const ensureSitesByLine = ensureSitesByLineImpl;

interface PreviousSites {
  parsed: ParsedLine[];
  index: SymbolIndex;
  reuse: ParsedDocumentReuse;
  lineFingerprints: string[];
}

export interface SymbolIndexBuildOptions {
  previous?: PreviousSites;
  /** When false, returns empty fingerprint slots without per-line hashing. */
  computeFingerprints?: boolean;
  /** When false, defers sitesByLine until navigation lookup. */
  buildSitesByLine?: boolean;
}

/** Collect definition/reference sites contributed by a single parsed line. */
export function collectLineSymbolSites(
  line: ParsedLine,
  schema: HaproxySchema,
  scopeKey: string | null,
  buildContext?: SymbolBuildContext,
): SymbolSite[] {
  const definitions = new Map<string, SymbolSite[]>();
  const references: SymbolSite[] = [];
  const context = buildContext ?? createSymbolBuildContext(schema);

  collectLineSitesInto(line, schema, scopeKey, definitions, references, context);

  const sites: SymbolSite[] = [...references];
  for (const defs of definitions.values()) {
    sites.push(...defs);
  }
  return sites;
}

/** Stable fingerprint of symbol names/roles/ranges on a line. */
export function symbolSiteFingerprint(sites: SymbolSite[]): string {
  if (sites.length === 0) {
    return "";
  }
  const fingerprintPart = (site: SymbolSite) =>
    `${site.role}:${site.kind}:${site.scopeKey ?? ""}:${site.name}:${site.proxyCapabilities?.join(",") ?? ""}:${site.start}:${site.end}:${site.sampleProxy ?? ""}:${site.templateRange?.first ?? ""}:${site.templateRange?.last ?? ""}`;
  if (sites.length === 1) {
    return fingerprintPart(sites[0]);
  }
  const parts = sites.map((site) => fingerprintPart(site));
  parts.sort();
  return parts.join("\0");
}

export interface SymbolIndexBuildResult {
  index: SymbolIndex;
  lineFingerprints: string[];
}

function collectUnresolvedReferences(
  definitions: Map<string, SymbolSite[]>,
  referencesByKey: Map<string, SymbolSite[]>,
): SymbolSite[] {
  const unresolved: SymbolSite[] = [];

  for (const [key, refs] of referencesByKey) {
    if (refs.every((ref) => ref.kind === "environment-variable")) {
      continue;
    }
    const defs = definitions.get(key);
    if (!defs) {
      if (!generatedByTemplate(refs[0], definitions)) unresolved.push(...refs);
      continue;
    }
    if (refs[0]?.kind !== "proxy-section") {
      continue;
    }
    for (const reference of refs) {
      if (
        !defs.some((definition) =>
          proxyCapabilitiesOverlap(definition.proxyCapabilities, reference.proxyCapabilities),
        )
      ) {
        unresolved.push(reference);
      }
    }
  }

  return unresolved;
}

/** Reuse the lexical work, never the old coordinates or the old resolution.
 * Rebuild reference buckets so inserted definitions resolve earlier references. */
function reuseSites(previous: PreviousSites, line: ParsedLine, scope: string | null) {
  const source = previousLineNumber(previous.reuse, line.line);
  const old = previous.parsed[source];
  if (
    !old ||
    old.section !== line.section ||
    previous.index.scopeKeyByLine[source] !== scope ||
    isInactiveConditionalBranch(
      conditionalBranchInfoForDocument(previous.parsed)[source].branchState,
    )
  )
    return undefined;
  const sites = previous.index.sitesByLine[source];
  return {
    sites:
      source === line.line || !sites.length
        ? sites
        : sites.map((site) => ({ ...site, line: line.line })),
    fingerprint: previous.lineFingerprints[source],
  };
}

export function buildSymbolIndexWithFingerprints(
  parsed: ParsedLine[],
  schema: HaproxySchema,
  options: SymbolIndexBuildOptions = {},
): SymbolIndexBuildResult {
  return finishAnalysis(symbolBuildSteps(parsed, schema, options));
}

export function* symbolBuildSteps(
  parsed: ParsedLine[],
  schema: HaproxySchema,
  options: SymbolIndexBuildOptions,
): AnalysisTask<SymbolIndexBuildResult> {
  const computeFingerprints = options.computeFingerprints !== false;
  const buildSitesByLineNow = options.buildSitesByLine !== false;
  const definitions = new Map<string, SymbolSite[]>();
  const references: SymbolSite[] = [];
  const lineFingerprints: string[] = Array.from({ length: parsed.length }, () => "");
  const scopeKeyByLine: (string | null)[] = Array.from({ length: parsed.length }, () => null);
  const buildContext = createSymbolBuildContext(schema);
  const proxySections = proxySectionSet(schema);
  const scopeState = { currentScopeKey: null as string | null };
  const branchInfoByLine = conditionalBranchInfoForDocument(parsed);

  for (const line of parsed) {
    if ((line.line + 1) % 256 === 0) yield;
    if (isInactiveConditionalBranch(branchInfoByLine[line.line]?.branchState ?? "active")) {
      scopeKeyByLine[line.line] = scopeState.currentScopeKey;
      continue;
    }

    const scopeKey = updateScopeKeyForLine(line, proxySections, scopeState);
    scopeKeyByLine[line.line] = scopeKey;

    if (computeFingerprints) {
      const cached = options.previous && reuseSites(options.previous, line, scopeKey);
      const sites = cached?.sites ?? collectLineSymbolSites(line, schema, scopeKey, buildContext);
      lineFingerprints[line.line] = cached?.fingerprint ?? symbolSiteFingerprint(sites);
      for (const site of sites) {
        addSite(buildContext.scopedSymbolKinds, definitions, references, site);
      }
      continue;
    }

    collectLineSitesInto(line, schema, scopeKey, definitions, references, buildContext);
  }

  const referencesByKey = buildReferencesByKey(buildContext.scopedSymbolKinds, references);

  const index: SymbolIndex = {
    definitions,
    references,
    referencesByKey,
    scopeKeyByLine,
    scopedSymbolKinds: buildContext.scopedSymbolKinds,
    sitesByLine: buildSitesByLineNow
      ? buildSitesByLine(parsed.length, definitions, references)
      : [],
    unresolvedReferences: collectUnresolvedReferences(definitions, referencesByKey),
  };

  return { index, lineFingerprints };
}

export function buildLineFingerprints(parsed: ParsedLine[], schema: HaproxySchema): string[] {
  return buildSymbolIndexWithFingerprints(parsed, schema).lineFingerprints;
}

export function buildSymbolIndex(parsed: ParsedLine[], schema: HaproxySchema): SymbolIndex {
  return buildSymbolIndexWithFingerprints(parsed, schema, {
    computeFingerprints: false,
    buildSitesByLine: true,
  }).index;
}

function removeLineSitesFromMaps(
  index: SymbolIndex,
  lineNo: number,
  oldSites: SymbolSite[],
  buildContext: SymbolBuildContext,
): {
  definitions: Map<string, SymbolSite[]>;
  referencesByKey: Map<string, SymbolSite[]>;
} {
  const definitions = new Map(index.definitions);
  const referencesByKey = new Map(index.referencesByKey);
  const scoped = buildContext.scopedSymbolKinds;
  for (const site of oldSites) {
    const key = symbolKeyForScopedKinds(scoped, site.kind, site.name, site.scopeKey);
    if (site.role === "definition") {
      const defs = definitions.get(key);
      if (!defs) {
        continue;
      }
      const filtered = defs.filter((entry) => entry.line !== lineNo);
      if (filtered.length === 0) {
        definitions.delete(key);
      } else {
        definitions.set(key, filtered);
      }
      continue;
    }
    const refs = referencesByKey.get(key);
    if (!refs) {
      continue;
    }
    const filtered = refs.filter((entry) => entry.line !== lineNo);
    if (filtered.length === 0) {
      referencesByKey.delete(key);
    } else {
      referencesByKey.set(key, filtered);
    }
  }
  return { definitions, referencesByKey };
}

export function patchSymbolIndexLine(
  index: SymbolIndex,
  line: ParsedLine,
  sites: SymbolSite[],
  buildContext: SymbolBuildContext,
): SymbolIndexBuildResult {
  ensureSitesByLine(index);
  const { definitions, referencesByKey } = removeLineSitesFromMaps(
    index,
    line.line,
    index.sitesByLine[line.line] ?? [],
    buildContext,
  );

  const references = index.references.filter((entry) => entry.line !== line.line);
  const sitesByLine = index.sitesByLine.slice();
  const scoped = buildContext.scopedSymbolKinds;

  for (const site of sites) {
    const key = symbolKeyForScopedKinds(scoped, site.kind, site.name, site.scopeKey);
    if (site.role === "definition") {
      const list = [...(definitions.get(key) ?? [])];
      list.push(site);
      definitions.set(key, list);
    } else {
      references.push(site);
      const list = [...(referencesByKey.get(key) ?? [])];
      list.push(site);
      referencesByKey.set(key, list);
    }
  }
  sitesByLine[line.line] = [...sites];

  const patched: SymbolIndex = {
    definitions,
    references,
    referencesByKey,
    scopeKeyByLine: index.scopeKeyByLine,
    scopedSymbolKinds: buildContext.scopedSymbolKinds,
    sitesByLine,
    unresolvedReferences: collectUnresolvedReferences(definitions, referencesByKey),
  };

  return { index: patched, lineFingerprints: [symbolSiteFingerprint(sites)] };
}

export { buildScopeKeyByLine };
export { aclReferenceAt, createSymbolBuildContext };
export type { SymbolBuildContext };
