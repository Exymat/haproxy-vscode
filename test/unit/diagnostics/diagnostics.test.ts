import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  DEFAULT_VERSION,
  defaultSchema,
  diagnosticOptions,
  runDiagnosticCase,
  schemas,
  type DiagnosticExpectations,
} from "../../helpers/diagnostics";
import { formatDiagnosticCode } from "../../helpers/diagnosticFormat";
import { createDocument, updateDocument } from "../../helpers/document";
import { computeDiagnostics } from "../../../src/diagnostics";
import { loadHapeeBundle } from "../../helpers/schema";

const fixturesDir = join(__dirname, "..", "..", "fixtures");

const validSnippet = readFileSync(join(fixturesDir, "basic-check-snippet.cfg"), "utf-8");
const hapeeAclSnippet = readFileSync(join(fixturesDir, "hapee-acl-snippet.cfg"), "utf-8");
const invalidFixture = readFileSync(join(fixturesDir, "diagnostics-invalid.cfg"), "utf-8");
const globalModulesFixture = readFileSync(join(fixturesDir, "global-modules.cfg"), "utf-8");

const cases: Array<{
  name: string;
  content: string;
  expectations: DiagnosticExpectations;
  schema?: (typeof schemas)[keyof typeof schemas];
  version?: typeof DEFAULT_VERSION | "3.4";
}> = [
  { name: "valid snippet", content: validSnippet, expectations: { total: 0 } },
  {
    name: "hapee acl snippet",
    content: hapeeAclSnippet,
    expectations: { total: 2, counts: { "missing-reference": 2 } },
  },
  {
    name: "bind in global",
    content: "frontend x\n\texternal-check\n",
    expectations: { total: 2, counts: { "missing-timeout": 1, "wrong-section": 1 } },
  },
  {
    name: "unknown option",
    content: "defaults\n\toption notreal\n",
    expectations: { total: 1, counts: { "unknown-option": 1 } },
  },
  {
    name: "unknown mode",
    content: "listen x\n\tmode ftp\n",
    expectations: { total: 1, counts: { "unknown-value": 1 } },
  },
  {
    name: "mode haterm valid on 3.4",
    content: "frontend x\n\tmode haterm\n",
    expectations: { total: 0, counts: {} },
    schema: schemas["3.4"],
  },
  {
    name: "mode haterm unknown on 3.2",
    content: "frontend x\n\tmode haterm\n",
    expectations: { total: 1, counts: { "unknown-value": 1 } },
    schema: schemas["3.2"],
  },
  {
    name: "mode extra argument",
    content: "listen x\n\tmode http this-is-not-valid\n",
    expectations: { total: 1, counts: { "extra-argument": 1 } },
  },
  {
    name: "balance unknown algorithm",
    content: "backend x\n\tbalance not-an-alg\n",
    expectations: { total: 1, counts: { "unknown-value": 1 } },
  },
  {
    name: "unknown acl criterion",
    content: "frontend x\n\tbind :80\n\tacl bad notreal\n",
    expectations: { total: 2, counts: { "missing-timeout": 1, "unknown-criterion": 1 } },
  },
  {
    name: "unknown tcp-check step",
    content: "backend x\n\ttcp-check notreal\n",
    expectations: { total: 2, counts: { "unused-tcp-check": 1, "unknown-keyword": 1 } },
  },
  {
    name: "unknown http-request action",
    content: "frontend x\n\tbind :80\n\thttp-request notreal if { always_true }\n",
    expectations: { total: 2, counts: { "missing-timeout": 1, "unknown-action": 1 } },
  },
  {
    name: "hapee module keywords are unknown",
    content: globalModulesFixture,
    expectations: { total: 2, counts: { "unknown-keyword": 2 } },
  },
  {
    name: "no log on invertible keyword",
    content: "frontend x\n\tbind :80\n\tno log\n",
    expectations: { total: 1, counts: { "missing-timeout": 1 } },
  },
  {
    name: "no option on invertible option",
    content: "defaults\n\tno option redispatch\n",
    expectations: { total: 0 },
  },
  {
    name: "set-var with inline variable name",
    content: "backend x\n\thttp-request set-var(txn.rwtpath) path\n",
    expectations: { total: 0 },
  },
  {
    name: "set-var-fmt with inline variable name",
    content: "backend x\n\thttp-request set-var-fmt(txn.host) %H\n",
    expectations: { total: 0 },
  },
  {
    name: "unset-var with inline variable name",
    content:
      "backend x\n\thttp-request set-var(txn.rwtpath) path\n\thttp-request unset-var(txn.rwtpath)\n",
    expectations: { total: 0 },
  },
  {
    name: "server single-label hostname",
    content: "backend web\n\tserver s1 host:80\n",
    expectations: { total: 1, counts: { "missing-timeout": 1 } },
  },
  {
    name: "bind single-label hostname",
    content: "frontend web\n\tbind myhost:80\n",
    expectations: { total: 1, counts: { "missing-timeout": 1 } },
  },
  {
    name: "server invalid address blah",
    content: "backend ssh\n\tserver check bad!host 127.0.0.1:22 check inter 1s\n",
    expectations: {
      total: 3,
      counts: { "missing-timeout": 1, "invalid-address": 1, "reserved-name": 1 },
    },
  },
  {
    name: "server malformed ipv4",
    content: "backend ssh\n\tserver blah 127.0.0.1.2.8.7:22 check inter 1s\n",
    expectations: { total: 2, counts: { "missing-timeout": 1, "invalid-address": 1 } },
  },
  {
    name: "server reserved name check",
    content: "backend ssh\n\tserver check 127.0.0.1:22\n",
    expectations: { total: 2, counts: { "missing-timeout": 1, "reserved-name": 1 } },
  },
  {
    name: "server colon address with source",
    content: "backend b5\n\tserver s1 : source 127.0.0.1:15001\n",
    expectations: { total: 1, counts: { "missing-timeout": 1 } },
  },
  {
    name: "invalid fixture bundle",
    content: invalidFixture,
    expectations: {
      total: 7,
      counts: {
        "missing-timeout": 1,
        "unknown-option": 1,
        "unknown-value": 1,
        "unknown-keyword": 1,
        "unknown-criterion": 1,
        "unknown-action": 1,
        "wrong-section": 1,
      },
    },
  },
  {
    name: "deprecated keyword master-worker",
    content: "global\n\tmaster-worker\n",
    expectations: { total: 1, counts: { "deprecated-keyword": 1 }, severity: 1 },
    schema: schemas["3.4"],
    version: "3.4",
  },
  {
    name: "deprecated option transparent",
    content: "frontend x\n\toption transparent\n",
    expectations: {
      total: 2,
      counts: { "missing-timeout": 1, "deprecated-keyword": 1 },
      severity: 1,
    },
    schema: schemas["3.4"],
    version: "3.4",
  },
  {
    name: "deprecated http-request set-mark",
    content: "frontend x\n\thttp-request set-mark 1\n",
    expectations: {
      total: 2,
      counts: { "missing-timeout": 1, "deprecated-action": 1 },
      severity: 1,
    },
    schema: schemas["3.4"],
    version: "3.4",
  },
  {
    name: "deprecated acl sample fetch alias hdr_cnt",
    content: "frontend x\n\tacl bad hdr_cnt(host) eq 1\n",
    expectations: {
      total: 2,
      counts: { "missing-timeout": 1, "deprecated-sample": 1 },
      severity: 1,
    },
    schema: schemas["3.4"],
    version: "3.4",
  },
  {
    name: "deprecated sample fetch inside inline expression",
    content: "frontend x\n\thttp-request set-header X-Test %[hdr_cnt(host)]\n",
    expectations: {
      total: 2,
      counts: { "missing-timeout": 1, "deprecated-sample": 1 },
      severity: 1,
    },
    schema: schemas["3.4"],
    version: "3.4",
  },
  {
    name: "expose-deprecated-directives suppresses deprecated warnings",
    content: "global\n\texpose-deprecated-directives\n\tmaster-worker\n",
    expectations: { total: 0 },
    schema: schemas["3.4"],
    version: "3.4",
  },
  {
    name: "named defaults required for acl in anonymous defaults",
    content: "defaults\n\tacl is_admin path_beg /admin\n",
    expectations: { total: 1, counts: { "named-defaults-required": 1 }, severity: 1 },
    schema: schemas["3.4"],
    version: "3.4",
  },
  {
    name: "named defaults required for http-request in anonymous defaults",
    content: "defaults\n\thttp-request deny if TRUE\n",
    expectations: { total: 1, counts: { "named-defaults-required": 1 }, severity: 1 },
    schema: schemas["3.4"],
    version: "3.4",
  },
  {
    name: "named defaults keyword allowed in named defaults section",
    content: "defaults my-defaults\n\thttp-request deny if TRUE\n",
    expectations: { total: 0 },
    schema: schemas["3.4"],
    version: "3.4",
  },
  {
    name: "maxconn allowed in anonymous defaults",
    content: "defaults\n\tmaxconn 1000\n",
    expectations: { total: 0 },
    schema: schemas["3.4"],
    version: "3.4",
  },
];

