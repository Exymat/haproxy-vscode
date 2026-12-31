/** Collects definition and reference sites driven by statement rules. */
import { templateRange } from "../../language/serverTemplate";
import { ParsedLine } from "../../parser";
import { isEnvironmentVariableName } from "../../core/environmentVariables";
import { HaproxySchema } from "../../schema/types";
import {
  candidateRules as candidateRulesImpl,
  ruleMatchesLine as ruleMatchesLineImpl,
} from "../../schema/statementLayout";
import { isLikelyValue, isProxySectionName, unquoteConfigToken } from "../../parser/tokenUtils";

import { collectAclReferences as collectAclReferencesImpl } from "../aclReferences";
import { SymbolBuildContext } from "../context";
import { effectiveScopeKey, proxyCapabilitiesForReference, SymbolKind, SymbolSite } from "../types";
import { addSite, symbolNameTokenIndices } from "../utils";

import {
  collectConfiguredReferences as collectConfiguredReferencesImpl,
  collectFilterSelfReference as collectFilterSelfReferenceImpl,
} from "./configuredRefs";
import { collectEnvironmentVariableSites as collectEnvironmentVariableSitesImpl } from "./environmentVars";
import { collectRuntimeVariableSites as collectRuntimeVariableSitesImpl } from "./runtimeVars";

const candidateRules = candidateRulesImpl;
const ruleMatchesLine = ruleMatchesLineImpl;
const collectAclReferences = collectAclReferencesImpl;
const collectConfiguredReferences = collectConfiguredReferencesImpl;
const collectFilterSelfReference = collectFilterSelfReferenceImpl;
const collectEnvironmentVariableSites = collectEnvironmentVariableSitesImpl;
const collectRuntimeVariableSites = collectRuntimeVariableSitesImpl;

function siteFromToken(
  kind: SymbolKind,
  name: string,
  line: ParsedLine,
  tokenIndex: number,
  scopeKey: string | null,
  role: "definition" | "reference",
  proxyCapabilities?: SymbolSite["proxyCapabilities"],
): SymbolSite {
  const token = line.tokens[tokenIndex];
  const site: SymbolSite = {
    kind,
    name,
    line: line.line,
    start: token.start,
    end: token.end,
    scopeKey,
    role,
  };
  if (kind === "server-template" && role === "definition")
    site.templateRange = templateRange(unquoteConfigToken(line.tokens[2]?.text ?? ""));
  if (proxyCapabilities) {
    site.proxyCapabilities = proxyCapabilities;
  }
  return site;
}

function isValidSymbolNameToken(kind: SymbolKind, tokenText: string): boolean {
  if (kind === "environment-variable") {
    return isEnvironmentVariableName(tokenText);
  }
  const name = unquoteConfigToken(tokenText);
  if (kind === "proxy-section" || kind === "acl") {
    return isProxySectionName(name);
  }
  return !isLikelyValue(name);
}

function collectFilterConfigSites(
  line: ParsedLine,
  _schema: HaproxySchema,
  scopeKey: string | null,
  definitions: Map<string, SymbolSite[]>,
  references: SymbolSite[],
  context: SymbolBuildContext,
): void {
  // A filter can be referenced by class or by its class/id instance name.
  if (line.tokens[0].text.toLowerCase() === "filter-config" && line.tokens[1]) {
    const name = line.tokens[1].text;
    addSite(
      context.scopedSymbolKinds,
      definitions,
      references,
      siteFromToken("filter", name, line, 1, scopeKey, "definition"),
    );
    if (line.tokens[2]?.text.toLowerCase() === "id" && line.tokens[3]) {
      const instance = name + "/" + line.tokens[3].text;
      addSite(
        context.scopedSymbolKinds,
        definitions,
        references,
        siteFromToken("filter", instance, line, 3, scopeKey, "definition"),
      );
    }
  }
}

export function collectStatementRuleSites(
  line: ParsedLine,
  schema: HaproxySchema,
  scopeKey: string | null,
  definitions: Map<string, SymbolSite[]>,
  references: SymbolSite[],
  context: SymbolBuildContext,
): void {
  if (line.isSectionHeader || line.tokens.length === 0) {
    return;
  }

  collectFilterConfigSites(line, schema, scopeKey, definitions, references, context);
  if (line.section === "peers" && line.tokens[0].text === "table" && line.tokens[1]) {
    addSite(
      context.scopedSymbolKinds,
      definitions,
      references,
      siteFromToken(
        "stick-table",
        unquoteConfigToken(line.tokens[1].text),
        line,
        1,
        scopeKey,
        "definition",
      ),
    );
  }

  for (const rule of candidateRules(schema, line)) {
    if (!ruleMatchesLine(rule, line.tokens)) {
      continue;
    }

    if (rule.definition_kind) {
      for (const idx of symbolNameTokenIndices(rule, line.tokens.length)) {
        const token = line.tokens[idx];
        if (!token || !isValidSymbolNameToken(rule.definition_kind, token.text)) {
          continue;
        }
        const kind = rule.definition_kind;
        const site = siteFromToken(
          kind,
          unquoteConfigToken(token.text),
          line,
          idx,
          scopeKey,
          "definition",
        );
        addSite(context.scopedSymbolKinds, definitions, references, site);
      }
    }

    if (rule.reference_kind) {
      for (const idx of symbolNameTokenIndices(rule, line.tokens.length)) {
        const token = line.tokens[idx];
        if (!token || !isValidSymbolNameToken(rule.reference_kind, token.text)) {
          continue;
        }
        const kind = rule.reference_kind;
        const site = siteFromToken(
          kind,
          unquoteConfigToken(token.text),
          line,
          idx,
          effectiveScopeKey(context.scopedSymbolKinds, kind, scopeKey),
          "reference",
          proxyCapabilitiesForReference(kind, line.tokens[0]?.text),
        );
        addSite(context.scopedSymbolKinds, definitions, references, site);
      }
    }
  }

  collectAclReferences(
    line,
    scopeKey,
    references,
    schema,
    context.aclOperators,
    context.fetchNames,
    context.aclCriteria,
  );
  collectFilterSelfReference(line, scopeKey, references, context.selfReferenceKeywords);
  collectConfiguredReferences(
    line,
    scopeKey,
    references,
    schema.reference_patterns ?? [],
    context.fetchRules,
  );
  collectEnvironmentVariableSites(line, references);
  collectRuntimeVariableSites(line, context.scopedSymbolKinds, definitions, references);
}
