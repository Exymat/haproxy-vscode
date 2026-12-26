import { computeDiagnostics } from "../../../src/diagnostics";
import {
  buildExperimentalIndex,
  lineUsesExperimental,
  unusedExperimentalFlagDiagnostics,
} from "../../../src/diagnostics/experimentalDiagnostics";
import {
  parseHaproxyVersion,
  versionAtLeast,
  versionEquals,
} from "../../../src/diagnostics/haproxyVersion";
import { duplicateServerDiagnostics } from "../../../src/diagnostics/versioned/duplicateServers";
import { dynamicServerEnabledDiagnostics } from "../../../src/diagnostics/versioned/dynamicServerEnabled";
import {
  emptyArgumentDiagnostics,
  emptyArgumentSeverity,
} from "../../../src/diagnostics/versioned/emptyArguments";
import { mailersDiagnostics } from "../../../src/diagnostics/versioned/mailers";
import { programSectionDiagnostics } from "../../../src/diagnostics/versioned/programSection";
import { bindProcessDeprecatedDiagnostics } from "../../../src/diagnostics/versioned/bindProcessDeprecated";
import { bindProcessOptionDiagnostics } from "../../../src/diagnostics/versioned/bindProcessOption";
import { leftoverRemovedKeywordDiagnostics } from "../../../src/diagnostics/versioned/leftoverRemovedKeywords";
import { valueCapDiagnostics } from "../../../src/diagnostics/versioned/valueCaps";
import type { HaproxyLanguageData } from "../../../src/language/languageData";
import type { HaproxySchema } from "../../../src/schema/types";
import { createDocument } from "../../helpers/document";
import { formatDiagnosticCode } from "../../helpers/diagnosticFormat";
import { parseDocument, parseDocumentLines } from "../../helpers/parse";
import { loadSchemaBundle } from "../../helpers/schema";
import * as vscode from "vscode";

function diagnosticsFor(version: string, text: string) {
  const bundle = loadSchemaBundle(version);
  return computeDiagnostics(createDocument(text), bundle.schema, {
    languageData: bundle.languageData,
    unusedSymbols: false,
    missingReferences: false,
  });
}

function codes(diagnostics: vscode.Diagnostic[]): string[] {
  return diagnostics.map((diagnostic) => formatDiagnosticCode(diagnostic.code));
}

function schemaWithVersion(version: string, schemaVersion = "3.4"): HaproxySchema {
  return { ...loadSchemaBundle(schemaVersion).schema, version };
}

