import { describe, expect, it } from "vitest";

import { createDocument } from "../../helpers/document";
import { expectNoDiagnosticCode, runDiagnostics, schemas } from "../../helpers/diagnostics";

function codes(content: string, code: string) {
  return runDiagnostics(createDocument(content), schemas["3.4"], "3.4").filter(
    (diagnostic) => diagnostic.code === code,
  );
}

describe("unreachable and misplaced rule diagnostics", () => {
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

  it("flags later use-server after if TRUE", () => {
    const diagnostics = codes(
      [
        "backend web",
        "    server s1 127.0.0.1:80",
        "    server s2 127.0.0.1:81",
        "    use-server s1 if TRUE",
        "    use-server s2 if is_s2",
      ].join("\n"),
      "unreachable-rule",
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.range.start.line).toBe(4);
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
});
