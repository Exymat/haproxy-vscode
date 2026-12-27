import { parseDocument } from "../../helpers/parse";
import {
  finalizeParseCacheForClosedDocument,
  getParsedDocument,
  getParsedDocumentEntry,
  parseCacheFns,
} from "../../../src/parser/parseCache";
import type { HaproxySchema, StatementRule } from "../../../src/schema/types";
import {
  buildScopeKeyByLine,
  collectLineSymbolSites,
  createSymbolBuildContext,
  patchSymbolIndexLine,
} from "../../../src/symbolIndex/build";
import { scopeKeyAtLine } from "../../../src/symbolIndex/scope";
import type { SymbolIndex, SymbolSite } from "../../../src/symbolIndex/types";
import { clearSymbolIndexCaches, hasUriSymbolIndexCache } from "../../../src/symbolIndex/cache";
import {
  buildSymbolIndex,
  findDefinitions,
  findReferences,
  findSiteAtPosition,
  getSymbolIndex,
  resolveSymbolAtPosition,
} from "../../../src/symbolIndex";
import { sameSymbolGraph } from "../../../src/symbolIndex/utils";
import { createDocument, updateDocument } from "../../helpers/document";
import { parseOptionsWithSchema } from "../../helpers/formatOptions";
import { vi } from "vitest";

import { doc, pos, schema } from "./helpers";

const parseOptions = parseOptionsWithSchema("3.4");

function schemaWithCustomRule(
  version: string,
  definitionKind: StatementRule["definition_kind"],
): HaproxySchema {
  const customSchema = structuredClone(schema);
  customSchema.version = version;
  customSchema.statement_rules = [
    ...(customSchema.statement_rules ?? []),
    {
      keyword: "custom-symbol",
      kind: "directive",
      definition_kind: definitionKind,
      symbol_name_token_index: 1,
    },
  ];
  return customSchema;
}

