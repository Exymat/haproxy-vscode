import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

// Use the repository's real ESLint config with in-memory TypeScript fixtures.
const eslint = new ESLint({ overrideConfig: tseslint.configs.disableTypeChecked });

async function violations(source: string, filePath = "src/diagnostics/example.ts") {
  const [result] = await eslint.lintText(source, { filePath });
  expect(result.fatalErrorCount).toBe(0);
  return result.messages.filter((message) => message.ruleId === "haproxy/no-hardcoded-version");
}

describe("HAProxy version lint guard", () => {
  it("reports checks at the use site, including aliases, ranges and version parts", async () => {
    const setup = [
      'import { versionEquals as isRelease } from "./haproxyVersion";',
      'const threshold = "3.10" as const;',
      "const version = ctx.schema.version;",
      "const parsed = parseHaproxyVersion(version);",
      "const { minor } = parsed;",
      'const range = { from: "3.4" };',
    ];
    const checks = [
      'if (schema.version === "3.2r1") run();',
      "if (threshold <= version) run();",
      "if (versionInRange(version, range)) run();",
      "if (versionAtLeast(version, 3, 4)) run();",
      "if (isRelease(version, 2, 8)) run();",
      "if (versions.versionEquals(version, 3, 0)) run();",
      "if (parsed.major === 3) run();",
      "if (2 <= minor) run();",
      'switch (parsed["minor"]) { case 4: break; }',
      "if (parseFloat(schema.version) >= 3.4) run();",
      'if (["2.6", "2.8"].includes(version)) run();',
      "if (/^3\\.4/.test(version)) run();",
      "if (version.startsWith(`3.2`)) run();",
      'if (compareHaproxyVersions(version, "3.4") >= 0) run();',
      'switch (getConfiguredVersion()) { case "3.4": break; }',
      'function check(release: HaproxyVersion) { return release !== "3.2"; }',
      'if (haproxyVersion === "3.2") run();',
    ];
    const messages = await violations(
      [...setup, ...checks].join("\n"),
      "src/completion/example.ts",
    );
    expect(messages.map((message) => message.line)).toEqual(
      checks.map((_, i) => setup.length + i + 1),
    );
    expect(messages.every((message) => message.severity === 2)).toBe(true);
    expect(messages[0].message).toContain("compatibility.ts");
  });

  it("recognizes HAProxy helper imports even with a generic string parameter", async () => {
    const source = [
      'import { versionAtLeast as atLeast, rangeMatchesAnyVersion } from "../diagnostics/haproxyVersion";',
      'import * as releases from "../diagnostics/haproxyVersion";',
      "function check(value: string) {",
      "  if (atLeast(value, 3, 4)) run();",
      '  if (releases.versionInRange(value, { before: "3.2" })) run();',
      '  if (rangeMatchesAnyVersion({ until: "3.2" }, supported)) run();',
      "}",
    ];
    const messages = await violations(source.join("\n"));
    expect(messages.map((entry) => entry.line)).toEqual([4, 5, 6]);
  });

  it("allows registry data and still checks inline comparisons in any source file", async () => {
    const source = [
      'const rule = { appliesTo: { from: "2.8", until: "3.2" } };',
      'const expired = { appliesTo: { before: "3.4" } };',
      'const featureSince = { example: "3.4" };',
      'if (schema.version === "3.2") run();',
      'if (versionInRange(schema.version, { from: "3.4" })) run();',
      'if (schema.version.startsWith("3.")) run();',
    ].join("\n");
    for (const path of [
      "src/diagnostics/versioned/example.ts",
      "src/diagnostics/codeActions/versioned/example.ts",
      "src/diagnostics/versioned/compatibility.ts",
      "src/language/example.ts",
    ]) {
      const messages = await violations(source, path);
      expect(messages.map((entry) => entry.line)).toEqual([4, 5, 6]);
    }
  });

  it("allows manual chapters and release settings without suppressions", async () => {
    const source = [
      'const chapter = language.docsChapter ?? "2.4";',
      'for (const part of ["4.2", "3.1", "3.2"]) lookup(part);',
      'if (chapter === "3.2") openManual();',
      'const fallback = ["2.6", "2.8", "3.0", "3.2", "3.4"] as const;',
      'const preferred = supported.includes("3.2") ? "3.2" : fallback[0];',
      'const settings = { default: "3.2", example: `3.2r1` };',
      'const version = "3.2";',
    ];
    expect(await violations(source.join("\n"))).toEqual([]);
  });

  it("ignores other projects' version checks and unrelated numeric fields", async () => {
    const source = [
      'import { versionEquals } from "some-library";',
      "const version = pkg.version;",
      'if (version === "3.4" || version.startsWith("3.")) run();',
      "if (versionEquals(version, 3, 2)) run();",
      'if (["2.6", "3.4"].includes(version)) run();',
      "if (/^3\\.4/.test(version)) run();",
      "if (parseFloat(version) >= 3.4) run();",
      "if (document.version === 1 || coords.major > 3) run();",
      "switch (other.minor) { case 2: break; }",
      'if (versionInRange(version, { from: "3.4" })) run();',
      'if (dependencySchema.version === "3.4") run();',
      "if (toolkit.versionAtLeast(pkg.version, 3, 4)) run();",
      'if (rangeMatchesAnyVersion({ from: "3.2" }, packageVersions)) run();',
      "if (schema.version === version) run();",
    ];
    expect(await violations(source.join("\n"))).toEqual([]);
  });

  it("accepts dynamic windows, docs and fixture versions", async () => {
    expect(
      await violations(
        [
          "versionInRange(schema.version, rule.appliesTo);",
          "versionInRange(version, { from: minVersion });",
          "if (parsed.major > other.major) run();",
          "const next = parsed.minor + 1;",
          "if (document.version === 1) run();",
          "// HAProxy 3.4",
          'const description = "Requires HAProxy 3.2 or newer";',
          'const address = "127.0.0.1";',
          "const artifact = /^haproxy-(\\d+\\.\\d+)r1\\.schema\\.json$/;",
          "const parsed = /^(\\d+)\\.(\\d+)/.exec(schema.version);",
        ].join("\n"),
      ),
    ).toEqual([]);
    expect(await violations('const version = "3.2";', "test/unit/example.test.ts")).toEqual([]);
  });
});
