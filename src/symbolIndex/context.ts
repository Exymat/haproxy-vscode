/** Precomputes schema-backed lookup tables used while collecting symbol sites. */
import { HaproxySchema } from "../schema/types";
import type { FetchReference } from "../schema/metadata.generated";
import { symbolRecord, symbolStringList } from "../schema/symbols";
import { keywordGroupSet } from "../schema/keywords";
import { sampleExpressionNameSets } from "../schema/tokens";
import { isSymbolKind } from "../core/editorKinds";

import { ProxyCapability, scopedSymbolKindSet, SymbolKind } from "./types";

export interface FetchReferenceRule {
  reference_kind: SymbolKind;
  argument_index?: number;
  scope?: string;
  proxyCapabilities?: readonly ProxyCapability[];
  qualification?: FetchReference["qualification"];
}

const BACKEND_FETCH_REFERENCES = [
  "avg_queue",
  "be_conn",
  "be_conn_free",
  "be_sess_rate",
  "connslots",
  "nbsrv",
  "queue",
] as const;

const FRONTEND_FETCH_REFERENCES = ["fe_conn", "fe_req_rate", "fe_sess_rate"] as const;

export interface SymbolBuildContext {
  aclCriteria: Set<string>;
  aclOperators: Set<string>;
  fetchNames: Set<string>;
  fetchRules: Record<string, FetchReferenceRule>;
  selfReferenceKeywords: Record<string, unknown>;
  scopedSymbolKinds: Set<SymbolKind>;
}

function aclConditionOperators(schema: HaproxySchema): Set<string> {
  return new Set(symbolStringList(schema, "acl_condition_operators"));
}

const fetchReferenceRulesCache = new WeakMap<HaproxySchema, Record<string, FetchReferenceRule>>();
const symbolBuildContextCache = new WeakMap<HaproxySchema, SymbolBuildContext>();

export function fetchReferenceRules(schema: HaproxySchema): Record<string, FetchReferenceRule> {
  const cached = fetchReferenceRulesCache.get(schema);
  if (cached) {
    return cached;
  }
  const raw = symbolRecord(schema, "sample_fetch_references");
  const result = Object.create(null) as Record<string, FetchReferenceRule>;
  // The comma distinguishes converters from fetches with the same spelling.
  function addRules(entries: Record<string, FetchReference>, prefix: string) {
    for (const [name, value] of Object.entries(entries)) {
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        continue;
      }
      const rule = value;
      if (typeof rule.reference_kind === "string" && isSymbolKind(rule.reference_kind)) {
        result[prefix + name.toLowerCase()] = {
          reference_kind: rule.reference_kind,
          argument_index: typeof rule.argument_index === "number" ? rule.argument_index : undefined,
          scope: typeof rule.scope === "string" ? rule.scope : undefined,
          qualification: rule.qualification,
          proxyCapabilities: rule.proxy_capability ? [rule.proxy_capability] : undefined,
        };
      }
    }
  }
  addRules(raw, "");
  addRules(schema.symbols.sample_converter_references ?? {}, ",");
  // Packs predating the typed converter map only supplied userlist rules.
  if (!schema.symbols.sample_converter_references) {
    for (const [name, fetch] of Object.entries(schema.sample_fetches)) {
      if (fetch.args?.[0] === "server") {
        result[name] ??= {
          reference_kind: "server",
          scope: "section",
          qualification: "backend/server",
        };
      }
    }
    if (!result.acl) {
      result.acl = {
        reference_kind: "acl",
        argument_index: 0,
        scope: "section",
      };
    }
    for (const name of BACKEND_FETCH_REFERENCES) {
      result[name] ??= {
        reference_kind: "proxy-section",
        argument_index: 0,
        scope: "global",
        proxyCapabilities: ["backend"],
      };
    }
    for (const name of FRONTEND_FETCH_REFERENCES) {
      result[name] ??= {
        reference_kind: "proxy-section",
        argument_index: 0,
        scope: "global",
        proxyCapabilities: ["frontend"],
      };
    }
  }
  fetchReferenceRulesCache.set(schema, result);
  return result;
}

export function createSymbolBuildContext(schema: HaproxySchema): SymbolBuildContext {
  const cached = symbolBuildContextCache.get(schema);
  if (cached) {
    return cached;
  }
  const context: SymbolBuildContext = {
    aclCriteria: keywordGroupSet(schema, "acl_criteria"),
    aclOperators: aclConditionOperators(schema),
    fetchNames: sampleExpressionNameSets(schema).fetchNames,
    fetchRules: fetchReferenceRules(schema),
    selfReferenceKeywords: symbolRecord(schema, "self_reference_keywords"),
    scopedSymbolKinds: scopedSymbolKindSet(schema),
  };
  symbolBuildContextCache.set(schema, context);
  return context;
}
