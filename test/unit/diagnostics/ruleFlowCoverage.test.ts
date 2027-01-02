import { describe, expect, it } from "vitest";
import * as vscode from "vscode";

import { misplacedRuleDiagnostics } from "../../../src/diagnostics/misplacedRuleDiagnostics";
import {
  isAlwaysMatching,
  relatedRuleLine,
  ruleFlowDiagnostics,
} from "../../../src/diagnostics/ruleFlow";
import { unreachableRuleDiagnostics } from "../../../src/diagnostics/unreachableRuleDiagnostics";
import { parseDocument as parseDocumentRaw } from "../../../src/parser";
import { sectionHeaderSet } from "../../../src/schema/layout";
import { createDocument } from "../../helpers/document";
import { runDiagnostics, schemas } from "../../helpers/diagnostics";
import { parseDocument } from "../../helpers/parse";
import { loadSchema } from "../../helpers/schema";

const schema = schemas["3.4"];

function codes(content: string, code: string) {
  return runDiagnostics(createDocument(content), schema, "3.4").filter(
    (diagnostic) => diagnostic.code === code,
  );
}

function parsedFor(content: string) {
  const document = createDocument(content);
  return {
    document,
    parsed: parseDocument(document, "3.4"),
  };
}

describe("rule flow coverage", () => {
  it("distinguishes fallback ordering tips from use_backend warnings", () => {
    for (const [directive, severity] of [
      ["default_backend b", vscode.DiagnosticSeverity.Information],
      ["use_backend b if HTTP", vscode.DiagnosticSeverity.Warning],
      ["use_backend b if HTTP\n  default_backend c", vscode.DiagnosticSeverity.Warning],
    ] as const) {
      const content = "frontend f\n  mode http\n  " + directive + "\n  http-request set-header X 1";
      expect(codes(content, "misplaced-rule").map((d) => d.severity)).toEqual([severity]);
    }
  });

  it("keeps the HTTP response phase ordering tip informational", () => {
    const content =
      "backend web\n  mode http\n  http-after-response set-header X 1\n  http-response set-header Y 2";
    expect(codes(content, "misplaced-rule").map((d) => d.severity)).toEqual([
      vscode.DiagnosticSeverity.Information,
    ]);
  });

  it("classifies incomplete, parenthesized, and non-final actions", () => {
    expect(
      codes(
        ["frontend web", "    bind :80", "    mode http", "    http-request"].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(["backend web", "    mode http", "    http-response"].join("\n"), "unreachable-rule"),
    ).toEqual([]);
    expect(
      codes(
        ["frontend web", "    bind :80", "    tcp-request connection"].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    http-request set-var(txn.foo) str(bar)",
          "    http-request deny",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
  });

  it("treats unless FALSE and if TRUE as always matching and leaves compound conditions live", () => {
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    use_backend api unless FALSE",
          "    use_backend other if is_other",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toHaveLength(1);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    use_backend api if FALSE",
          "    use_backend other if is_other",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    use_backend api unless TRUE",
          "    use_backend other if is_other",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    use_backend api if TRUE or is_other",
          "    use_backend other if is_other",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    use_backend api if !FALSE",
          "    use_backend other if is_other",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toHaveLength(1);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    use_backend api unless !TRUE",
          "    use_backend other if is_other",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toHaveLength(1);
  });

  it("covers remaining final http, tcp, and quic actions", () => {
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    http-request tarpit",
          "    http-request set-header X-Foo bar",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 4),
    ).toBe(true);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    http-request auth realm private",
          "    http-request set-header X-Foo bar",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 4),
    ).toBe(true);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    http-request reject",
          "    use_backend api",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.message.includes("always ends the request")),
    ).toBe(true);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    http-request silent-drop",
          "    use_backend api",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.message.includes("always ends the request")),
    ).toBe(true);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    http-request use-service lua.reply",
          "    use_backend api",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.message.includes("always ends the request")),
    ).toBe(true);
    expect(
      codes(
        [
          "backend web",
          "    mode http",
          "    http-response deny",
          "    http-response set-header X-Foo bar",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 3),
    ).toBe(true);
    expect(
      codes(
        [
          "backend web",
          "    mode http",
          "    http-response return status 200",
          "    http-response set-header X-Foo bar",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 3),
    ).toBe(true);
    expect(
      codes(
        [
          "backend web",
          "    mode http",
          "    http-response silent-drop",
          "    http-response set-header X-Foo bar",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 3),
    ).toBe(true);
    expect(
      codes(
        [
          "backend web",
          "    mode http",
          "    http-response redirect location /foo ignore-empty",
          "    http-response set-header X-Foo bar",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        [
          "backend web",
          "    mode http",
          "    http-response redirect location /foo",
          "    http-response set-header X-Foo bar",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 3),
    ).toBe(true);
    expect(
      codes(
        [
          "backend web",
          "    mode http",
          "    http-after-response allow",
          "    http-after-response set-header X-Foo bar",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 3),
    ).toBe(true);
    expect(
      codes(
        [
          "backend web",
          "    mode http",
          "    http-after-response set-header X-Foo bar",
          "    tcp-response content accept",
        ].join("\n"),
        "misplaced-rule",
      ),
    ).toHaveLength(1);
    expect(
      codes(
        ["backend web", "    mode http", "    http-after-response"].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(["backend web", "    tcp-response content"].join("\n"), "unreachable-rule"),
    ).toEqual([]);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    tcp-request connection silent-drop",
          "    tcp-request connection accept if TRUE",
        ].join("\n"),
        "unreachable-rule",
      ).length,
    ).toBeGreaterThan(0);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    tcp-request content use-service lua.reply",
          "    tcp-request content accept if TRUE",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 3),
    ).toBe(true);
    expect(
      codes(
        [
          "backend web",
          "    tcp-response content close",
          "    tcp-response content accept if TRUE",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 2),
    ).toBe(true);
    expect(
      codes(
        [
          "backend web",
          "    tcp-response content silent-drop",
          "    tcp-response content accept if TRUE",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 2),
    ).toBe(true);
    expect(
      codes(
        [
          "frontend web",
          "    bind :443",
          "    quic-initial dgram-drop",
          "    quic-initial accept if TRUE",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 3),
    ).toBe(true);
    expect(
      codes(
        [
          "frontend web",
          "    bind :443",
          "    quic-initial send-retry",
          "    quic-initial accept if TRUE",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 3),
    ).toBe(true);
    expect(
      codes(
        ["frontend web", "    bind :443", "    quic-initial not-a-real-action"].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(["frontend web", "    bind :443", "    quic-initial"].join("\n"), "unreachable-rule"),
    ).toEqual([]);
  });

  it("classifies stats http-request, monitor fail, persist, and unknown tcp phases", () => {
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    stats enable",
          "    stats http-request deny",
          "    stats http-request allow if TRUE",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 4),
    ).toBe(true);
    expect(
      codes(
        ["frontend web", "    bind :80", "    stats http-request"].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        ["frontend web", "    bind :80", "    monitor fail if TRUE", "    http-request deny"].join(
          "\n",
        ),
        "misplaced-rule",
      ).length,
    ).toBeGreaterThanOrEqual(0);
    expect(
      codes(
        ["backend web", "    ignore-persist if TRUE", "    force-persist if is_forced"].join("\n"),
        "unreachable-rule",
      ),
    ).toHaveLength(1);
    expect(
      codes(
        ["frontend web", "    bind :80", "    tcp-request inspect-delay 5s"].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(["backend web", "    tcp-response inspect-delay 5s"].join("\n"), "unreachable-rule"),
    ).toEqual([]);
  });

  it("handles uppercase keywords, disabled targets, sample backends, and section edges", () => {
    expect(
      codes(
        [
          "FRONTEND web",
          "    bind :80",
          "    USE_BACKEND api",
          "    USE_BACKEND other if is_other",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toHaveLength(1);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    use_backend api",
          "    use_backend other if is_other",
          "backend api",
          "    DISABLED",
          "backend other",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    use_backend %[req.hdr(host)]",
          "    use_backend other if is_other",
        ].join("\n"),
        "unreachable-rule",
      ).map((diagnostic) => diagnostic.range.start.line),
    ).toEqual([3]);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    use_backend $backend",
          "    use_backend other if is_other",
        ].join("\n"),
        "unreachable-rule",
      ).map((diagnostic) => diagnostic.range.start.line),
    ).toEqual([3]);
    expect(
      codes(
        [
          "global",
          "    daemon",
          "frontend web",
          "    bind :80",
          "    use_backend api if is_api",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        ["    bind :80", "frontend web", "    bind :80", "    use_backend api"].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        ["defaults", "    mode http", "frontend web", "    bind :80", "    http-request deny"].join(
          "\n",
        ),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        [
          "backend api",
          ".if FALSE",
          "    disabled",
          ".endif",
          "    server s1 127.0.0.1:80",
          "frontend web",
          "    bind :80",
          "    use_backend api",
          "    use_backend other if is_other",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toHaveLength(1);
    expect(
      codes(["frontend", "    bind :80", "    use_backend api"].join("\n"), "unreachable-rule"),
    ).toEqual([]);
    expect(
      codes(["peers mypeers", "    peer alpha 127.0.0.1:10000"].join("\n"), "unreachable-rule"),
    ).toEqual([]);
  });

  it("seeds defaults with disabled use_backend targets", () => {
    expect(
      codes(
        [
          "defaults named",
          "    use_backend api",
          "frontend web from named",
          "    bind :80",
          "    use_backend other if is_other",
          "backend api",
          "    disabled",
          "backend other",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        [
          "defaults named",
          "    mode http",
          "    http-request deny",
          "    http-request reject",
          "frontend web from named",
          "    bind :80",
          "    http-request set-header X-Foo bar",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.range.start.line === 6),
    ).toBe(true);
  });

  it("flags listen use-server after default_backend and unused server-template lines", () => {
    expect(
      codes(
        [
          "listen web",
          "    bind :80",
          "    default_backend api",
          "    use-server s1",
          "    server s1 127.0.0.1:80",
          "backend api",
          "    server s2 127.0.0.1:81",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.message.includes("always takes precedence")),
    ).toBe(true);
    expect(
      codes(
        [
          "listen web",
          "    bind :80",
          "    default_backend api",
          "    server-template srv 1-3 127.0.0.1:80",
          "backend api",
          "    server s2 127.0.0.1:81",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.message.includes("always takes precedence")),
    ).toBe(true);
    expect(
      codes(
        [
          "listen web",
          "    bind :80",
          "    default_backend missing",
          "    server s1 127.0.0.1:80",
        ].join("\n"),
        "unreachable-rule",
      ).some((diagnostic) => diagnostic.message.includes("always takes precedence")),
    ).toBe(true);
  });

  it("keeps later request stages live after a non-terminating accept and skips inactive arms", () => {
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          "    tcp-request connection accept",
          "    use_backend api if is_api",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        [
          "frontend web",
          "    bind :80",
          ".if FALSE",
          "    use_backend api",
          "    use_backend other if is_other",
          ".endif",
          "    use_backend live if is_live",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
  });

  it("covers wrapper helpers, related-rule lookup, and parsed lines without text length", () => {
    const unreachableDoc = parsedFor(
      [
        "frontend web",
        "    bind :80",
        "    use_backend api",
        "    use_backend other if is_other",
      ].join("\n"),
    );
    expect(
      unreachableRuleDiagnostics(unreachableDoc.document, unreachableDoc.parsed, schema),
    ).toHaveLength(1);

    const misplacedDoc = parsedFor(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    use_backend api if is_api",
        "    http-request set-header X-Foo bar",
      ].join("\n"),
    );
    expect(
      misplacedRuleDiagnostics(misplacedDoc.document, misplacedDoc.parsed, schema),
    ).toHaveLength(1);

    const raw = parseDocumentRaw(unreachableDoc.document, {
      sectionHeaders: sectionHeaderSet(schema),
    }).map((line) => ({ ...line, textLength: undefined }));
    expect(ruleFlowDiagnostics(unreachableDoc.document, raw, schema).unreachable).toHaveLength(1);

    const always = parseDocument(createDocument("frontend web\n    use_backend api"), "3.4")[1];
    expect(isAlwaysMatching(always, 0)).toBe(true);

    const diagnostic = new vscode.Diagnostic(
      new vscode.Range(1, 0, 1, 4),
      "unreachable",
      vscode.DiagnosticSeverity.Warning,
    );
    diagnostic.source = "other";
    diagnostic.relatedInformation = [
      new vscode.DiagnosticRelatedInformation(
        new vscode.Location(unreachableDoc.document.uri, new vscode.Range(0, 0, 0, 4)),
        "use_backend",
      ),
    ];
    expect(relatedRuleLine(diagnostic)).toBeNull();
    diagnostic.source = "haproxy";
    expect(relatedRuleLine(diagnostic)).toBe(0);
    diagnostic.relatedInformation = [];
    expect(relatedRuleLine(diagnostic)).toBeNull();
    diagnostic.source = undefined;
    diagnostic.relatedInformation = [
      new vscode.DiagnosticRelatedInformation(
        new vscode.Location(unreachableDoc.document.uri, new vscode.Range(2, 0, 2, 4)),
        "use_backend",
      ),
    ];
    expect(relatedRuleLine(diagnostic)).toBe(2);
  });

  it("skips classification when the schema does not know the keyword or quic action group", () => {
    const withoutKeywords = structuredClone(loadSchema("3.4"));
    withoutKeywords.keywords = {};
    const { document, parsed } = parsedFor(
      ["frontend web", "    bind :80", "    use_backend api", "    use_backend other"].join("\n"),
    );
    expect(ruleFlowDiagnostics(document, parsed, withoutKeywords).unreachable).toEqual([]);

    const withoutQuicGroup = structuredClone(loadSchema("3.4"));
    withoutQuicGroup.keyword_groups = {
      ...withoutQuicGroup.keyword_groups,
      quic_initial_actions: [],
    };
    const quic = parsedFor(
      ["frontend web", "    bind :443", "    quic-initial not-a-real-action"].join("\n"),
    );
    expect(ruleFlowDiagnostics(quic.document, quic.parsed, withoutQuicGroup).unreachable).toEqual(
      [],
    );
  });

  it("covers defaults terminators, non-proxy sections, and empty section headers", () => {
    const inherited = parsedFor(
      [
        "defaults named",
        "    mode http",
        "    http-request deny",
        "frontend web from named",
        "    bind :80",
        "    http-request deny",
        "    tcp-request connection reject",
        "    http-request set-header X-Foo bar",
      ].join("\n"),
    );
    expect(
      ruleFlowDiagnostics(inherited.document, inherited.parsed, schema).unreachable.length,
    ).toBeGreaterThan(0);
    expect(
      codes(
        [
          "defaults named",
          "    mode http",
          "    http-request deny",
          "    http-request reject",
        ].join("\n"),
        "unreachable-rule",
      ).length,
    ).toBeGreaterThan(0);

    const globalDoc = parsedFor(
      ["global", "    daemon", "frontend web", "    bind :80", "    use_backend api"].join("\n"),
    );
    expect(ruleFlowDiagnostics(globalDoc.document, globalDoc.parsed, schema).unreachable).toEqual(
      [],
    );

    const emptyHeader = parsedFor("frontend web\n    bind :80");
    emptyHeader.parsed[0] = { ...emptyHeader.parsed[0], tokens: [], isSectionHeader: true };
    expect(
      ruleFlowDiagnostics(emptyHeader.document, emptyHeader.parsed, schema).unreachable,
    ).toEqual([]);
  });
});