describe("missed HAProxy parser rules", () => {
  it("diagnoses duplicate server names with the versioned id rules", () => {
    const noId = "backend web\n    server app 127.0.0.1:80\n    server app 127.0.0.1:81";
    const withId =
      "backend web\n    server app 127.0.0.1:80 id 1\n    server app 127.0.0.1:81 id 2";

    const v30 = diagnosticsFor("3.0", noId).filter(
      (diagnostic) => formatDiagnosticCode(diagnostic.code) === "duplicate-server",
    );
    expect(v30).toHaveLength(2);
    expect(v30[0]?.severity).toBe(vscode.DiagnosticSeverity.Error);

    expect(
      diagnosticsFor("3.0", withId).filter(
        (diagnostic) => formatDiagnosticCode(diagnostic.code) === "duplicate-server",
      ),
    ).toEqual([]);

    const v32Warn = diagnosticsFor("3.2", withId).filter(
      (diagnostic) => formatDiagnosticCode(diagnostic.code) === "duplicate-server",
    );
    expect(v32Warn).toHaveLength(2);
    expect(v32Warn[0]?.severity).toBe(vscode.DiagnosticSeverity.Warning);

    const v34 = diagnosticsFor("3.4", withId).filter(
      (diagnostic) => formatDiagnosticCode(diagnostic.code) === "duplicate-server",
    );
    expect(v34).toHaveLength(2);
    expect(v34[0]?.severity).toBe(vscode.DiagnosticSeverity.Error);
  });

  it("reports empty arguments on 3.2 and 3.4 only", () => {
    const text = 'frontend web\n    bind :80\n    acl ok path ""';
    expect(codes(diagnosticsFor("3.0", text))).not.toContain("empty-argument");

    const warning = diagnosticsFor("3.2", text).filter(
      (diagnostic) => formatDiagnosticCode(diagnostic.code) === "empty-argument",
    );
    expect(warning).toHaveLength(1);
    expect(warning[0]?.severity).toBe(vscode.DiagnosticSeverity.Warning);

    const error = diagnosticsFor("3.4", text).filter(
      (diagnostic) => formatDiagnosticCode(diagnostic.code) === "empty-argument",
    );
    expect(error).toHaveLength(1);
    expect(error[0]?.severity).toBe(vscode.DiagnosticSeverity.Error);
  });

  it("blocks 3.2 program sections unless expose-deprecated-directives is set", () => {
    const blocked = diagnosticsFor("3.2", "program checker\n    command /bin/true");
    expect(codes(blocked)).toContain("deprecated-program-section");

    const allowed = diagnosticsFor(
      "3.2",
      "global\n    expose-deprecated-directives\nprogram checker\n    command /bin/true",
    );
    expect(codes(allowed)).not.toContain("deprecated-program-section");

    expect(codes(diagnosticsFor("3.0", "program checker\n    command /bin/true"))).not.toContain(
      "deprecated-program-section",
    );
  });

  it("warns on 3.2 mailers use and on 3.4 mailers without Lua", () => {
    const used = "mailers alerts\nfrontend web\n    email-alert mailers alerts";
    const v32 = diagnosticsFor("3.2", used).filter(
      (diagnostic) => formatDiagnosticCode(diagnostic.code) === "deprecated-mailers",
    );
    expect(v32).toHaveLength(1);
    expect(v32[0]?.severity).toBe(vscode.DiagnosticSeverity.Warning);

    const v34 = diagnosticsFor("3.4", used).filter(
      (diagnostic) => formatDiagnosticCode(diagnostic.code) === "deprecated-mailers",
    );
    expect(v34).toHaveLength(1);

    const withLua = diagnosticsFor(
      "3.4",
      "global\n    lua-load mailers.lua\nmailers alerts\nfrontend web\n    email-alert mailers alerts",
    );
    expect(codes(withLua)).not.toContain("deprecated-mailers");
  });

  it("rejects leftover keywords and bind process from 2.8", () => {
    expect(codes(diagnosticsFor("3.4", "global\n    nbproc 2"))).toContain("removed-keyword");
    expect(codes(diagnosticsFor("3.4", "global\n    tune.chksize 128"))).toContain(
      "removed-keyword",
    );
    expect(codes(diagnosticsFor("3.4", "backend web\n    grace 10"))).toContain("removed-keyword");
    expect(codes(diagnosticsFor("3.4", "listen web\n    clitimeout 5s"))).toContain(
      "removed-keyword",
    );

    const bindProcess26 = diagnosticsFor("2.6", "frontend web\n    bind-process 1");
    expect(codes(bindProcess26)).toContain("deprecated-keyword");

    const bindProcess28 = diagnosticsFor("2.8", "frontend web\n    bind :80 process 1");
    expect(codes(bindProcess28)).toContain("removed-keyword");
    expect(codes(diagnosticsFor("2.6", "frontend web\n    bind :80 process 1"))).not.toContain(
      "removed-keyword",
    );
  });

  it("warns on dynamic server enabled in 2.8 and rejects it from 3.0", () => {
    const text = "backend web\n    server-template srv 1-3 127.0.0.1:80 enabled";
    expect(codes(diagnosticsFor("2.6", text))).not.toContain("dynamic-server-enabled");

    const warning = diagnosticsFor("2.8", text).filter(
      (diagnostic) => formatDiagnosticCode(diagnostic.code) === "dynamic-server-enabled",
    );
    expect(warning[0]?.severity).toBe(vscode.DiagnosticSeverity.Warning);

    const error = diagnosticsFor("3.0", text).filter(
      (diagnostic) => formatDiagnosticCode(diagnostic.code) === "dynamic-server-enabled",
    );
    expect(error[0]?.severity).toBe(vscode.DiagnosticSeverity.Error);
  });

  it("requires expose-experimental-directives and enforces 3.4 caps", () => {
    const experimental = "frontend web\n    http-request normalize-uri path-merge-slashes";
    expect(codes(diagnosticsFor("3.4", experimental))).toContain("experimental-keyword");
    expect(
      codes(
        diagnosticsFor(
          "3.4",
          "global\n    expose-experimental-directives\nfrontend web\n    http-request normalize-uri path-merge-slashes",
        ),
      ),
    ).not.toContain("experimental-keyword");

    expect(codes(diagnosticsFor("3.4", "global\n    expose-experimental-directives"))).toContain(
      "unused-experimental-directives",
    );

    expect(codes(diagnosticsFor("3.4", "global\n    tune.stick-counters 101"))).toContain(
      "invalid-value",
    );
    expect(codes(diagnosticsFor("3.4", "global\n    tune.maxpollevents 1000001"))).toContain(
      "invalid-value",
    );
    expect(codes(diagnosticsFor("3.2", "global\n    tune.stick-counters 101"))).not.toContain(
      "invalid-value",
    );
  });

  for (const [prior, introduced, config] of [
    ["2.8", "3.0", "frontend web\n    bind rhttp@127.0.0.1:80"],
    ["3.0", "3.2", "acme le"],
    ["3.2", "3.4", "backend web\n    server app quic4@127.0.0.1:443"],
  ] as const) {
    it(`enables experimental detection between ${prior} and ${introduced}`, () => {
      expect(codes(diagnosticsFor(prior, config))).not.toContain("experimental-keyword");
      expect(codes(diagnosticsFor(introduced, config))).toContain("experimental-keyword");
      expect(codes(diagnosticsFor(introduced + "r1", config))).toContain("experimental-keyword");
    });
  }

  it("covers remaining versioned parser-rule branches", () => {
    expect(parseHaproxyVersion("nope")).toBeNull();
    expect(versionAtLeast("nope", 3, 4)).toBe(false);
    expect(versionEquals("nope", 3, 4)).toBe(false);
    expect(versionAtLeast("3.2r1", 3, 2)).toBe(true);
    expect(versionEquals("3.2r1", 3, 2)).toBe(true);

    const noId32 = diagnosticsFor(
      "3.2",
      "backend web\n    server app 127.0.0.1:80\n    server app 127.0.0.1:81\n    server app 127.0.0.1:82",
    ).filter((diagnostic) => formatDiagnosticCode(diagnostic.code) === "duplicate-server");
    expect(noId32).toHaveLength(3);
    expect(noId32[0]?.severity).toBe(vscode.DiagnosticSeverity.Error);

    const unparsedDupDoc = createDocument(
      "backend web\n    server app 127.0.0.1:80\n    server app 127.0.0.1:81",
    );
    expect(
      duplicateServerDiagnostics(
        unparsedDupDoc,
        parseDocument(unparsedDupDoc, "3.4"),
        schemaWithVersion("nope"),
      ),
    ).toHaveLength(2);

    const templateDoc = createDocument("backend web\n    server-template srv 1-3 127.0.0.1:80");
    const templateLine = parseDocument(templateDoc, "3.4")[1];
    expect(dynamicServerEnabledDiagnostics(templateLine, loadSchemaBundle("3.4").schema)).toEqual(
      [],
    );
    const enabledDoc = createDocument(
      "backend web\n    server-template srv 1-3 127.0.0.1:80 enabled",
    );
    expect(
      dynamicServerEnabledDiagnostics(
        parseDocument(enabledDoc, "3.4")[1],
        schemaWithVersion("nope"),
      ),
    ).toEqual([]);
    expect(
      dynamicServerEnabledDiagnostics(
        parseDocument(enabledDoc, "2.6")[1],
        loadSchemaBundle("2.6").schema,
      ),
    ).toEqual([]);

    const programDoc = createDocument("global\n\nprogram checker\n    command /bin/true");
    const programParsed = parseDocument(programDoc, "3.2");
    expect(
      programSectionDiagnostics(programParsed[2], programParsed, loadSchemaBundle("3.2").schema),
    ).toHaveLength(1);
    expect(
      programSectionDiagnostics(programParsed[2], programParsed, loadSchemaBundle("3.2").schema),
    ).toHaveLength(1);
    expect(
      programSectionDiagnostics(programParsed[2], programParsed, schemaWithVersion("nope", "3.2")),
    ).toEqual([]);
    expect(
      programSectionDiagnostics(programParsed[2], programParsed, schemaWithVersion("3.4", "3.2")),
    ).toHaveLength(1);
    expect(
      programSectionDiagnostics(programParsed[2], programParsed, loadSchemaBundle("3.0").schema),
    ).toEqual([]);

    expect(
      codes(diagnosticsFor("3.2", "frontend web\n    email-alert from alerts@example.com")),
    ).not.toContain("deprecated-mailers");
    expect(
      mailersDiagnostics(
        parseDocument(createDocument("frontend web"), "3.4"),
        schemaWithVersion("nope"),
      ),
    ).toEqual([]);

    const [emptyLine] = parseDocumentLines([""], "3.4");
    expect(leftoverRemovedKeywordDiagnostics(emptyLine)).toEqual([]);
    expect(bindProcessDeprecatedDiagnostics(emptyLine, loadSchemaBundle("3.4").schema)).toEqual([]);
    expect(bindProcessOptionDiagnostics(emptyLine, loadSchemaBundle("3.4").schema)).toEqual([]);
    expect(emptyArgumentSeverity("3.0")).toBeNull();
    expect(emptyArgumentDiagnostics(emptyLine, loadSchemaBundle("3.4").schema)).toEqual([]);
    expect(
      emptyArgumentDiagnostics(
        parseDocument(createDocument('frontend web\n    acl ok path ""'), "3.0")[1],
        loadSchemaBundle("3.0").schema,
      ),
    ).toEqual([]);
    expect(
      valueCapDiagnostics(
        parseDocument(createDocument("global\n    tune.stick-counters 101"), "3.2")[1],
        loadSchemaBundle("3.2").schema,
      ),
    ).toEqual([]);
    expect(valueCapDiagnostics(emptyLine, loadSchemaBundle("3.4").schema)).toEqual([]);
    expect(
      unusedExperimentalFlagDiagnostics(
        parseDocument(createDocument("global\n    expose-experimental-directives"), "3.2"),
        loadSchemaBundle("3.2").schema,
      ),
    ).toEqual([]);
    expect(codes(diagnosticsFor("3.4", "listen web\n    contimeout 5s"))).toContain(
      "removed-keyword",
    );
    expect(codes(diagnosticsFor("3.4", "listen web\n    srvtimeout 5s"))).toContain(
      "removed-keyword",
    );
    expect(codes(diagnosticsFor("2.8", "frontend web\n    bind :80 process"))).toContain(
      "removed-keyword",
    );

    expect(codes(diagnosticsFor("3.4", "global\n    force-cfg-parser-pause 10"))).toContain(
      "experimental-keyword",
    );
    expect(codes(diagnosticsFor("3.4", "frontend web\n    bind rhttp@127.0.0.1:80"))).toContain(
      "experimental-keyword",
    );
    expect(codes(diagnosticsFor("3.4", "frontend web\n    bind :80 ssl ktls on"))).toContain(
      "experimental-keyword",
    );
    expect(
      codes(diagnosticsFor("3.4", "backend web\n    server app rhttp@127.0.0.1:80")),
    ).toContain("experimental-keyword");
    expect(
      codes(diagnosticsFor("3.4", "backend web\n    server app quic4@127.0.0.1:443")),
    ).toContain("experimental-keyword");
    expect(codes(diagnosticsFor("3.4", "backend web\n    server app quic6@[::1]:443"))).toContain(
      "experimental-keyword",
    );
    expect(
      codes(diagnosticsFor("3.4", "backend web\n    server app 127.0.0.1:80 ktls on")),
    ).toContain("experimental-keyword");
    expect(codes(diagnosticsFor("3.4", "backend web\n    default-server ktls on"))).toContain(
      "experimental-keyword",
    );
    expect(codes(diagnosticsFor("3.4", "acme le"))).toContain("experimental-keyword");
    expect(
      codes(
        diagnosticsFor(
          "3.4",
          "global\n    expose-experimental-directives\n\nfrontend web\n    bind :80",
        ),
      ),
    ).toContain("unused-experimental-directives");
    expect(
      codes(diagnosticsFor("3.2", "global\n    expose-experimental-directives")),
    ).not.toContain("unused-experimental-directives");

    const unusedParsed = parseDocument(
      createDocument("global\n    expose-experimental-directives\n"),
      "3.4",
    );
    expect(
      unusedExperimentalFlagDiagnostics(unusedParsed, loadSchemaBundle("3.4").schema),
    ).toHaveLength(1);

    const craftedSchema = {
      ...loadSchemaBundle("3.0").schema,
      keywords: {
        "expose-experimental-directives": {
          name: "expose-experimental-directives",
          sections: ["global"],
          signatures: ["expose-experimental-directives"],
          sources: [],
        },
        plain: {
          name: "plain",
          sections: ["global"],
          sources: [],
        },
        variant: {
          name: "variant",
          sections: ["global"],
          signatures: ["variant"],
          sources: [],
          variants: [{ chapter: "3.1", sections: ["global"] }],
        },
        experimental: {
          name: "experimental",
          sections: ["global"],
          signatures: ["experimental [ EXPERIMENTAL ]"],
          sources: [],
        },
      },
    } as unknown as HaproxySchema;
    const craftedLanguage = {
      version: "3.0",
      docsBaseUrl: "",
      keywords: {
        nosig: {
          name: "nosig",
          sections: ["global"],
          description: "plain keyword",
          docsUrl: "",
        },
        variant: {
          name: "variant",
          sections: ["global"],
          signatures: ["variant"],
          description: "plain keyword",
          docsUrl: "",
          variants: [
            {
              chapter: "3.1",
              sections: ["global"],
              description: "plain variant",
              docsUrl: "",
            },
          ],
        },
        flagged: {
          name: "flagged",
          sections: ["global"],
          signatures: ["flagged"],
          description: "See expose-experimental-directives before use.",
          docsUrl: "",
        },
      },
      groups: {
        bind_options: undefined,
        other: [
          {
            name: "misc",
            description: "experimental helper",
            signature: "misc",
            rulesets: [],
          },
        ],
        request_actions: [
          {
            name: "do-experimental extra",
            description: "",
            signature: "[experimental]",
            rulesets: [],
          },
        ],
      },
    } as unknown as HaproxyLanguageData;
    const index = buildExperimentalIndex(craftedSchema, craftedLanguage);
    expect(buildExperimentalIndex(craftedSchema, craftedLanguage)).toBe(index);
    expect(index.keywords.has("experimental")).toBe(true);
    expect(index.actions.has("do-experimental")).toBe(true);

    const peersLine = parseDocumentLines(["peers cluster"], "3.4")[0];
    expect(
      lineUsesExperimental(peersLine, loadSchemaBundle("3.4").schema, undefined, {
        keywords: new Set(["peers"]),
        actions: new Set(),
        bindOptions: new Set(),
        serverOptions: new Set(),
      }),
    ).toEqual({ tokenIndex: 0, name: "peers" });
    expect(
      lineUsesExperimental(emptyLine, loadSchemaBundle("3.4").schema, undefined, index),
    ).toBeNull();
    const bindOnly = parseDocumentLines(["    bind"], "3.4")[0];
    expect(
      lineUsesExperimental(bindOnly, loadSchemaBundle("3.0").schema, undefined, index),
    ).toBeNull();
  });

  it("requires expose-experimental-directives in global before experimental features", () => {
    const frontendFlag = [
      "frontend web",
      "    expose-experimental-directives",
      "    bind :80",
      "    http-request normalize-uri",
    ].join("\n");
    expect(codes(diagnosticsFor("3.4", frontendFlag))).toContain("experimental-keyword");
    expect(
      codes(
        diagnosticsFor(
          "3.4",
          [
            "global",
            "    expose-experimental-directives",
            "frontend web",
            "    bind :80",
            "    http-request normalize-uri",
          ].join("\n"),
        ),
      ),
    ).not.toContain("experimental-keyword");
  });

  it("does not treat inactive experimental use as making the flag used", () => {
    const parsed = parseDocument(
      createDocument(
        "global\n    expose-experimental-directives\nfrontend web\n    .if FALSE\n    http-request normalize-uri\n    .endif\n    bind :80",
      ),
      "3.4",
    );
    expect(
      unusedExperimentalFlagDiagnostics(
        parsed,
        loadSchemaBundle("3.4").schema,
        loadSchemaBundle("3.4").languageData,
      ),
    ).toHaveLength(1);

    const inactiveFlag = diagnosticsFor(
      "3.4",
      "global\n    .if FALSE\n    expose-experimental-directives\n    .endif\nfrontend web\n    bind :80\n    http-request normalize-uri",
    ).filter((diag) => formatDiagnosticCode(diag.code) === "experimental-keyword");
    expect(inactiveFlag.length).toBeGreaterThan(0);
  });

  it("ignores inactive mailers references and inactive lua-load", () => {
    const inactiveMailers = parseDocument(
      createDocument(
        "frontend web\n    bind :80\n    .if FALSE\n    email-alert mailers m1\n    .endif",
      ),
      "3.4",
    );
    expect(mailersDiagnostics(inactiveMailers, loadSchemaBundle("3.4").schema)).toEqual([]);

    const inactiveLua = parseDocument(
      createDocument(
        "global\n    .if FALSE\n    lua-load mailers.lua\n    .endif\nfrontend web\n    bind :80\n    email-alert mailers m1",
      ),
      "3.4",
    );
    expect(mailersDiagnostics(inactiveLua, loadSchemaBundle("3.4").schema).length).toBeGreaterThan(
      0,
    );
  });

  it("honors expose-deprecated-directives after an inactive section header", () => {
    const schema32 = loadSchemaBundle("3.2").schema;
    const document = createDocument(
      [
        "global",
        ".if FALSE",
        "frontend hidden",
        ".endif",
        "    expose-deprecated-directives",
        "program p1",
        "    command true",
      ].join("\n"),
    );
    const diags = computeDiagnostics(document, schema32, {
      unusedSymbols: false,
      missingReferences: false,
      maxSymbolLines: 4000,
    }).filter((diag) => formatDiagnosticCode(diag.code) === "deprecated-program-section");
    expect(diags).toEqual([]);
  });
});
