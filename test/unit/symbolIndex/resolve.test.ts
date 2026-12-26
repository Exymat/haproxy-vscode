import { resolveSymbolAtPosition } from "../../../src/symbolIndex";

import { doc, pos, schema } from "./helpers";

describe("symbolIndex resolve", () => {
  it("resolveSymbolAtPosition returns null without tokens", () => {
    const document = doc("global\n    # comment");
    expect(resolveSymbolAtPosition(document, pos(1, 2), schema)).toBeNull();
  });

  it("resolveSymbolAtPosition returns null off token", () => {
    const document = doc("global\n    daemon");
    expect(resolveSymbolAtPosition(document, pos(1, 0), schema)).toBeNull();
  });

  it("resolveSymbolAtPosition resolves statement rule definitions", () => {
    const document = doc("backend api\n    server s1 127.0.0.1:80");
    const serverCol = "    server s1".indexOf("s1");
    expect(resolveSymbolAtPosition(document, pos(1, serverCol), schema)).toEqual({
      kind: "server",
      name: "s1",
      scopeKey: "backend:api",
    });
  });

  it("resolveSymbolAtPosition resolves environment variables in definitions and references", () => {
    const document = doc(
      [
        "global",
        "    setenv FOO bar",
        '    log "${FOO-default}:514" local0',
        '    user "$FOO"',
        "    http-request deny if { env(FOO) -m found }",
      ].join("\n"),
    );

    for (const [line, needle] of [
      [1, "FOO bar"],
      [2, "FOO-default"],
      [3, "FOO"],
      [4, "FOO)"],
    ] as const) {
      const col = document.lineAt(line).text.indexOf(needle);
      expect(resolveSymbolAtPosition(document, pos(line, col), schema)).toEqual({
        kind: "environment-variable",
        name: "FOO",
        scopeKey: null,
      });
    }
  });

  it("resolves environment variables inside quoted strings", () => {
    const document = doc('global\n    log "$FOO" local0');
    const col = '    log "$FOO"'.indexOf("FOO");
    expect(resolveSymbolAtPosition(document, pos(1, col), schema)).toEqual({
      kind: "environment-variable",
      name: "FOO",
      scopeKey: null,
    });
  });

  it("returns null when env() references are malformed inside a token", () => {
    const document = doc("global\n    http-request deny if { env( ) }");
    const col = "    http-request deny if { env( ) }".indexOf("env");
    expect(resolveSymbolAtPosition(document, pos(1, col), schema)).toBeNull();
  });

  it("resolveSymbolAtPosition uses caller-provided scope arrays", () => {
    const document = doc("backend api\n    server s1 127.0.0.1:80");
    const serverCol = "    server s1".indexOf("s1");
    expect(
      resolveSymbolAtPosition(document, pos(1, serverCol), schema, [null, "backend:other"]),
    ).toEqual({
      kind: "server",
      name: "s1",
      scopeKey: "backend:other",
    });
    expect(resolveSymbolAtPosition(document, pos(1, serverCol), schema, [null])).toEqual({
      kind: "server",
      name: "s1",
      scopeKey: null,
    });
  });

  it("resolveSymbolAtPosition resolves defaults from references", () => {
    const document = doc("defaults profile_a\nfrontend web from profile_a");
    const fromCol = "frontend web from profile_a".indexOf("profile_a");
    expect(resolveSymbolAtPosition(document, pos(1, fromCol), schema)).toEqual({
      kind: "defaults-profile",
      name: "profile_a",
      scopeKey: null,
    });
  });

  it("resolveSymbolAtPosition ignores the section-header from keyword itself", () => {
    const document = doc("defaults profile_a\nfrontend web from profile_a");
    const fromCol = "frontend web from profile_a".indexOf("from");
    expect(resolveSymbolAtPosition(document, pos(1, fromCol), schema)).toBeNull();
  });

  it("resolveSymbolAtPosition returns null for unknown tokens in scope", () => {
    const document = doc("backend api\n    server s1 127.0.0.1:80");
    expect(resolveSymbolAtPosition(document, pos(1, 6), schema)).toBeNull();
  });

  it("resolveSymbolAtPosition returns null for unsupported section headers", () => {
    const document = doc("unknown-section smtp\n    mailer m1 127.0.0.1:25");
    expect(resolveSymbolAtPosition(document, pos(0, 0), schema)).toBeNull();
    expect(resolveSymbolAtPosition(document, pos(0, 17), schema)).toBeNull();
  });

  it("resolveSymbolAtPosition returns null on section header tokens without symbols", () => {
    const document = doc("frontend web extra");
    expect(resolveSymbolAtPosition(document, pos(0, 0), schema)).toBeNull();
  });

  it("resolveSymbolAtPosition resolves proxy section names", () => {
    const document = doc("frontend web\n    bind :80");
    const col = "frontend web".indexOf("web");
    expect(resolveSymbolAtPosition(document, pos(0, col), schema)).toEqual({
      kind: "proxy-section",
      name: "web",
      scopeKey: null,
      proxyCapabilities: ["frontend"],
    });
  });

  it("resolveSymbolAtPosition returns null for indented section headers", () => {
    const document = doc("    frontend web");
    expect(resolveSymbolAtPosition(document, pos(0, 10), schema)).toBeNull();
  });

  it("resolveSymbolAtPosition returns null for missing acl token", () => {
    const document = doc("frontend web\n    http-request deny if");
    expect(resolveSymbolAtPosition(document, pos(1, 30), schema)).toBeNull();
  });

  it("resolveSymbolAtPosition returns null when no statement rules exist", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = undefined as never;
    const document = doc("backend api\n    server s1 127.0.0.1:80");
    const col = "    server s1".indexOf("s1");
    expect(resolveSymbolAtPosition(document, pos(1, col), customSchema)).toBeNull();
  });

  it("resolveSymbolAtPosition keeps null scope in non-proxy sections", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [
      {
        keyword: "use_backend",
        kind: "directive",
        reference_kind: "proxy-section",
        value_token_index: 1,
      },
    ];
    const document = doc("global\n    use_backend api");
    const col = "    use_backend api".indexOf("api");
    expect(resolveSymbolAtPosition(document, pos(1, col), customSchema)).toEqual({
      kind: "proxy-section",
      name: "api",
      scopeKey: null,
      proxyCapabilities: ["backend"],
    });
  });

  it("resolveSymbolAtPosition ignores reference rules when the cursor is not on the target", () => {
    const document = doc("frontend web\n    use_backend api");
    const directiveCol = "    use_backend api".indexOf("use_backend");
    expect(resolveSymbolAtPosition(document, pos(1, directiveCol), schema)).toBeNull();
  });

  it("resolveSymbolAtPosition ignores malformed section headers", () => {
    const document = doc("frontend web extra\n    bind :80");
    const col = "frontend web extra".indexOf("extra");
    expect(resolveSymbolAtPosition(document, pos(0, col), schema)).toBeNull();

    const fromDocument = doc("frontend web extra from base\n    bind :80");
    const baseCol = "frontend web extra from base".indexOf("base");
    expect(resolveSymbolAtPosition(fromDocument, pos(0, baseCol), schema)).toBeNull();
  });

  it("resolves configured reference-pattern symbols at the cursor", () => {
    const document = doc("backend api\n    default-server resolvers dns-main");
    const col = "    default-server resolvers dns-main".indexOf("dns-main");
    expect(resolveSymbolAtPosition(document, pos(1, col), schema)).toEqual({
      kind: "resolvers",
      name: "dns-main",
      scopeKey: null,
    });
  });

  it("resolves configured section-scoped reference-pattern symbols at the cursor", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [];
    customSchema.reference_patterns = [
      {
        match_tokens: ["set-filter"],
        reference_kind: "filter",
        target_token_index: 1,
        scope: "section",
      },
    ];
    const document = doc("backend api\n    set-filter compression");
    const col = "    set-filter compression".indexOf("compression");
    expect(resolveSymbolAtPosition(document, pos(1, col), customSchema)).toEqual({
      kind: "filter",
      name: "compression",
      scopeKey: "backend:api",
    });
  });

  it("skips invalid environment-variable definition and reference names", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [
      {
        keyword: "setenv",
        kind: "directive",
        definition_kind: "environment-variable",
        symbol_name_token_from_index: 1,
      },
      {
        keyword: "unsetenv",
        kind: "directive",
        reference_kind: "environment-variable",
        symbol_name_token_from_index: 1,
      },
    ];
    const definitionDoc = doc("global\n    setenv 1BAD value");
    const definitionCol = "    setenv 1BAD".indexOf("1BAD");
    expect(resolveSymbolAtPosition(definitionDoc, pos(1, definitionCol), customSchema)).toBeNull();

    const referenceDoc = doc("global\n    unsetenv 1BAD");
    const referenceCol = "    unsetenv 1BAD".indexOf("1BAD");
    expect(resolveSymbolAtPosition(referenceDoc, pos(1, referenceCol), customSchema)).toBeNull();
  });

  it("resolves runtime variable names inside set-var() and var()", () => {
    const document = doc(
      [
        "frontend web",
        "    http-request set-var(txn.host) req.hdr(host)",
        "    http-request deny if { var(txn.host) -m found }",
        "    use_backend %[var(txn.host)]",
      ].join("\n"),
    );
    const defCol = "    http-request set-var(txn.host) req.hdr(host)".indexOf("txn.host");
    expect(resolveSymbolAtPosition(document, pos(1, defCol), schema)).toEqual({
      kind: "variable",
      name: "txn.host",
      scopeKey: null,
    });
    const refCol = "    http-request deny if { var(txn.host) -m found }".indexOf("txn.host");
    expect(resolveSymbolAtPosition(document, pos(2, refCol), schema)).toEqual({
      kind: "variable",
      name: "txn.host",
      scopeKey: null,
    });
    const exprCol = "    use_backend %[var(txn.host)]".indexOf("txn.host");
    expect(resolveSymbolAtPosition(document, pos(3, exprCol), schema)).toEqual({
      kind: "variable",
      name: "txn.host",
      scopeKey: null,
    });
  });

  it("resolves unparenthesized global set-var names", () => {
    const document = doc('global\n    set-var proc.state str("up")');
    const nameCol = "    set-var proc.state".indexOf("proc");
    expect(resolveSymbolAtPosition(document, pos(1, nameCol), schema)).toEqual({
      kind: "variable",
      name: "proc.state",
      scopeKey: null,
    });
    expect(
      resolveSymbolAtPosition(document, pos(1, "    set-var".indexOf("set")), schema),
    ).toBeNull();
  });

  it("ignores statement-rule token indices beyond the parsed line", () => {
    const customSchema = structuredClone(schema);
    customSchema.statement_rules = [
      {
        keyword: "server",
        kind: "directive",
        definition_kind: "server",
        symbol_name_token_from_index: 99,
      },
    ];
    const document = doc("backend api\n    server s1 127.0.0.1:80");
    const serverCol = "    server s1".indexOf("s1");
    expect(resolveSymbolAtPosition(document, pos(1, serverCol), customSchema)).toBeNull();
  });

  it("returns null for section headers without a definition kind", () => {
    const customSchema = {
      ...schema,
      line_layout: {
        ...schema.line_layout,
        section_headers: [...(schema.line_layout?.section_headers ?? []), "customsec"],
      },
    };
    const document = doc("customsec named");
    const nameCol = "customsec named".indexOf("named");
    expect(resolveSymbolAtPosition(document, pos(0, nameCol), customSchema)).toBeNull();
  });

  it("does not resolve the from keyword on a defaults from header", () => {
    const document = doc("defaults from base\n    mode http\ndefaults base\n    mode tcp");
    const fromCol = "defaults from base".indexOf("from");
    expect(resolveSymbolAtPosition(document, pos(0, fromCol), schema)).toBeNull();
    expect(
      resolveSymbolAtPosition(document, pos(0, "defaults from base".indexOf("base")), schema),
    ).toEqual({
      kind: "defaults-profile",
      name: "base",
      scopeKey: null,
    });
  });

  it("resolves proxy names that contain a colon", () => {
    const document = doc(
      [
        "backend api:v1",
        "    server s1 127.0.0.1:80",
        "frontend web",
        "    bind :80",
        "    default_backend api:v1",
      ].join("\n"),
    );
    expect(resolveSymbolAtPosition(document, pos(4, 22), schema)?.name).toBe("api:v1");
  });
});
