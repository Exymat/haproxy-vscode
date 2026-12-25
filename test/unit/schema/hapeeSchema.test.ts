import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { hapeeSchemaAvailable, schemaArtifactId } from "../../../src/extension/version";
import { loadHapeeBundle, loadSchemaBundle } from "../../helpers/schema";

function expectSubset(actual: readonly string[], expected: readonly string[]): void {
  const names = new Set(actual);
  expect(expected.filter((name) => !names.has(name))).toEqual([]);
}

describe("hapee schema artifacts", () => {
  it("maps every supported LTS to an r1 HAPEE artifact", () => {
    expect(hapeeSchemaAvailable("3.2")).toBe(true);
    expect(hapeeSchemaAvailable("3.4")).toBe(true);
    expect(schemaArtifactId("3.2", "hapee")).toBe("3.2r1");
    expect(schemaArtifactId("3.4", "hapee")).toBe("3.4r1");
    expect(schemaArtifactId("3.2", "community")).toBe("3.2");
    expect(schemaArtifactId("3.4", "community")).toBe("3.4");
  });

  it("ships a full 3.2r1 schema with HAPEE-only keywords", () => {
    const community = loadSchemaBundle("3.2");
    const { schema, languageData } = loadHapeeBundle("3.2");
    expect("module-load" in community.schema.keywords).toBe(false);
    expect(schema.keywords["module-load"]?.name).toBe("module-load");
    expect(schema.sections.global.keywords).toContain("module-load");
    expect(schema.keywords["module-path"]?.name).toBe("module-path");
    expect(languageData.keywords["module-load"]?.docsUrl).toContain("3-2r1");
    expect(schema.sample_converters?.has_ctl).toBeDefined();
    const schemaPath = join(__dirname, "..", "..", "..", "schemas", "haproxy-3.2r1.schema.json");
    expect(existsSync(schemaPath)).toBe(true);
  });

  it.each(["2.6", "2.8", "3.0", "3.2", "3.4"] as const)(
    "keeps the complete %s community schema as an Enterprise subset",
    (version) => {
      const community = loadSchemaBundle(version).schema;
      const enterprise = loadHapeeBundle(version).schema;
      expectSubset(Object.keys(enterprise.keywords), Object.keys(community.keywords));
      for (const [section, item] of Object.entries(community.sections)) {
        expect(enterprise.sections[section]?.keywords).toBeDefined();
        expectSubset(enterprise.sections[section]?.keywords ?? [], item.keywords);
      }
      for (const [group, names] of Object.entries(community.keyword_groups)) {
        expectSubset(enterprise.keyword_groups[group] ?? [], names);
      }
      for (const group of ["sample_fetches", "sample_converters"] as const) {
        expectSubset(Object.keys(enterprise[group] ?? {}), Object.keys(community[group] ?? {}));
        expect(
          Object.keys(enterprise[group] ?? {}).every(
            (name) => name.trim() === name && !/\s/.test(name),
          ),
        ).toBe(true);
      }
    },
  );

  it("ships explicit optional-module syntax in the HAPEE schema", () => {
    const { schema, languageData } = loadHapeeBundle("3.2");
    expect(schema.sections["udp-lb"]?.keywords).toContain("dgram-bind");
    expect(schema.sections["oidc-sso"]?.keywords).toContain("client-id");
    expect(schema.keyword_groups.http_request_actions).toContain("oidc-sso");
    expect(schema.keyword_groups.http_response_actions).toContain("oidc-sso");
    expect(schema.sections.global.keywords).toContain("saml-sso-load");
    expect(schema.keyword_groups.http_after_response_actions).toContain("saml-sso");
    expect(schema.sections.captcha?.keywords).toEqual(
      expect.arrayContaining(["on-error", "site-key"]),
    );
    expect(schema.sections["botmgmt-profile"]?.keywords).toContain("track-defaults");
    expect(schema.sections["waf-profile"]?.keywords).toContain("rules-file");
    expect(schema.sections["rhi-bgp"]?.keywords).toContain("rhi-announce");
    expect(schema.keyword_groups.http_request_actions).toEqual(
      expect.arrayContaining(["botmgmt-evaluate", "waf-evaluate"]),
    );
    expect(schema.keyword_groups.filters).toEqual(
      expect.arrayContaining(["htmldom", "botmgmt", "waf"]),
    );
    expect(languageData.keywords["oidc-sso-dir"]?.docsUrl).toContain(
      "/enterprise-modules/single-sign-on/sso-openid-connect/",
    );
    expect(languageData.groups.filters.find((item) => item.name === "htmldom")?.docsUrl).toContain(
      "/enterprise-modules/response-body-injection/",
    );
    expect(
      languageData.groups.filters.find((item) => item.name === "htmldom")?.signature,
    ).toContain("mode relaxed|strict");
    expect(schema.keyword_groups.filters).toContain("opentelemetry");
    expect(schema.sections.global.keywords).toContain("51degrees-update");
    expect(schema.sections["waf-profile"]?.keywords).toContain("body-limit");
    expect(schema.sections["udp-lb"]?.keywords).not.toContain("udp-request");
  });

  it("ships 3.4r1 module keywords that the core manual omits", () => {
    const { schema, languageData } = loadHapeeBundle("3.4");
    expect(schema.keyword_groups.http_request_actions).toContain("51d-set-property-vars");
    expect(schema.sections.global.keywords).toContain("51degrees-update");
    expect(schema.sections["waf-profile"]?.keywords).toEqual(
      expect.arrayContaining([
        "iwe body-limit",
        "iwe xml-levels",
        "iwe max-matches-processed",
        "crs rules-file",
        "body-limit",
      ]),
    );
    expect(schema.sections["waf-global"]?.keywords).toEqual(
      expect.arrayContaining(["iwe body-limit", "crs max-cpu-usage", "json-levels"]),
    );
    expect(schema.sections["udp-lb"]?.keywords).toEqual(
      expect.arrayContaining(["udp-request", "udp-check", "timeout check", "track"]),
    );
    expect(schema.keyword_groups.filters).toEqual(
      expect.arrayContaining(["htmldom", "opentelemetry", "botmgmt", "waf"]),
    );
    expect(schema.sections.captcha?.keywords).toEqual(
      expect.arrayContaining([
        "callback-token",
        "callback-token-lf",
        "callback-valid-time",
        "cookie-name",
        "cust-html-file-lf",
        "log-level",
        "altcha-challenge-url",
        "altcha-verify-url",
        "cap-challenge-url",
        "cap-verify-url",
      ]),
    );
    expect(schema.keyword_groups.http_response_actions).toContain("captcha");
    expect(schema.sample_fetches?.["captcha.callback_token"]).toBeDefined();
    expect(schema.sections["crt-store"]?.keywords).toContain("update");
    expect(
      languageData.groups.filters.find((item) => item.name === "htmldom")?.description,
    ).toContain("relaxed");
    expect(
      languageData.groups.filters.find((item) => item.name === "opentelemetry")?.signature,
    ).toContain("config <file>");
  });

  it("keeps community TextMate grammars on OSS names and keywords", () => {
    for (const version of ["2.6", "2.8", "3.0", "3.2", "3.4"] as const) {
      const grammarPath = join(
        __dirname,
        "..",
        "..",
        "..",
        "syntaxes",
        `haproxy-${version}.tmLanguage.json`,
      );
      const grammarText = readFileSync(grammarPath, "utf8");
      const grammar = JSON.parse(grammarText) as { name: string };
      expect(grammar.name).toBe(`HAProxy ${version}`);
      expect(grammarText).not.toContain("module\\\\-load");
      expect(grammarText).not.toContain("saml\\\\-sso");
      expect(grammarText).not.toContain("oidc\\\\-sso");
      expect(grammarText).not.toContain("rhi\\\\-announce");
    }
  });

  it("ships HAPEE TextMate grammars next to the r1 schemas", () => {
    for (const version of ["2.6", "2.8", "3.0", "3.2", "3.4"] as const) {
      const grammarPath = join(
        __dirname,
        "..",
        "..",
        "..",
        "syntaxes",
        `haproxy-${version}r1.tmLanguage.json`,
      );
      expect(existsSync(grammarPath)).toBe(true);
      const grammarText = readFileSync(grammarPath, "utf8");
      const grammar = JSON.parse(grammarText) as { name: string };
      expect(grammar.name).toBe(`HAProxy ${version}r1`);
      expect(grammarText).toContain("module\\\\-load");
    }

    for (const version of ["3.2", "3.4"] as const) {
      const grammar = readFileSync(
        join(__dirname, "..", "..", "..", "syntaxes", `haproxy-${version}r1.tmLanguage.json`),
        "utf8",
      );
      expect(grammar).toContain("module\\\\-load");
      expect(grammar).toContain("oidc\\\\-sso");
      expect(grammar).toContain("saml\\\\-sso");
      expect(grammar).toContain("rhi\\\\-announce");
    }

    const grammar30 = readFileSync(
      join(__dirname, "..", "..", "..", "syntaxes", "haproxy-3.0r1.tmLanguage.json"),
      "utf8",
    );
    expect(grammar30).toContain("saml\\\\-sso");
    expect(grammar30).not.toContain("oidc\\\\-sso");
    expect(grammar30).not.toContain("rhi\\\\-announce");

    for (const version of ["2.6", "2.8"] as const) {
      const earlierGrammar = readFileSync(
        join(__dirname, "..", "..", "..", "syntaxes", `haproxy-${version}r1.tmLanguage.json`),
        "utf8",
      );
      expect(earlierGrammar).not.toContain("saml\\\\-sso");
      expect(earlierGrammar).not.toContain("oidc\\\\-sso");
      expect(earlierGrammar).not.toContain("rhi\\\\-announce");
    }
  });
});
