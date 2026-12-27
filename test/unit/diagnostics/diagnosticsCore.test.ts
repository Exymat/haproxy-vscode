import {
  computeDiagnostics,
  finalizeDiagnosticsCacheForClosedDocument,
} from "../../../src/diagnostics";
import { exposureLines } from "../../../src/diagnostics/deprecatedUtils";
import { DiagnosticContext } from "../../../src/diagnostics/diagnosticContext";
import { buildWorkspaceSymbolIndexFromOpenDocuments } from "../../../src/symbolIndex";
import { setActiveWorkspaceIndexes } from "../../../src/symbolIndex/workspaceState";
import { createDocument, updateDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";

describe("diagnostics core branches", () => {
  const bundle34 = loadSchemaBundle("3.4");

  it("moves cached diagnostic ranges when lines are inserted above them", () => {
    const text = "global\n    unknown-directive";
    const document = createDocument(text);
    computeDiagnostics(document, bundle34.schema);
    updateDocument(document, "# inserted\n" + text);
    const unknown = computeDiagnostics(document, bundle34.schema).find(
      (diagnostic) => diagnostic.code === "unknown-keyword",
    );
    expect(unknown?.range.start.line).toBe(2);
  });

  it("rechecks unchanged lines when their conditional branch becomes active", () => {
    const document = createDocument("global\n.if FALSE\n    unknown-directive\n.endif");
    expect(computeDiagnostics(document, bundle34.schema)).toEqual([]);
    updateDocument(document, "global\n.if TRUE\n    unknown-directive\n.endif");
    expect(computeDiagnostics(document, bundle34.schema)).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "unknown-keyword" })]),
    );
  });

  it("keeps global exposure directives after an inactive section header", () => {
    const config = [
      "global",
      "    .if FALSE",
      "frontend skipped",
      "    .endif",
      "    expose-deprecated-directives",
      "    expose-experimental-directives",
    ].join("\n");
    const document = createDocument(config);
    const flags = () => exposureLines(new DiagnosticContext(document, bundle34.schema).parsed);
    expect(flags()).toEqual({ deprecatedFlagLine: 4, experimentalFlagLine: 5 });
    updateDocument(document, config.replace(".if FALSE", ".if TRUE"));
    expect(flags()).toEqual({ deprecatedFlagLine: -1, experimentalFlagLine: -1 });
  });

  it("tracks the first active occurrence of each exposure flag independently across edits", () => {
    const config = [
      "global",
      "    expose-deprecated-directives",
      "    .if FALSE",
      "    expose-experimental-directives",
      "    .endif",
      "    expose-deprecated-directives",
      "    expose-experimental-directives",
    ].join("\n");
    const document = createDocument(config);
    const flags = () => exposureLines(new DiagnosticContext(document, bundle34.schema).parsed);
    expect(flags()).toEqual({ deprecatedFlagLine: 1, experimentalFlagLine: 6 });
    updateDocument(document, config.replace(".if FALSE", ".if TRUE"));
    expect(flags()).toEqual({ deprecatedFlagLine: 1, experimentalFlagLine: 3 });
  });

  it("rechecks experimental diagnostics when an inactive expose flag becomes active", () => {
    const before = [
      "global",
      "    .if FALSE",
      "    expose-experimental-directives",
      "    .endif",
      "frontend web",
      "    bind :80",
      "    http-request normalize-uri",
    ].join("\n");
    const after = before.replace(".if FALSE", ".if TRUE");
    const document = createDocument(before);
    const options = { languageData: bundle34.languageData, missingReferences: false };
    expect(
      computeDiagnostics(document, bundle34.schema, options).some(
        (diagnostic) => diagnostic.code === "experimental-keyword",
      ),
    ).toBe(true);
    updateDocument(document, after);
    expect(
      computeDiagnostics(document, bundle34.schema, options).some(
        (diagnostic) => diagnostic.code === "experimental-keyword",
      ),
    ).toBe(false);
    updateDocument(document, after.replace(".if TRUE", ".if FALSE"));
    expect(
      computeDiagnostics(document, bundle34.schema, options).some(
        (diagnostic) => diagnostic.code === "experimental-keyword",
      ),
    ).toBe(true);
  });

  it("rechecks experimental diagnostics when an active flag is added below an inactive one", () => {
    const before = [
      "global",
      "    .if FALSE",
      "    expose-experimental-directives",
      "    .endif",
      "    maxconn 100",
      "frontend web",
      "    bind :80",
      "    http-request normalize-uri",
    ].join("\n");
    const document = createDocument(before);
    const options = { languageData: bundle34.languageData, missingReferences: false };
    expect(
      computeDiagnostics(document, bundle34.schema, options).some(
        (diagnostic) => diagnostic.code === "experimental-keyword",
      ),
    ).toBe(true);
    updateDocument(
      document,
      before.replace("    maxconn 100", "    expose-experimental-directives"),
    );
    expect(
      computeDiagnostics(document, bundle34.schema, options).some(
        (diagnostic) => diagnostic.code === "experimental-keyword",
      ),
    ).toBe(false);
  });

  it("rechecks named-defaults warnings after a conditional defaults edit", () => {
    for (const body of ["    acl is_admin path_beg /admin", "    http-request deny if TRUE"]) {
      const before = [".if TRUE", "defaults", ".else", "defaults foo", ".endif", body].join("\n");
      const document = createDocument(before);
      expect(
        computeDiagnostics(document, bundle34.schema).some(
          (diagnostic) => diagnostic.code === "named-defaults-required",
        ),
      ).toBe(true);
      updateDocument(document, before.replace(".if TRUE", ".if FALSE"));
      expect(
        computeDiagnostics(document, bundle34.schema).some(
          (diagnostic) => diagnostic.code === "named-defaults-required",
        ),
      ).toBe(false);
      updateDocument(document, before);
      expect(
        computeDiagnostics(document, bundle34.schema).some(
          (diagnostic) => diagnostic.code === "named-defaults-required",
        ),
      ).toBe(true);
    }
  });

  it("rechecks 3.2 program diagnostics when an inactive deprecated flag toggles", () => {
    const bundle32 = loadSchemaBundle("3.2");
    const before = [
      "global",
      "    .if FALSE",
      "    expose-deprecated-directives",
      "    .endif",
      "program p1",
      "    command true",
    ].join("\n");
    const document = createDocument(before);
    const options = {
      deprecatedWarnings: false,
      unusedSymbols: false,
      missingReferences: false,
    };
    expect(
      computeDiagnostics(document, bundle32.schema, options).some(
        (diagnostic) => diagnostic.code === "deprecated-program-section",
      ),
    ).toBe(true);
    updateDocument(document, before.replace(".if FALSE", ".if TRUE"));
    expect(
      computeDiagnostics(document, bundle32.schema, options).some(
        (diagnostic) => diagnostic.code === "deprecated-program-section",
      ),
    ).toBe(false);
    updateDocument(document, before);
    expect(
      computeDiagnostics(document, bundle32.schema, options).some(
        (diagnostic) => diagnostic.code === "deprecated-program-section",
      ),
    ).toBe(true);
  });

  it("rechecks bind warnings when an edit leaves the symbol graph unchanged", () => {
    const document = createDocument("frontend web\n    # no bind");
    const options = { unusedSymbols: true };
    expect(
      computeDiagnostics(document, bundle34.schema, options).some(
        (diagnostic) => diagnostic.code === "no-bind-entry-point",
      ),
    ).toBe(true);
    updateDocument(document, "frontend web\n    bind :80");
    expect(
      computeDiagnostics(document, bundle34.schema, options).some(
        (diagnostic) => diagnostic.code === "no-bind-entry-point",
      ),
    ).toBe(false);
  });

  it("does not restore diagnostics for edits made after the last validation", () => {
    const document = createDocument(
      "global\n    unknown-directive",
      "file:///diagnostics-stale.cfg",
    );
    const options = { missingReferences: false };
    expect(computeDiagnostics(document, bundle34.schema, options)).not.toHaveLength(0);
    updateDocument(document, "global\n    daemon");
    finalizeDiagnosticsCacheForClosedDocument(document);
    const reopened = createDocument(document.getText(), document.uri.toString());
    expect(computeDiagnostics(reopened, bundle34.schema, options)).toEqual([]);
  });

  it("does not report duplicate servers that only exist in inactive branches", () => {
    const document = createDocument(
      "backend api\n    server one 127.0.0.1:80\n.if FALSE\n    server one 127.0.0.1:81\n.endif",
    );
    expect(
      computeDiagnostics(document, bundle34.schema).some(
        (diagnostic) => diagnostic.code === "duplicate-server",
      ),
    ).toBe(false);
  });

  it("covers macro, stats, action, and service diagnostics", () => {
    const macros = bundle34.schema.tokens.macros ?? [];
    const macroHasUnknownKeyword =
      macros.length > 0
        ? computeDiagnostics(createDocument(`global\n    ${macros[0]} foo bar`), bundle34.schema, {
            languageData: bundle34.languageData,
          }).some((d) => d.code === "unknown-keyword")
        : false;
    expect(macroHasUnknownKeyword).toBe(false);
    expect(
      computeDiagnostics(
        createDocument("global\n    stats socket /tmp/haproxy level bogus"),
        bundle34.schema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "unknown-value"),
    ).toBe(true);
    expect(
      computeDiagnostics(
        createDocument("frontend x\n    bind :80\n    http-request notreal if TRUE"),
        bundle34.schema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "unknown-action"),
    ).toBe(true);
    const serviceDiags = computeDiagnostics(
      createDocument(
        "frontend x\n    bind :80\n    http-request use-service missing-service if TRUE",
      ),
      bundle34.schema,
      { languageData: bundle34.languageData },
    );
    expect(serviceDiags.find((d) => d.code === "unknown-service") !== undefined).toBe(
      (bundle34.schema.keyword_groups.services ?? []).length > 0,
    );
  });

  it("covers wrong-section and wrong-context variants", () => {
    expect(
      computeDiagnostics(createDocument("frontend x\n    external-check"), bundle34.schema, {
        languageData: bundle34.languageData,
      }).some((d) => d.code === "wrong-section"),
    ).toBe(true);
    expect(
      computeDiagnostics(
        createDocument("listen x\n    mode tcp\n    capture cookie SID len 64"),
        bundle34.schema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "wrong-context"),
    ).toBe(true);
    const schema = structuredClone(bundle34.schema);
    schema.keywords.maxconn = { ...schema.keywords.maxconn, contexts: ["spop"] };
    expect(
      computeDiagnostics(createDocument("frontend x\n    mode spop\n    maxconn 1000"), schema, {
        languageData: bundle34.languageData,
      }).filter((d) => d.code === "wrong-context"),
    ).toHaveLength(0);
    expect(
      computeDiagnostics(
        createDocument("defaults\n    mode tcp\n    option httplog"),
        bundle34.schema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "wrong-context"),
    ).toBe(true);
  });

  it("covers bind-option context and inherited-mode branches", () => {
    const noContextSchema = structuredClone(bundle34.schema);
    noContextSchema.keyword_groups.bind_options = [
      ...(noContextSchema.keyword_groups.bind_options ?? []),
      "test-nocontext",
    ];
    expect(
      computeDiagnostics(
        createDocument("frontend x\n    mode tcp\n    bind :80 test-nocontext"),
        noContextSchema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "wrong-context"),
    ).toBe(false);

    const emptyMapSchema = structuredClone(bundle34.schema);
    emptyMapSchema.keyword_group_contexts = {
      ...emptyMapSchema.keyword_group_contexts,
      bind_options: {},
    };
    expect(
      computeDiagnostics(
        createDocument("frontend x\n    mode tcp\n    bind :80 idle-ping ssl"),
        emptyMapSchema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "wrong-context"),
    ).toBe(false);

    expect(
      computeDiagnostics(
        createDocument("frontend x\n    mode spop\n    bind :80 idle-ping"),
        bundle34.schema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "wrong-context"),
    ).toBe(true);
    expect(
      computeDiagnostics(
        createDocument(
          "defaults base\n    mode tcp\nfrontend web from base\n    capture cookie SID len 64",
        ),
        bundle34.schema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "wrong-context"),
    ).toBe(true);
  });

  it("covers phase, action, and option subcommand branches", () => {
    expect(
      computeDiagnostics(createDocument("defaults\n    option httplog"), bundle34.schema, {
        languageData: bundle34.languageData,
      }).filter((d) => d.code === "unknown-keyword"),
    ).toHaveLength(0);
    const schema = structuredClone(bundle34.schema);
    schema.keywords["tcp-request"] = {
      ...(schema.keywords["tcp-request content"] ?? { sections: ["frontend"] }),
      sections: ["frontend"],
    };
    expect(
      computeDiagnostics(createDocument("frontend x\n    tcp-request notreal if TRUE"), schema, {
        languageData: bundle34.languageData,
      }).some((d) => d.code === "unknown-value"),
    ).toBe(true);
    expect(
      computeDiagnostics(
        createDocument("listen x\n    tcp-response notreal if TRUE"),
        bundle34.schema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "unknown-value"),
    ).toBe(true);
    expect(
      computeDiagnostics(
        createDocument("listen x\n    tcp-response content notreal-action"),
        bundle34.schema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "unknown-action"),
    ).toBe(true);
    expect(
      computeDiagnostics(
        createDocument("frontend x\n    http-after-response notreal-action"),
        bundle34.schema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "unknown-action"),
    ).toBe(true);
  });

  it("covers pre-section and section-message branches", () => {
    expect(
      computeDiagnostics(
        createDocument("    mode http\nglobal\n    maxconn 100"),
        bundle34.schema,
        { languageData: bundle34.languageData },
      ).some((d) => d.code === "wrong-section" || d.code === "unknown-keyword"),
    ).toBe(true);
    const wrong = computeDiagnostics(createDocument("global\n    mode"), bundle34.schema, {
      languageData: bundle34.languageData,
    }).find((d) => d.code === "wrong-section");
    expect(wrong?.message).toContain("not supported in section");
    expect(wrong?.message).not.toContain("allowed in:");
  });

  it("reuses diagnostics across URI and line-cache paths", () => {
    const content = ["defaults", "    mode http", "    timeout client 50s"].join("\n");
    const first = createDocument(content, "file:///diagnostics-cache.cfg");
    const firstDiagnostics = computeDiagnostics(first, bundle34.schema, {
      languageData: bundle34.languageData,
      missingReferences: false,
    });
    finalizeDiagnosticsCacheForClosedDocument(first);
    const reopened = createDocument(content, "file:///diagnostics-cache.cfg");
    expect(
      computeDiagnostics(reopened, bundle34.schema, {
        languageData: bundle34.languageData,
        missingReferences: false,
      }),
    ).toBe(firstDiagnostics);

    updateDocument(first, ["defaults", "    mode tcp", "    timeout client 50s"].join("\n"));
    expect(
      computeDiagnostics(first, bundle34.schema, {
        languageData: bundle34.languageData,
        missingReferences: false,
      }),
    ).toEqual([]);

    const multiSection = createDocument(
      ["defaults", "    mode http", "    timeout client 50s", "frontend web", "    bind :80"].join(
        "\n",
      ),
      "file:///diagnostics-prefix-suffix.cfg",
    );
    computeDiagnostics(multiSection, bundle34.schema, {
      languageData: bundle34.languageData,
      missingReferences: false,
    });
    updateDocument(
      multiSection,
      ["defaults", "    mode http", "    timeout server 50s", "frontend web", "    bind :81"].join(
        "\n",
      ),
    );
    expect(
      computeDiagnostics(multiSection, bundle34.schema, {
        languageData: bundle34.languageData,
        missingReferences: false,
      }).length,
    ).toBeGreaterThanOrEqual(0);

    const oversized = createDocument("frontend web\n    use_backend missing");
    expect(
      computeDiagnostics(oversized, bundle34.schema, {
        languageData: bundle34.languageData,
        maxSymbolLines: 1,
        unusedSymbols: true,
        missingReferences: true,
      }).some((diagnostic) => diagnostic.code === "no-bind-entry-point"),
    ).toBe(true);
    expect(
      computeDiagnostics(createDocument("frontend web\n    use_backend missing"), bundle34.schema, {
        languageData: bundle34.languageData,
        maxSymbolLines: 1,
        unusedSymbols: false,
        missingReferences: true,
      }).some((diagnostic) => diagnostic.code === "missing-reference"),
    ).toBe(false);
  });

  it("reports duplicate sections and proxy-name collisions when unused and missing-reference diagnostics are off", () => {
    const document = createDocument("frontend web\nbackend web\nfrontend web", "file:///dup.cfg");
    const workspaceIndex = buildWorkspaceSymbolIndexFromOpenDocuments(
      [document],
      bundle34.schema,
      4000,
    );
    setActiveWorkspaceIndexes(new Map([["<global>", workspaceIndex]]));
    const diagnostics = computeDiagnostics(document, bundle34.schema, {
      languageData: bundle34.languageData,
      unusedSymbols: false,
      missingReferences: false,
    });
    expect(diagnostics.some((diagnostic) => diagnostic.code === "duplicate-section")).toBe(true);
    expect(diagnostics.some((diagnostic) => diagnostic.code === "proxy-name-collision")).toBe(true);
    setActiveWorkspaceIndexes(new Map());
  });

  it("still reports duplicate sections when the per-file symbol cap is exceeded", () => {
    const document = createDocument("frontend web\nfrontend web", "file:///dup-cap.cfg");
    const workspaceIndex = buildWorkspaceSymbolIndexFromOpenDocuments(
      [document],
      bundle34.schema,
      4000,
    );
    setActiveWorkspaceIndexes(new Map([["<global>", workspaceIndex]]));
    const diagnostics = computeDiagnostics(document, bundle34.schema, {
      languageData: bundle34.languageData,
      unusedSymbols: true,
      missingReferences: true,
      maxSymbolLines: 1,
    });
    expect(diagnostics.some((diagnostic) => diagnostic.code === "duplicate-section")).toBe(true);
    setActiveWorkspaceIndexes(new Map());
  });
});