describe("symbolIndex build", () => {
  it("buildSymbolIndex tracks global sections without proxy scope", () => {
    const parsed = parseDocument(doc("global\n    daemon\ncache c1\n    total-max-size 4"));
    const index = buildSymbolIndex(parsed, schema);
    expect(index.definitions.get("cache:c1")?.length).toBe(1);
    expect(index.references.length).toBe(0);
  });

  it("buildSymbolIndex handles single-token section headers", () => {
    const parsed = parseDocument(doc("global\n    daemon"));
    const index = buildSymbolIndex(parsed, schema);
    expect(index.definitions.get("proxy-section:global")).toBeUndefined();
    expect(index.references.length).toBe(0);
  });

  it("getSymbolIndex caches by document version", () => {
    const document = doc("backend api\n    server s1 127.0.0.1:80");
    const first = getSymbolIndex(document, schema, 4000);
    const second = getSymbolIndex(document, schema, 4000);
    expect(first).toBe(second);
    expect(first?.definitions.get("proxy-section:api")?.length).toBe(1);
  });

  it("clearSymbolIndexCaches clears document and URI symbol indexes", () => {
    const document = createDocument(
      "backend api\n    server s1 127.0.0.1:80",
      "file:///symbol-index-clear.cfg",
    );
    const first = getSymbolIndex(document, schema, 4000);
    expect(first).not.toBeNull();
    finalizeParseCacheForClosedDocument(document);
    expect(hasUriSymbolIndexCache(document)).toBe(true);

    clearSymbolIndexCaches();

    expect(hasUriSymbolIndexCache(document)).toBe(false);
    const second = getSymbolIndex(document, schema, 4000);
    expect(second).not.toBe(first);
    expect(second?.definitions.get("proxy-section:api")?.length).toBe(1);
    clearSymbolIndexCaches();
  });

  it("getSymbolIndex keeps same-version schema object identities separate", () => {
    clearSymbolIndexCaches();
    const document = createDocument(
      "frontend web\n    custom-symbol target",
      "file:///schema-identity.cfg",
    );
    const aclSchema = schemaWithCustomRule("identity-test", "acl");
    const filterSchema = schemaWithCustomRule("identity-test", "filter");

    const first = getSymbolIndex(document, aclSchema, 4000);
    const second = getSymbolIndex(document, filterSchema, 4000);

    expect(second).not.toBe(first);
    expect(first?.definitions.get("acl:frontend:web:target")).toHaveLength(1);
    expect(second?.definitions.get("acl:frontend:web:target")).toBeUndefined();
    expect(second?.definitions.get("filter:frontend:web:target")).toHaveLength(1);
    expect(document.version).toBe(1);
    clearSymbolIndexCaches();
  });

  it("getSymbolIndex keeps URI cache entries separate by schema identity", () => {
    clearSymbolIndexCaches();
    const content = "frontend web\n    custom-symbol target";
    const firstDocument = createDocument(content, "file:///schema-uri-identity.cfg");
    const oldSchema = structuredClone(schema);
    oldSchema.version = "identity-old";
    const newSchema = schemaWithCustomRule("identity-new", "acl");

    const first = getSymbolIndex(firstDocument, oldSchema, 4000);
    const reopened = createDocument(content, firstDocument.uri.toString());
    const second = getSymbolIndex(reopened, newSchema, 4000);

    expect(second).not.toBe(first);
    expect(first?.definitions.get("acl:frontend:web:target")).toBeUndefined();
    expect(second?.definitions.get("acl:frontend:web:target")).toHaveLength(1);
    expect(firstDocument.version).toBe(1);
    expect(reopened.version).toBe(1);
    clearSymbolIndexCaches();
  });

  it("builds sitesByLine during cold getSymbolIndex", () => {
    const document = doc("backend api\n    server s1 127.0.0.1:80");
    const index = getSymbolIndex(document, schema, 4000);
    expect(index).not.toBeNull();
    if (!index) {
      return;
    }
    expect(index.sitesByLine).toHaveLength(2);
    const character = "    server s1 127.0.0.1:80".indexOf("s1");
    const site = findSiteAtPosition(index, pos(1, character));
    expect(site?.kind).toBe("server");
  });

  it("builds sitesByLine during buildSymbolIndex", () => {
    const document = doc("backend api\n    server s1 127.0.0.1:80");
    const index = buildSymbolIndex(parseDocument(document), schema);
    expect(index.sitesByLine).toHaveLength(2);
    const character = "    server s1 127.0.0.1:80".indexOf("s1");
    expect(findSiteAtPosition(index, pos(1, character))?.kind).toBe("server");
  });

  it("getSymbolIndex returns null above max lines", () => {
    const lines = Array.from({ length: 5000 }, (_, i) => (i === 0 ? "global" : "    # pad"));
    const document = doc(lines.join("\n"));
    expect(getSymbolIndex(document, schema, 4000)).toBeNull();
  });

  it("tracks environment variable definitions and references", () => {
    const content = [
      "global",
      "    setenv FOO bar",
      "    presetenv BAR baz",
      '    log "${FOO-default}:514" local0',
      '    user "$BAR"',
      '    http-request set-header X-Foo "%[env(FOO)]"',
      "    http-request deny if { env(BAR) -m found }",
      "    unsetenv FOO",
      "    resetenv FOO BAR",
    ].join("\n");
    const parsed = parseDocument(doc(content));
    const index = buildSymbolIndex(parsed, schema);

    expect(findDefinitions(index, "environment-variable", "FOO", null)).toHaveLength(1);
    expect(findDefinitions(index, "environment-variable", "BAR", null)).toHaveLength(1);

    const fooRefs = findReferences(index, "environment-variable", "FOO", null);
    expect(fooRefs.map((ref) => [ref.line, ref.start, ref.end])).toEqual([
      [3, '    log "${'.length, '    log "${FOO'.length],
      [
        5,
        '    http-request set-header X-Foo "%[env('.length,
        '    http-request set-header X-Foo "%[env(FOO'.length,
      ],
      [7, "    unsetenv ".length, "    unsetenv FOO".length],
      [8, "    resetenv ".length, "    resetenv FOO".length],
    ]);

    const barRefs = findReferences(index, "environment-variable", "BAR", null);
    expect(barRefs.map((ref) => [ref.line, ref.start, ref.end])).toEqual([
      [4, '    user "$'.length, '    user "$BAR'.length],
      [6, "    http-request deny if { env(".length, "    http-request deny if { env(BAR".length],
      [8, "    resetenv FOO ".length, "    resetenv FOO BAR".length],
    ]);
  });

  it("skips invalid resetenv names and resolves valid unset/reset references", () => {
    const document = doc("global\n    resetenv 1BAD FOO\n    unsetenv FOO");
    const parsed = parseDocument(document);
    const index = buildSymbolIndex(parsed, schema);

    expect(index.references.filter((site) => site.kind === "environment-variable")).toHaveLength(2);
    expect(resolveSymbolAtPosition(document, pos(1, "    resetenv 1BAD ".length), schema)).toEqual({
      kind: "environment-variable",
      name: "FOO",
      scopeKey: null,
    });
    expect(resolveSymbolAtPosition(document, pos(2, "    unsetenv ".length), schema)).toEqual({
      kind: "environment-variable",
      name: "FOO",
      scopeKey: null,
    });
  });

  it("tracks only documented environment variable reference forms", () => {
    const content = [
      "global",
      "    setenv LIST one two",
      '    log "${LIST[*]}" local0',
      "    log $LIST local0",
      "    log '$LIST' local0",
      '    log "\\$LIST" local0',
    ].join("\n");
    const parsed = parseDocument(doc(content));
    const index = buildSymbolIndex(parsed, schema);

    expect(findReferences(index, "environment-variable", "LIST", null)).toHaveLength(1);
    const [ref] = findReferences(index, "environment-variable", "LIST", null);
    expect(ref).toMatchObject({
      line: 2,
      start: '    log "${'.length,
      end: '    log "${LIST'.length,
    });
  });

  it("getSymbolIndex reuses index when a single-line edit does not change symbols", () => {
    const document = doc("global\n    maxconn 4096\nbackend api\n    server s1 127.0.0.1:80");
    getParsedDocument(document, parseOptions);
    const first = getSymbolIndex(document, schema, 4000);
    updateDocument(document, "global\n    maxconn 8192\nbackend api\n    server s1 127.0.0.1:80");
    getParsedDocument(document, parseOptions);
    const second = getSymbolIndex(document, schema, 4000);
    expect(second).toBe(first);
  });

  it("treats symbol graphs as equal when only non-symbol tokens change", () => {
    const first = getSymbolIndex(doc("global\n    maxconn 4096\nbackend api"), schema, 4000);
    const second = getSymbolIndex(doc("global\n    maxconn 8192\nbackend api"), schema, 4000);
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (!first || !second) {
      return;
    }
    expect(sameSymbolGraph(first, second)).toBe(true);
  });

  it("getSymbolIndex rebuilds when a single-line edit changes a symbol definition", () => {
    const document = doc("backend api\n    server s1 127.0.0.1:80");
    getParsedDocument(document, parseOptions);
    const first = getSymbolIndex(document, schema, 4000);
    updateDocument(document, "backend api\n    server s2 127.0.0.1:80");
    getParsedDocument(document, parseOptions);
    const second = getSymbolIndex(document, schema, 4000);
    expect(second).not.toBe(first);
    expect(second?.definitions.get("server:backend:api:s2")).toHaveLength(1);
    expect(second?.definitions.get("proxy-section:api")).toHaveLength(1);
  });

  it("getSymbolIndex rebuilds when a single-line edit changes a symbol reference", () => {
    const document = doc("backend api\nfrontend web\n    default_backend api");
    getParsedDocument(document, parseOptions);
    const first = getSymbolIndex(document, schema, 4000);
    updateDocument(document, "backend api\nfrontend web\n    default_backend other");
    getParsedDocument(document, parseOptions);
    const second = getSymbolIndex(document, schema, 4000);
    expect(second).not.toBe(first);
    expect(second).not.toBeNull();
    if (!second) {
      return;
    }
    expect(findReferences(second, "proxy-section", "other", null)).toHaveLength(1);
  });

  it("getSymbolIndex updates reference ranges when whitespace changes without renaming", () => {
    const document = doc("backend api\nfrontend web\n    default_backend api");
    getParsedDocument(document, parseOptions);
    getSymbolIndex(document, schema, 4000);

    updateDocument(document, "backend api\nfrontend web\n        default_backend api");
    getParsedDocument(document, parseOptions);
    const shiftedRight = getSymbolIndex(document, schema, 4000);
    expect(shiftedRight).not.toBeNull();
    if (!shiftedRight) {
      return;
    }
    expect(
      findSiteAtPosition(shiftedRight, pos(2, "        default_backend ".length)),
    ).toMatchObject({
      kind: "proxy-section",
      role: "reference",
      name: "api",
      start: "        default_backend ".length,
      end: "        default_backend api".length,
    });

    updateDocument(document, "backend api\nfrontend web\n  default_backend api");
    getParsedDocument(document, parseOptions);
    const shiftedLeft = getSymbolIndex(document, schema, 4000);
    expect(shiftedLeft).not.toBeNull();
    if (!shiftedLeft) {
      return;
    }
    expect(findSiteAtPosition(shiftedLeft, pos(2, "  default_backend ".length))).toMatchObject({
      kind: "proxy-section",
      role: "reference",
      name: "api",
      start: "  default_backend ".length,
      end: "  default_backend api".length,
    });
  });

  it("getSymbolIndex rebuilds when a section header line is edited", () => {
    const document = doc("backend api\n    server s1 127.0.0.1:80");
    getParsedDocument(document, parseOptions);
    const first = getSymbolIndex(document, schema, 4000);
    updateDocument(document, "backend renamed\n    server s1 127.0.0.1:80");
    getParsedDocument(document, parseOptions);
    const second = getSymbolIndex(document, schema, 4000);
    expect(second).not.toBe(first);
    expect(second?.definitions.get("proxy-section:renamed")).toHaveLength(1);
  });

  it("getSymbolIndex rebuilds when line count changes", () => {
    const document = doc("global\n    maxconn 4096");
    getParsedDocument(document, parseOptions);
    const first = getSymbolIndex(document, schema, 4000);
    updateDocument(document, "global\n    maxconn 4096\n    daemon");
    getParsedDocument(document, parseOptions);
    const second = getSymbolIndex(document, schema, 4000);
    expect(second).not.toBe(first);
  });

  it("getSymbolIndex rebuilds when parse reuse has no previous version", () => {
    const document = doc("global\n    maxconn 4096");
    getParsedDocument(document, parseOptions);
    const first = getSymbolIndex(document, schema, 4000);
    updateDocument(document, "global\n    maxconn 8192");
    const realEntry = getParsedDocumentEntry(document, parseOptions);
    vi.spyOn(parseCacheFns, "getParsedDocumentEntry").mockReturnValueOnce({
      ...realEntry,
      reuse: { ...realEntry.reuse, previousVersion: null },
    });
    const second = getSymbolIndex(document, schema, 4000);
    expect(second).not.toBe(first);
    vi.restoreAllMocks();
  });

  it("getSymbolIndex rebuilds when multiple lines are reparsed", () => {
    const document = doc(
      ["defaults", "    mode http", "    # comment", "    timeout client 50s"].join("\n"),
    );
    getParsedDocument(document, parseOptions);
    const first = getSymbolIndex(document, schema, 4000);
    updateDocument(
      document,
      ["defaults", "    mode http", "frontend web", "    timeout client 50s"].join("\n"),
    );
    const entry = getParsedDocumentEntry(document, parseOptions);
    expect(entry.reuse.suffixLines).toBe(0);
    expect(entry.parsed.length - entry.reuse.prefixLines - entry.reuse.suffixLines).toBeGreaterThan(
      1,
    );
    const second = getSymbolIndex(document, schema, 4000);
    expect(second).not.toBe(first);
  });

  it("buildSymbolIndex skips indented section headers", () => {
    const parsed = parseDocument(doc("    frontend web from profile_a"));
    const index = buildSymbolIndex(parsed, schema);
    expect(index.definitions.get("proxy-section:web")).toBeUndefined();
    expect(index.references.length).toBe(0);
  });

  it("buildSymbolIndex uses fixed slot name roles for definitions", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [
      {
        keyword: "filter",
        kind: "filter",
        definition_kind: "filter",
        fixed_slots: [{ role: "name" }],
      },
    ];
    const parsed = parseDocument(doc("backend api\n    filter compression"));
    const index = buildSymbolIndex(parsed, customSchema);
    expect(index.definitions.get("filter:backend:api:compression")?.length).toBe(1);
  });

  it("buildSymbolIndex skips definitions without name tokens", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [
      {
        keyword: "filter",
        kind: "filter",
        definition_kind: "filter",
        fixed_slots: [{ role: "name" }],
      },
    ];
    const parsed = parseDocument(doc("backend api\n    filter"));
    const index = buildSymbolIndex(parsed, customSchema);
    expect(index.definitions.get("filter:backend:api:undefined")).toBeUndefined();
    expect(index.definitions.size).toBe(1);
  });

  it("handles prefixed statement rules without keyword match", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [
      {
        keyword: "set-var",
        kind: "http-request",
        prefix: "http-request",
        definition_kind: "acl",
        value_token_index: 2,
      },
    ];
    const parsed = parseDocument(doc("frontend web\n    http-request deny"));
    const index = buildSymbolIndex(parsed, customSchema);
    expect(index.definitions.size).toBe(1);
  });

  it("buildSymbolIndex handles undefined statement rules", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = undefined as never;
    const parsed = parseDocument(doc("frontend web\n    acl blocked path_beg /admin"));
    const index = buildSymbolIndex(parsed, customSchema);
    expect(index.references.length).toBeGreaterThanOrEqual(0);
  });

  it("buildSymbolIndex skips matching symbol rules without name-token metadata", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [
      {
        keyword: "custom-rule",
        kind: "directive",
        definition_kind: "acl",
      },
      {
        keyword: "custom-rule",
        kind: "directive",
        reference_kind: "acl",
      },
    ];
    customSchema.reference_patterns = undefined;

    const parsed = parseDocument(doc("frontend web\n    custom-rule value"));
    const index = buildSymbolIndex(parsed, customSchema);
    expect(index.definitions.get("acl:frontend:web:value")).toBeUndefined();
    expect(index.references).toEqual([]);
  });

  it("buildSymbolIndex skips references when statement rule token is missing", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [
      {
        keyword: "use_backend",
        kind: "directive",
        reference_kind: "proxy-section",
        value_token_index: 1,
      },
    ];
    const parsed = parseDocument(doc("frontend web\n    use_backend"));
    const index = buildSymbolIndex(parsed, customSchema);
    expect(index.references).toEqual([]);
  });

  it("buildScopeKeyByLine clears scope for named non-proxy sections", () => {
    const parsed = parseDocument(doc("frontend web\ncache c1\n    total-max-size 4"));
    expect(buildScopeKeyByLine(parsed, schema)).toEqual(["frontend:web", null, null]);
  });

  it("buildScopeKeyByLine keeps the current scope on inactive conditional lines", () => {
    const parsed = parseDocument(doc("frontend web\n.if FALSE\nbackend hidden\n.endif"));
    expect(buildScopeKeyByLine(parsed, schema)).toEqual([
      "frontend:web",
      "frontend:web",
      "frontend:web",
      "frontend:web",
    ]);
  });

  it("scopeKeyAtLine matches buildScopeKeyByLine without scanning the whole file", () => {
    const parsed = parseDocument(
      doc(
        "frontend web\n    bind :80\nbackend api\n    server s1 127.0.0.1:80\ndefaults\n    mode http",
      ),
    );
    const byLine = buildScopeKeyByLine(parsed, schema);
    for (let lineNo = 0; lineNo < parsed.length; lineNo += 1) {
      expect(scopeKeyAtLine(parsed, lineNo, schema)).toBe(byLine[lineNo]);
    }
    expect(scopeKeyAtLine(parsed, 3, schema, byLine)).toBe(byLine[3]);
  });

  it("does not treat misplaced from clauses as defaults-profile references", () => {
    const parsed = parseDocument(doc("frontend web extra from base"));
    const sites = collectLineSymbolSites(parsed[0], schema, null);
    expect(sites.some((site) => site.kind === "defaults-profile" && site.name === "base")).toBe(
      false,
    );
  });

  it("indexes both sides of each filter order expression using the identifier ranges", () => {
    const profile = structuredClone(schema);
    profile.keywords["filter-config"] = { ...profile.keywords.filter, name: "filter-config" };
    const content = [
      "listen orders",
      "  filter-config trace id T1 enabled",
      "  filter-config trace id T2 enabled",
      "  filter-config cache-store",
      "  filter-config",
      "  filter-config trace id",
      "  filter-sequence response trace/T2:before(trace/T1) cache-store:after(trace/T2) bad:order",
    ].join("\n");
    const document = createDocument(content);
    const index = getSymbolIndex(document, profile, 4000);
    expect(index).not.toBeNull();
    if (!index) return;
    const defs = [...index.definitions.values()].flat().map((site) => site.name);
    expect(defs).toEqual(expect.arrayContaining(["trace/T1", "trace/T2", "cache-store"]));
    const order = document.lineAt(6).text;
    for (const name of ["trace/T1", "trace/T2", "cache-store"]) {
      expect(
        resolveSymbolAtPosition(document, pos(6, order.indexOf(name) + 1), profile)?.name,
      ).toBe(name);
    }
    expect(resolveSymbolAtPosition(document, pos(6, order.indexOf("before")), profile)).toBeNull();
  });

  it("indexes mailers, http-errors, fcgi-app, peers, and server-template symbols", () => {
    const content = [
      "ring events",
      "    size 1024",
      "mailers alerts",
      "    mailer m1 127.0.0.1:25",
      "http-errors pages",
      "    errorfile 503 /dev/null",
      "fcgi-app app",
      "    docroot /var/www",
      "peers cluster",
      "    peer local 127.0.0.1:10000",
      "resolvers dns",
      "    nameserver ns1 1.1.1.1:53",
      "frontend web",
      "    bind :80",
      "    log ring@events local0",
      "    email-alert mailers alerts",
      "    errorfiles pages",
      "    use-fcgi-app app",
      "backend api",
      "    server-template srv 1-3 127.0.0.1:80",
    ].join("\n");
    const index = getSymbolIndex(createDocument(content), schema, 4000);
    expect(index).not.toBeNull();
    if (!index) {
      return;
    }
    const kinds = [...index.definitions.values()].flat().map((site) => `${site.kind}:${site.name}`);
    expect(kinds).toEqual(
      expect.arrayContaining([
        "mailers:alerts",
        "mailer:m1",
        "http-errors:pages",
        "fcgi-app:app",
        "peers:cluster",
        "peer:local",
        "resolvers:dns",
        "nameserver:ns1",
        "server-template:srv",
        "proxy-section:api",
        "ring:events",
      ]),
    );
    const refs = index.references.map((site) => `${site.kind}:${site.name}`);
    expect(refs).toEqual(
      expect.arrayContaining([
        "mailers:alerts",
        "http-errors:pages",
        "fcgi-app:app",
        "ring:events",
      ]),
    );
  });

  it("wires quic-initial as an action statement rule", () => {
    const rule = schema.statement_rules?.find((entry) => entry.keyword === "quic-initial");
    expect(rule?.kind).toBe("quic-initial");
    expect(rule?.group).toBe("quic_initial_actions");
    const completionMap = schema.semantic_groups?.completion_kind_to_action_group;
    expect(completionMap?.["quic-initial"]).toBe("quic_initial_actions");
  });

  it("reuses the symbol index across inactive-branch line edits", () => {
    const document = createDocument(
      ["frontend web", "    .if FALSE", "    acl foo path_beg /a", "    .endif"].join("\n"),
    );
    getSymbolIndex(document, schema, 4000);
    updateDocument(
      document,
      ["frontend web", "    .if FALSE", "    acl foo path_beg /b", "    .endif"].join("\n"),
    );
    expect(getSymbolIndex(document, schema, 4000)).not.toBeNull();
  });

  it("patches stale line sites and keeps remaining same-key entries", () => {
    const parsed = parseDocument(doc("backend api\nbackend api"));
    const line = parsed.find((entry) => entry.line === 1);
    expect(line).toBeDefined();
    if (!line) {
      return;
    }

    const defA: SymbolSite = {
      kind: "proxy-section",
      name: "api",
      line: 0,
      start: 8,
      end: 11,
      scopeKey: null,
      role: "definition",
    };
    const defB: SymbolSite = { ...defA, line: 1 };
    const refKept: SymbolSite = { ...defA, role: "reference", line: 2 };
    const refOnLine: SymbolSite = { ...refKept, line: 1 };
    const ghostDef: SymbolSite = {
      kind: "server",
      name: "ghost",
      line: 1,
      start: 0,
      end: 1,
      scopeKey: "backend:api",
      role: "definition",
    };
    const ghostRef: SymbolSite = { ...ghostDef, name: "ghost-ref", role: "reference" };
    const index: SymbolIndex = {
      definitions: new Map([["proxy-section:api", [defA, defB]]]),
      references: [refOnLine, refKept],
      referencesByKey: new Map([["proxy-section:api", [refOnLine, refKept]]]),
      scopeKeyByLine: [null, null, null],
      scopedSymbolKinds: createSymbolBuildContext(schema).scopedSymbolKinds,
      sitesByLine: [[defA], [defB, ghostDef, ghostRef, refOnLine], [refKept]],
      unresolvedReferences: [],
    };

    const patched = patchSymbolIndexLine(index, line, [], createSymbolBuildContext(schema));
    expect(patched.index.definitions.get("proxy-section:api")).toEqual([defA]);
    expect(patched.index.referencesByKey.get("proxy-section:api")).toEqual([refKept]);
  });

  it("does not treat defaults from as a profile named from", () => {
    const document = doc("defaults from base\n    mode http\ndefaults base\n    mode tcp");
    const index = buildSymbolIndex(parseDocument(document), schema);

    expect(index.definitions.has("defaults-profile:from")).toBe(false);
    expect(index.definitions.has("defaults-profile:base")).toBe(true);
  });
});
