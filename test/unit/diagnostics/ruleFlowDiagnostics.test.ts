import { describe, expect, it } from "vitest";

import { createDocument, updateDocument } from "../../helpers/document";
import { expectNoDiagnosticCode, runDiagnostics, schemas } from "../../helpers/diagnostics";

function codes(content: string, code: string) {
  return runDiagnostics(createDocument(content), schemas["3.4"], "3.4").filter(
    (diagnostic) => diagnostic.code === code,
  );
}

describe("unreachable and misplaced rule diagnostics", () => {
  it("reuses flow for a timeout repair and invalidates it when switches change", () => {
    const config = [
      "frontend web",
      "    timeout client banana",
      "    use_backend primary",
      "    default_backend fallback",
      "backend primary",
      "backend fallback",
    ].join("\n");
    const doc = createDocument(config);
    const read = () => runDiagnostics(doc, schemas["3.4"], "3.4");
    const unreachable = () => read().filter((d) => d.code === "unreachable-rule");
    const warnings = unreachable();
    expect(warnings).toHaveLength(1);
    const fixed = config.replace("banana", "30s");
    updateDocument(doc, fixed);
    expect(unreachable()[0]).toBe(warnings[0]);
    const snapshot = (document: typeof doc) =>
      runDiagnostics(document, schemas["3.4"], "3.4").map(({ code, message, range, severity }) => ({
        code,
        message,
        range,
        severity,
      }));
    expect(snapshot(doc)).toEqual(snapshot(createDocument(fixed)));

    updateDocument(doc, fixed.replace("use_backend primary", "timeout client 20s"));
    expect(unreachable()).toEqual([]);
    updateDocument(doc, fixed);
    expect(unreachable()).toHaveLength(1);
    updateDocument(doc, fixed.replace("use_backend primary", "use_backend primary if HTTP"));
    expect(unreachable()).toEqual([]);
  });

  it("rechecks persistence options and conditional branches on incremental edits", () => {
    const config = [
      "backend pool",
      "    use-server primary if TRUE",
      "    use-server backup if TRUE",
      ".if 1",
      "    option persist",
      ".endif",
      "    server primary 127.0.0.1:8001 check",
      "    server backup 127.0.0.1:8002 check",
    ].join("\n");
    const doc = createDocument(config);
    const unreachable = () =>
      runDiagnostics(doc, schemas["3.4"], "3.4").filter((d) => d.code === "unreachable-rule");
    expect(unreachable()).toHaveLength(1);
    updateDocument(doc, config.replace("option persist", "timeout connect 1s"));
    expect(unreachable()).toEqual([]);
    updateDocument(doc, config);
    expect(unreachable()).toHaveLength(1);
    updateDocument(doc, config.replace(".if 1", ".if 0"));
    expect(unreachable()).toEqual([]);
  });

  it("flags a later use_backend after an unconditional use_backend", () => {
    const diagnostics = codes(
      [
        "frontend web",
        "    bind :80",
        "    use_backend api",
        "    use_backend other if is_other",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.range.start.line).toBe(3);
    expect(diagnostics[0]?.message).toContain("always matches");
  });

  it("leaves conditional first use_backend rules live", () => {
    expectNoDiagnosticCode(
      [
        "frontend web",
        "    bind :80",
        "    use_backend api if is_api",
        "    use_backend other if is_other",
      ].join("\n"),
      "conditional use_backend",
      "unreachable-rule",
    );
  });

  it("keeps exclusive .if arms separate", () => {
    expectNoDiagnosticCode(
      [
        "frontend web",
        "    bind :80",
        ".if TRUE",
        "    use_backend api",
        ".else",
        "    use_backend other if is_other",
        ".endif",
      ].join("\n"),
      "exclusive arms",
      "unreachable-rule",
    );
  });

  it("flags default_backend after an unconditional use_backend", () => {
    const diagnostics = codes(
      ["frontend web", "    bind :80", "    use_backend api", "    default_backend other"].join(
        "\n",
      ),
      "unreachable-rule",
    );
    expect(diagnostics.some((diagnostic) => diagnostic.range.start.line === 3)).toBe(true);
  });

  it("flags an overwritten earlier default_backend", () => {
    const diagnostics = codes(
      ["frontend web", "    bind :80", "    default_backend api", "    default_backend other"].join(
        "\n",
      ),
      "unreachable-rule",
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.range.start.line).toBe(2);
  });

  it("skips later use_backend when the earlier target is disabled", () => {
    expectNoDiagnosticCode(
      [
        "frontend web",
        "    bind :80",
        "    use_backend api",
        "    use_backend other if is_other",
        "backend api",
        "    disabled",
        "    server s1 127.0.0.1:80",
        "backend other",
        "    server s2 127.0.0.1:81",
      ].join("\n"),
      "disabled backend",
      "unreachable-rule",
    );
  });

  it("flags later redirect after an unconditional redirect", () => {
    const diagnostics = codes(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    redirect scheme https",
        "    redirect prefix /old if is_old",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.range.start.line).toBe(4);
  });

  it("keeps a backup selectable when the first matching server is down", () => {
    const content = [
      "backend pool",
      "    use-server primary if TRUE",
      "    use-server backup if TRUE",
      "    server primary 127.0.0.1:8001 check",
      "    server backup 127.0.0.1:8002 check",
    ].join("\n");
    expect(codes(content, "unreachable-rule")).toEqual([]);
    expect(codes(content + "\n    option persist", "unreachable-rule")).toHaveLength(1);
    const inherited = "defaults\n    option persist\n" + content;
    expect(codes(inherited, "unreachable-rule")).toHaveLength(1);
    expect(codes(inherited + "\n    no option persist", "unreachable-rule")).toEqual([]);
    expect(
      codes(
        "defaults named\n    option persist\n" +
          content.replace("backend pool", "backend pool from named"),
        "unreachable-rule",
      ),
    ).toHaveLength(1);
  });

  it("ends switching on a matching runtime backend name and keeps the default live", () => {
    const content = [
      "frontend web",
      "    mode http",
      "    use_backend %[req.hdr(host)]",
      "    use_backend other if HTTP",
      "    default_backend fallback",
      "backend fallback",
      "    mode http",
    ].join("\n");
    expect(
      codes(content, "unreachable-rule").map((diagnostic) => diagnostic.range.start.line),
    ).toEqual([3]);
  });

  it("keeps listen servers available when a runtime backend lookup fails", () => {
    const content = [
      "listen web",
      "    mode http",
      "    use_backend %[req.hdr(host)]",
      "    use-server local if TRUE",
      "    server local 127.0.0.1:8001",
    ].join("\n");
    expect(codes(content, "unreachable-rule")).toEqual([]);
  });

  it("keeps an unknown branch from changing reachability after it ends", () => {
    const content = [
      "frontend web",
      "    http-request deny",
      ".if defined(EXTRA)",
      "    http-request allow",
      ".endif",
      "    use_backend api",
    ].join("\n");
    expect(codes(content, "unreachable-rule").map((d) => d.range.start.line)).toEqual([3, 5]);
  });

  it("uses the last persistence setting in the proxy and respects inactive overrides", () => {
    const content = [
      "backend pool",
      "    no option persist",
      "    option persist",
      ".if 0",
      "    no option persist",
      ".endif",
      "    use-server s1 if TRUE",
      "    use-server s2 if TRUE",
    ].join("\n");
    expect(codes(content, "unreachable-rule")).toHaveLength(1);
  });

  it("respects quoted ACL names that shadow built-ins after an incremental edit", () => {
    const config = [
      "frontend web",
      "    mode http",
      '    acl "BLOCK" path /private',
      "    http-request deny if TRUE",
      "    http-request set-header X-Allowed yes",
    ].join("\n");
    const document = createDocument(config);
    const unreachable = () =>
      runDiagnostics(document, schemas["3.4"], "3.4").filter(
        (diagnostic) => diagnostic.code === "unreachable-rule",
      );
    expect(unreachable()).toHaveLength(1);
    updateDocument(document, config.replace("BLOCK", "TRUE"));
    expect(unreachable()).toEqual([]);
  });

  it("respects quoted ACL overrides in the settings pass", () => {
    const config = [
      "frontend web",
      "    acl 'TRUE' src 127.0.0.1",
      "    force-be-switch if TRUE",
      "    use_backend api",
      "    use_backend other",
      "backend api",
      "    disabled",
      "backend other",
    ].join("\n");
    expect(codes(config, "unreachable-rule")).toEqual([]);
  });

  it.each(["true", "TRUE", "True", "FALSE"])("respects the declared ACL %s", (acl) => {
    const content = [
      "frontend web",
      "    mode http",
      `    acl ${acl} path /blocked`,
      `    http-request deny ${acl === "FALSE" ? "unless" : "if"} ${acl}`,
      "    http-request set-header X-Allowed yes",
    ].join("\n");
    expect(codes(content, "unreachable-rule")).toEqual([]);
  });

  it.each([
    ['"api"', "api"],
    ["api", "'api'"],
  ])("resolves quoted switch %s against disabled backend %s", (target, name) => {
    const config = [
      "frontend web",
      "    default_backend fallback",
      `    use_backend ${target}`,
      "    use_backend other if HTTP",
      `backend ${name}`,
      "    disabled",
    ].join("\n");
    expect(codes(config, "unreachable-rule")).toEqual([]);
  });

  it("flags a default declared before an unconditional static switch", () => {
    const content = [
      "frontend web",
      "    default_backend fallback",
      "    use_backend api",
      "backend api",
      "backend fallback",
    ].join("\n");
    const diagnostics = codes(content, "unreachable-rule");
    expect(diagnostics.map((d) => d.range.start.line)).toEqual([1]);
    expect(diagnostics[0].relatedInformation?.[0].location.range.start.line).toBe(2);
    const unpublished = content.replace("\nbackend api\n", "\nbackend api\n    be-unpublished\n");
    expect(codes(unpublished, "unreachable-rule")).toEqual([]);
  });

  it("propagates stops into and out of active numeric conditional blocks", () => {
    const content = [
      "frontend web",
      "    http-request deny",
      ".if 1",
      "    http-request set-header X-Test yes",
      ".endif",
      "    use_backend api",
      "frontend next",
      ".if 0",
      "    http-request allow",
      ".elif !0",
      "    http-request deny",
      ".endif",
      "    http-request allow",
    ].join("\n");
    expect(codes(content, "unreachable-rule").map((d) => d.range.start.line)).toEqual([3, 5, 12]);
  });

  it("reports each shadowed switch once when a request terminator is declared last", () => {
    const content = [
      "frontend web",
      "    mode http",
      "    use_backend api",
      "    use_backend fallback if HTTP",
      "    http-request deny",
    ].join("\n");
    const lines = codes(content, "unreachable-rule").map((d) => d.range.start.line);
    expect(lines.sort()).toEqual([2, 3]);
  });

  it("restores the parent stop after a nested uncertain block", () => {
    const content = [
      "frontend web",
      ".if defined(BLOCK)",
      "    http-request deny",
      "    .if defined(EXTRA)",
      "        http-request allow",
      "    .endif",
      "    http-request set-header X-Test yes",
      ".else",
      "    http-request allow",
      ".endif",
      "    use_backend api",
    ].join("\n");
    expect(codes(content, "unreachable-rule").map((d) => d.range.start.line)).toEqual([4, 6]);
  });

  it("keeps uncertain stops local to their branch and out of inherited defaults", () => {
    const content = [
      "defaults named",
      "    mode http",
      ".if defined(BLOCK)",
      "    http-request deny",
      ".else",
      "    http-request set-header X-Test yes",
      ".endif",
      "frontend web from named",
      "    http-request allow",
    ].join("\n");
    expect(codes(content, "unreachable-rule")).toEqual([]);
  });

  it("evaluates persistence before server selection even if declared later", () => {
    const content = [
      "backend pool",
      "    use-server primary if TRUE",
      "    use-server backup if TRUE",
      "    force-persist if TRUE",
    ].join("\n");
    expect(codes(content, "unreachable-rule")).toHaveLength(1);
    const conditional = content.replace(
      "    force-persist",
      "    ignore-persist if HTTP\n    force-persist",
    );
    expect(codes(conditional, "unreachable-rule")).toEqual([]);
    const overridden = content.replace(
      "    force-persist",
      "    acl TRUE src 127.0.0.1\n    force-persist",
    );
    expect(codes(overridden, "unreachable-rule")).toEqual([]);
    const unknownForce = [
      "backend pool",
      "    .if defined(EXTRA)",
      "    force-persist",
      "    .endif",
      "    force-persist",
      "    use-server primary if TRUE",
      "    use-server backup if TRUE",
    ].join("\n");
    expect(codes(unknownForce, "unreachable-rule")).toHaveLength(1);
    const unknownIgnore = unknownForce.replace(
      "    .if defined(EXTRA)\n    force-persist\n    .endif",
      "    .if defined(EXTRA)\n    ignore-persist\n    .endif",
    );
    expect(codes(unknownIgnore, "unreachable-rule")).toEqual([]);
  });

  it("flags later use-server after if TRUE with forced persistence", () => {
    const diagnostics = codes(
      [
        "backend web",
        "    force-persist if TRUE",
        "    server s1 127.0.0.1:80",
        "    server s2 127.0.0.1:81",
        "    use-server s1 if TRUE",
        "    use-server s2 if is_s2",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.range.start.line).toBe(5);
  });

  it("flags later http-request after unconditional allow and leaves switching live", () => {
    const diagnostics = runDiagnostics(
      createDocument(
        [
          "frontend web",
          "    bind :80",
          "    mode http",
          "    http-request allow",
          "    http-request set-header X-Foo bar",
          "    use_backend api",
        ].join("\n"),
      ),
      schemas["3.4"],
      "3.4",
    );
    expect(
      diagnostics.some(
        (diagnostic) => diagnostic.code === "unreachable-rule" && diagnostic.range.start.line === 4,
      ),
    ).toBe(true);
    expect(
      diagnostics.some(
        (diagnostic) => diagnostic.code === "unreachable-rule" && diagnostic.range.start.line === 5,
      ),
    ).toBe(false);
  });

  it("flags later http-request after unconditional deny", () => {
    const diagnostics = codes(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    http-request deny",
        "    http-request set-header X-Foo bar",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(diagnostics.some((diagnostic) => diagnostic.range.start.line === 4)).toBe(true);
  });

  it("flags use_backend after unconditional http-request return", () => {
    const diagnostics = codes(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    http-request return status 200",
        "    use_backend api",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(
      diagnostics.some((diagnostic) => diagnostic.message.includes("always ends the request")),
    ).toBe(true);
  });

  it("flags use_backend that appears before an unconditional http-request return", () => {
    const diagnostics = codes(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    use_backend api",
        "    http-request return status 200",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(diagnostics.some((diagnostic) => diagnostic.range.start.line === 3)).toBe(true);
  });

  it("leaves later http-request live after redirect ignore-empty", () => {
    expectNoDiagnosticCode(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    http-request redirect location / ignore-empty",
        "    http-request set-header X-Foo bar",
      ].join("\n"),
      "ignore-empty",
      "unreachable-rule",
    );
  });

  it("flags later tcp-request after unconditional accept and leaves later stages live", () => {
    const diagnostics = runDiagnostics(
      createDocument(
        [
          "frontend web",
          "    bind :80",
          "    tcp-request connection accept",
          "    tcp-request connection reject if blocked",
          "    tcp-request session reject if blocked",
        ].join("\n"),
      ),
      schemas["3.4"],
      "3.4",
    );
    expect(
      diagnostics.some(
        (diagnostic) => diagnostic.code === "unreachable-rule" && diagnostic.range.start.line === 3,
      ),
    ).toBe(true);
    expect(
      diagnostics.some(
        (diagnostic) => diagnostic.code === "unreachable-rule" && diagnostic.range.start.line === 4,
      ),
    ).toBe(false);
  });

  it("flags later tcp-request after unconditional reject", () => {
    const diagnostics = codes(
      [
        "frontend web",
        "    bind :80",
        "    tcp-request connection reject",
        "    tcp-request connection accept if TRUE",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(diagnostics.length).toBeGreaterThan(0);
  });

  it("flags later tcp-request content after switch-mode", () => {
    const diagnostics = codes(
      [
        "frontend web",
        "    bind :80",
        "    tcp-request content switch-mode http",
        "    tcp-request content accept if TRUE",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(diagnostics.some((diagnostic) => diagnostic.range.start.line === 3)).toBe(true);
  });

  it("flags later quic-initial after reject", () => {
    const diagnostics = codes(
      [
        "frontend web",
        "    bind :443",
        "    quic-initial reject",
        "    quic-initial accept if TRUE",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(diagnostics.some((diagnostic) => diagnostic.range.start.line === 3)).toBe(true);
  });

  it("flags listen servers shadowed by default_backend", () => {
    const diagnostics = codes(
      [
        "listen web",
        "    bind :80",
        "    default_backend api",
        "    server s1 127.0.0.1:80",
        "backend api",
        "    server s2 127.0.0.1:81",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(
      diagnostics.some((diagnostic) => diagnostic.message.includes("always takes precedence")),
    ).toBe(true);
  });

  it("flags proxy http-request after a named defaults final rule", () => {
    const diagnostics = codes(
      [
        "defaults named",
        "    mode http",
        "    http-request deny",
        "frontend web from named",
        "    bind :80",
        "    http-request set-header X-Foo bar",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(diagnostics.some((diagnostic) => diagnostic.range.start.line === 5)).toBe(true);
  });

  it("flags later persist after if TRUE", () => {
    const diagnostics = codes(
      [
        "backend web",
        "    server s1 127.0.0.1:80",
        "    force-persist if TRUE",
        "    ignore-persist if TRUE",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(diagnostics.some((diagnostic) => diagnostic.range.start.line === 3)).toBe(true);
  });

  it("flags listen servers shadowed by an unconditional use_backend", () => {
    const diagnostics = codes(
      [
        "listen web",
        "    bind :80",
        "    use_backend api",
        "    server s1 127.0.0.1:80",
        "backend api",
        "    server s2 127.0.0.1:81",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(
      diagnostics.some((diagnostic) => diagnostic.message.includes("always takes precedence")),
    ).toBe(true);
  });

  it("flags tcp-response content placed after http-response as misplaced", () => {
    const diagnostics = codes(
      [
        "backend web",
        "    mode http",
        "    http-response set-header X-Foo bar",
        "    tcp-response content accept if TRUE",
      ].join("\n"),
      "misplaced-rule",
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.range.start.line).toBe(3);
  });

  it("flags http-request placed after use_backend as misplaced", () => {
    const diagnostics = codes(
      [
        "frontend web",
        "    bind :80",
        "    mode http",
        "    use_backend api if is_api",
        "    http-request set-header X-Foo bar",
      ].join("\n"),
      "misplaced-rule",
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.range.start.line).toBe(4);
    expect(diagnostics[0]?.message).toContain("still runs first");
  });

  it("inherits disabled from defaults and honors enabled afterwards", () => {
    expect(
      codes(
        [
          "defaults",
          "    disabled",
          "frontend web",
          "    enabled",
          "    use_backend api",
          "    use_backend other",
          "backend api",
          "    server s1 127.0.0.1:80",
          "backend other",
          "    server s2 127.0.0.1:81",
        ].join("\n"),
        "unreachable-rule",
      ),
    ).toEqual([]);
    expect(
      codes(
        [
          "frontend web",
          "    use_backend api",
          "    use_backend other",
          "backend api",
          "    disabled",
          "    enabled",
          "    server s1 127.0.0.1:80",
          "backend other",
          "    server s2 127.0.0.1:81",
        ].join("\n"),
        "unreachable-rule",
      ).map((diagnostic) => diagnostic.range.start.line),
    ).toEqual([2]);
  });

  it("lets force-be-switch select a disabled backend", () => {
    expect(
      codes(
        [
          "frontend web",
          "    force-be-switch if TRUE",
          "    use_backend api",
          "    use_backend other",
          "backend api",
          "    disabled",
          "    server s1 127.0.0.1:80",
          "backend other",
          "    server s2 127.0.0.1:81",
        ].join("\n"),
        "unreachable-rule",
      ).map((diagnostic) => diagnostic.range.start.line),
    ).toEqual([3]);
  });

  it("flags listen servers shadowed by an inherited default_backend", () => {
    expect(
      codes(
        [
          "defaults named",
          "    default_backend api",
          "listen web from named",
          "    bind :80",
          "    server s1 127.0.0.1:80",
          "backend api",
          "    server s2 127.0.0.1:81",
        ].join("\n"),
        "unreachable-rule",
      ).map((diagnostic) => diagnostic.range.start.line),
    ).toEqual([4]);
    expect(
      codes(
        [
          "defaults named",
          "    default_backend api",
          "listen web from named",
          "    bind :80",
          "    default_backend api",
          "    server s1 127.0.0.1:80",
          "backend api",
          "    server s2 127.0.0.1:81",
        ].join("\n"),
        "unreachable-rule",
      ).map((diagnostic) => diagnostic.range.start.line),
    ).toEqual([5]);
  });

  it("does not treat an unknown no option persist as a definite override", () => {
    expect(
      codes(
        [
          "backend pool",
          "    option persist",
          ".if defined(EXTRA)",
          "    no option persist",
          ".endif",
          "    use-server s1 if TRUE",
          "    use-server s2 if TRUE",
        ].join("\n"),
        "unreachable-rule",
      ).map((diagnostic) => diagnostic.range.start.line),
    ).toEqual([6]);
  });

  it("does not also mark an unreachable later-stage rule as misplaced", () => {
    const diagnostics = runDiagnostics(
      createDocument(
        [
          "frontend web",
          "    mode http",
          "    http-request deny",
          "    use_backend api",
          "    http-request set-header X-Ok yes",
        ].join("\n"),
      ),
      schemas["3.4"],
      "3.4",
    );
    expect(diagnostics.some((diagnostic) => diagnostic.code === "unreachable-rule")).toBe(true);
    expect(diagnostics.some((diagnostic) => diagnostic.code === "misplaced-rule")).toBe(false);
  });
});
