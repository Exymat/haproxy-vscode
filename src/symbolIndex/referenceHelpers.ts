/** Helpers to push typed definition and reference sites onto collector lists. */
import { ParsedLine } from "../parser";

import { SymbolKind, SymbolSite } from "./types";

export function pushReference(
  references: SymbolSite[],
  kind: SymbolKind,
  name: string,
  line: ParsedLine,
  tokenIndex: number,
  scopeKey: string | null,
): void {
  const token = line.tokens[tokenIndex];
  references.push({
    kind,
    name,
    line: line.line,
    start: token.start,
    end: token.end,
    scopeKey,
    role: "reference",
  });
}

export function pushReferenceRange(
  references: SymbolSite[],
  kind: SymbolKind,
  name: string,
  line: ParsedLine,
  start: number,
  end: number,
  scopeKey: string | null,
  proxyCapabilities?: SymbolSite["proxyCapabilities"],
): void {
  const site: SymbolSite = {
    kind,
    name,
    line: line.line,
    start,
    end,
    scopeKey,
    role: "reference",
  };
  if (proxyCapabilities) {
    site.proxyCapabilities = proxyCapabilities;
  }
  references.push(site);
}