describe("diagnostics", () => {
  it.each(cases)("$name", ({ name, content, expectations, schema, version }) => {
    runDiagnosticCase(name, content, expectations, schema, version ?? DEFAULT_VERSION);
  });

  it("accepts HAPEE module keywords in global from the 3.2r1 schema", () => {
    const { schema, languageData } = loadHapeeBundle("3.2");
    expect(schema.keywords["module-load"]).toBeDefined();
    expect(schema.keywords["module-path"]).toBeDefined();
    const doc = createDocument(
      "global\n    module-path /usr/lib/hapee/modules\n    module-load example-module.so\n    oidc-sso-dir /etc/hapee/oidc\n",
    );
    const diagnostics = computeDiagnostics(doc, schema, {
      ...diagnosticOptions("3.2"),
      languageData,
    });
    expect(diagnostics.filter((diag) => diag.code === "unknown-keyword")).toHaveLength(0);
  });

  it("accepts OIDC module sections and request/response actions", () => {
    const { schema, languageData } = loadHapeeBundle("3.2");
    const doc = createDocument(
      "oidc-sso login\n" +
        "    issuer https://issuer.example\n" +
        "    client-id example\n" +
        "    redirect-uri https://proxy.example/callback\n" +
        "frontend web\n" +
        "    http-request oidc-sso login\n" +
        "    http-response oidc-sso login\n",
    );
    const diagnostics = computeDiagnostics(doc, schema, {
      ...diagnosticOptions("3.2"),
      languageData,
    });
    expect(
      diagnostics.filter((diag) =>
        typeof diag.code === "string"
          ? ["unknown-section", "unknown-keyword", "unknown-action", "wrong-section"].includes(
              diag.code,
            )
          : false,
      ),
    ).toHaveLength(0);
  });

  it("accepts the release-gated HAPEE security, SAML, and RHI module syntax", () => {
    const { schema, languageData } = loadHapeeBundle("3.2");
    const doc = createDocument(
      "global\n" +
        "    saml-sso-load /etc/hapee/saml /etc/hapee/saml.ini\n" +
        "    botmgmt-data-file /opt/hapee/data-hapee\n" +
        "    waf-body-limit 1m\n" +
        "captcha challenge\n" +
        "    mode recaptcha\n" +
        "    site-key public\n" +
        "    secret-key private\n" +
        "    on-error allow\n" +
        "botmgmt-profile bots\n" +
        "    score-version 1\n" +
        "    track-defaults size 100k expire 1h period 1m\n" +
        "waf-profile strict\n" +
        "    rules-file /etc/hapee/waf.rules\n" +
        "    body-limit 1m\n" +
        "waf-global\n" +
        "    rules-path /etc/hapee/waf\n" +
        "    analyzer-cache 10000\n" +
        "rhi-bgp dc1\n" +
        "    local-as 65001\n" +
        "    local-id 192.0.2.1\n" +
        "    neighbor router 192.0.2.2:179 as 65001\n" +
        "    rhi-announce addrs 198.51.100.10/32\n" +
        "frontend web\n" +
        "    filter botmgmt profile bots\n" +
        "    filter waf profile strict\n" +
        "    http-request botmgmt-evaluate profile bots\n" +
        "    http-request waf-evaluate profile strict\n" +
        "    http-request saml-sso app\n" +
        "    http-response saml-sso app\n" +
        "    http-after-response saml-sso app\n",
    );
    const diagnostics = computeDiagnostics(doc, schema, {
      ...diagnosticOptions("3.2"),
      languageData,
    });
    expect(
      diagnostics.filter((diag) =>
        typeof diag.code === "string"
          ? ["unknown-section", "unknown-keyword", "unknown-action", "wrong-section"].includes(
              diag.code,
            )
          : false,
      ),
    ).toHaveLength(0);
  });

  it("still flags HAPEE module keywords outside global", () => {
    const { schema } = loadHapeeBundle("3.2");
    const doc = createDocument("frontend x\n    module-load example-module.so\n");
    const diagnostics = computeDiagnostics(doc, schema, diagnosticOptions("3.2"));
    expect(
      diagnostics.some((diag) => diag.code === "wrong-section" || diag.code === "unknown-keyword"),
    ).toBe(true);
  });

  it("suppresses unknown actions with inline ignore comments", () => {
    const doc = createDocument(
      "frontend web\n    bind :80\n    http-request module-action if TRUE # haproxy: ignore=unknown-action",
    );
    const diagnostics = computeDiagnostics(doc, defaultSchema, diagnosticOptions(DEFAULT_VERSION));
    expect(diagnostics.filter((diag) => diag.code === "unknown-action")).toHaveLength(0);
  });

  it("suppresses unknown keywords with inline ignore comments", () => {
    const doc = createDocument(
      "frontend web\n    bind :80\n    module-keyword # haproxy: ignore=unknown-keyword",
    );
    const diagnostics = computeDiagnostics(doc, defaultSchema, diagnosticOptions(DEFAULT_VERSION));
    expect(diagnostics.filter((diag) => diag.code === "unknown-keyword")).toHaveLength(0);
  });

  it("keeps unrelated diagnostics on lines with inline ignore comments", () => {
    const doc = createDocument("defaults\n    mode ftp extra # haproxy: ignore=unknown-value");
    const diagnostics = computeDiagnostics(doc, defaultSchema, diagnosticOptions(DEFAULT_VERSION));
    expect(diagnostics.filter((diag) => diag.code === "unknown-value")).toHaveLength(0);
    expect(diagnostics.filter((diag) => diag.code === "extra-argument")).toHaveLength(1);
  });

  it("updates suppressed diagnostics when inline ignore comments change", () => {
    const doc = createDocument(
      "frontend web\n    bind :80\n    http-request module-action if TRUE # haproxy: ignore=unknown-action",
    );
    const suppressed = computeDiagnostics(doc, defaultSchema, diagnosticOptions(DEFAULT_VERSION));
    expect(suppressed.filter((diag) => diag.code === "unknown-action")).toHaveLength(0);

    updateDocument(doc, "frontend web\n    bind :80\n    http-request module-action if TRUE");
    const unsuppressed = computeDiagnostics(doc, defaultSchema, diagnosticOptions(DEFAULT_VERSION));
    expect(unsuppressed.filter((diag) => diag.code === "unknown-action")).toHaveLength(1);
  });

  it("preserves diagnostics results across incremental edits", () => {
    const base = "frontend web\n\tbind :80\n\toption notreal\n";
    const edited = "frontend web\n\tbind :81\n\toption notreal\n";
    const doc = createDocument(base);

    computeDiagnostics(doc, defaultSchema, diagnosticOptions(DEFAULT_VERSION));
    updateDocument(doc, edited);

    const incremental = computeDiagnostics(doc, defaultSchema, diagnosticOptions(DEFAULT_VERSION));
    const fresh = computeDiagnostics(
      createDocument(edited),
      defaultSchema,
      diagnosticOptions(DEFAULT_VERSION),
    );

    expect(incremental).toEqual(fresh);
  });

  it("reports missing references without unused-symbol diagnostics", () => {
    const doc = createDocument("frontend web\n    use_backend missing\n    bind :80");
    const diags = computeDiagnostics(doc, defaultSchema, {
      ...diagnosticOptions(DEFAULT_VERSION),
      unusedSymbols: false,
      missingReferences: true,
    });
    expect(diags.some((diag) => diag.code === "missing-reference")).toBe(true);
    expect(diags.some((diag) => formatDiagnosticCode(diag.code).startsWith("unused-"))).toBe(false);
  });

  it("skips missing-reference diagnostics when disabled", () => {
    const doc = createDocument("frontend web\n    use_backend missing\n    bind :80");
    const diags = computeDiagnostics(doc, defaultSchema, {
      ...diagnosticOptions(DEFAULT_VERSION),
      unusedSymbols: true,
      missingReferences: false,
    });
    expect(diags.some((diag) => diag.code === "missing-reference")).toBe(false);
  });

  it("reuses document-level symbol diagnostics when the symbol index is unchanged", () => {
    const doc = createDocument("frontend web\n    use_backend missing\n    bind :80");
    computeDiagnostics(doc, defaultSchema, {
      ...diagnosticOptions(DEFAULT_VERSION),
      unusedSymbols: true,
      missingReferences: true,
    });
    const second = computeDiagnostics(doc, defaultSchema, {
      ...diagnosticOptions(DEFAULT_VERSION),
      unusedSymbols: true,
      missingReferences: true,
    });
    expect(second.some((diag) => diag.code === "missing-reference")).toBe(true);
  });

  it("reuses uri-level diagnostics cache for unchanged documents", () => {
    const doc = createDocument("defaults\n    mode http");
    const options = {
      ...diagnosticOptions(DEFAULT_VERSION),
      unusedSymbols: false,
      missingReferences: false,
    };
    const first = computeDiagnostics(doc, defaultSchema, options);
    const second = computeDiagnostics(doc, defaultSchema, options);
    expect(second).toBe(first);
  });

  it("recomputes document-level symbol diagnostics when options change", () => {
    const doc = createDocument(
      "frontend web\n    bind :80\n    acl blocked path_beg /admin\nbackend old_api\n    server s1 127.0.0.1:80\n",
    );
    const withUnused = computeDiagnostics(doc, defaultSchema, {
      ...diagnosticOptions(DEFAULT_VERSION),
      unusedSymbols: true,
      missingReferences: false,
    });
    expect(withUnused.some((diag) => formatDiagnosticCode(diag.code).startsWith("unused-"))).toBe(
      true,
    );

    const withoutUnused = computeDiagnostics(doc, defaultSchema, {
      ...diagnosticOptions(DEFAULT_VERSION),
      unusedSymbols: false,
      missingReferences: false,
    });
    expect(
      withoutUnused.some((diag) => formatDiagnosticCode(diag.code).startsWith("unused-")),
    ).toBe(false);
  });

  it("reuses per-line diagnostics when unused-symbol hints are toggled on a reopened document", () => {
    const content =
      "frontend web\n    bind :80\n    acl blocked path_beg /admin\nbackend old_api\n    server s1 127.0.0.1:80\n";
    const uri = "file:///unused-symbol-toggle.cfg";
    const baseOptions = {
      ...diagnosticOptions(DEFAULT_VERSION),
      missingReferences: false,
    };
    computeDiagnostics(createDocument(content, uri), defaultSchema, {
      ...baseOptions,
      unusedSymbols: false,
    });
    const withUnused = computeDiagnostics(createDocument(content, uri), defaultSchema, {
      ...baseOptions,
      unusedSymbols: true,
    });
    expect(withUnused.some((diag) => formatDiagnosticCode(diag.code).startsWith("unused-"))).toBe(
      true,
    );
  });
});
