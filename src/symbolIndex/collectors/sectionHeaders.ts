/** Collects definition sites from named section headers. */
import { ParsedLine } from "../../parser";
import { HaproxySchema } from "../../schema/types";
import { parseSectionHeader } from "../../language/sectionUtils";

import {
  proxyCapabilitiesForSectionType,
  sectionDefinitionKinds,
  SymbolKind,
  SymbolSite,
} from "../types";
import { addSite } from "../utils";

export function collectSectionHeaderSites(
  line: ParsedLine,
  schema: HaproxySchema,
  definitions: Map<string, SymbolSite[]>,
  references: SymbolSite[],
  scopedSymbolKinds: Set<SymbolKind>,
): void {
  const header = parseSectionHeader(line, schema);
  if (!header) {
    return;
  }

  const defKind = sectionDefinitionKinds(schema)[header.sectionType];
  if (!defKind) {
    return;
  }

  if (header.name !== null && line.tokens[1]) {
    const nameToken = line.tokens[1];
    const defSite: SymbolSite = {
      kind: defKind,
      name: header.name,
      line: line.line,
      start: nameToken.start,
      end: nameToken.end,
      scopeKey: null,
      role: "definition",
    };
    const proxyCapabilities = proxyCapabilitiesForSectionType(header.sectionType);
    if (proxyCapabilities) {
      defSite.proxyCapabilities = proxyCapabilities;
    }
    addSite(scopedSymbolKinds, definitions, references, defSite);
  }

  if (header.fromIndex >= 0 && header.profileName && line.tokens[header.fromIndex + 1]) {
    const refToken = line.tokens[header.fromIndex + 1];
    addSite(scopedSymbolKinds, definitions, references, {
      kind: "defaults-profile",
      name: header.profileName,
      line: line.line,
      start: refToken.start,
      end: refToken.end,
      scopeKey: null,
      role: "reference",
    });
  }
}
