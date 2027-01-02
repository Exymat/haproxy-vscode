import { describe, expect, it } from "vitest";
import { computeDiagnostics } from "../../../src/diagnostics";
import { enumArgumentMatches } from "../../../src/diagnostics/argumentSlotValidation";
import { normalizeSchemaData } from "../../../src/schema/contract";
import { createDocument } from "../../helpers/document";
import { bundle, completionLabels } from "../completion/helpers";

const { schema, languageData } = bundle;
const server = "backend b\n  timeout server 5s\n  timeout connect 1s\n  server s 127.0.0.1:80 ";
const bind = "frontend f\n  timeout client 1s\n  bind :80 ";
const globalSection = "global\n  ";

describe("list arguments", () => {
  it.each([
    [server + "init-addr [::1],none", []],
    [server + "init-addr *,libc", []],
    [server + 'init-addr "$INIT_METHODS"', []],
    [server + "init-addr " + Array(11).fill("last").join(","), ["unknown-value"]],
    [server + "resolve-opts allow-dup-ip,", []],
    [server + "resolve-opts allow-dup-ip,,", ["unknown-value"]],
    [server + "resolve-net 10.0.0.0/8,,192.168.0.0/16", ["unknown-value"]],
    [bind + "ca-ignore-err bogus", ["unknown-value"]],
    [bind + "ca-ignore-err 0", ["unknown-value"]],
    [bind + "crt-ignore-err 95", ["unknown-value"]],
    [bind + "crt-ignore-err X509_V_ERR_CERT_HAS_EXPIRED,11", []],
    [bind + "shards 1025", ["unknown-value"]],
    [globalSection + "tune.lua.openlibs", ["missing-argument"]],
    [globalSection + "tune.lua.openlibs none,io", ["unknown-value"]],
    [globalSection + 'tune.lua.openlibs "os,invalid"', ["unknown-value"]],
    [globalSection + "tune.lua.openlibs table,math,io", []],
    [globalSection + "stats timeout 5s", []],
    [globalSection + "stats timeout 5s,10s", ["invalid-value"]],
    [globalSection + "spread-checks 1,2", ["invalid-value"]],
    [globalSection + "tune.quic.fe.cc.reorder-ratio 101", ["invalid-value"]],
  ] as const)("validates %s", (text, expected) => {
    expect(
      computeDiagnostics(createDocument(text), schema, { languageData, unusedSymbols: false }).map(
        (d) => d.code,
      ),
    ).toEqual(expected);
  });

  it("only offers remaining alternatives for a list", async () => {
    expect(await completionLabels(server + "resolve-opts allow-dup-ip,", 3)).toEqual([
      "ignore-weight",
      "prevent-dup-ip",
    ]);
    expect(await completionLabels(server + "init-addr libc,no", 3)).toEqual(["none"]);
    expect(await completionLabels(globalSection + "tune.lua.openlibs io,", 1)).not.toContain(
      "none",
    );
    expect(await completionLabels(globalSection + "tune.lua.openlibs none,", 1)).toEqual([]);
    expect(await completionLabels(bind + "ca-ignore-err 10,", 2)).not.toContain("all");
    expect(await completionLabels(bind + "ca-ignore-err X509_V_ERR_CERT_HAS_", 2)).toContain(
      "X509_V_ERR_CERT_HAS_EXPIRED",
    );
  });

  it("does not grant IP syntax to other slots on the same line", () => {
    expect(
      enumArgumentMatches("::1", ["default"], ["tcp-check connect [default] [addr <ip>]"], {
        value_kind: "enum",
      }),
    ).toBe(false);
    expect(
      enumArgumentMatches("a,b", ["a", "b"], [], { value_kind: "enum", comma_list: true }),
    ).toBe(true);
    expect(
      enumArgumentMatches("a,x", ["a", "b"], [], { value_kind: "enum", comma_list: true }),
    ).toBe(false);
  });

  it.each([
    { element_kind: "anything" },
    { element_kind: 1 },
    { element_kind: "ip", comma_list: false },
    { allow_trailing_comma: "yes" },
    { exclusive_values: [1] },
  ])("rejects malformed metadata %j", (bad) => {
    const copy = structuredClone(schema);
    Object.assign(copy.keywords["init-addr"].argument_model?.slots[0] ?? {}, bad);
    expect(() => normalizeSchemaData(copy)).toThrow("init-addr");
  });
});
