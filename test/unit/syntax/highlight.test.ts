import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  analyzeDocument,
  createHaproxyGrammar,
  findTokenOnLine,
  tokenizeDocument,
} from "../../helpers/highlight";

const fixturesDir = join(__dirname, "..", "..", "fixtures");

const SCOPES = {
  directive: "keyword.other.directive.haproxy",
  label: "entity.name.type.class.proxy.haproxy",
  acl: "entity.other.attribute-name.acl.haproxy",
  reference: "entity.name.type.proxy.haproxy",
  condition: "keyword.control.conditional.haproxy",
  boolean: "constant.language.boolean.haproxy",
  aclFlag: "storage.modifier.acl.haproxy",
  comparison: "keyword.operator.comparison.haproxy",
  storage: "storage.type",
};

const NAME_SCOPE_EXPECTATIONS = [
  { line: 1, text: "profile_default", scope: SCOPES.label },
  { line: 1, text: "fusion_defaults", scope: SCOPES.reference },
  { line: 2, text: "FRONTEND_PRD", scope: SCOPES.label },
  { line: 2, text: "profile_default", scope: SCOPES.reference },
  { line: 3, text: "acl_sample", scope: SCOPES.acl },
  { line: 4, text: "maintenance_cache", scope: SCOPES.label },
];

describe("highlight", () => {
  it.each([
    { label: "fixture snippet scoped", file: "test-stats-head.cfg" },
    { label: "grammar directives fixture", file: "grammar-directives.cfg" },
  ] as const satisfies ReadonlyArray<{ label: string; file: string }>)(
    "$label is fully scoped",
    async ({ file }) => {
      const content = readFileSync(join(fixturesDir, file), "utf-8");
      const { lineResults } = await analyzeDocument(content);
      const unscoped = lineResults.flatMap((line) =>
        line.unscoped.map((t) => ({ ...t, lineNo: line.lineNo })),
      );
      expect(unscoped).toEqual([]);
    },
  );

  it("name scope fixture", async () => {
    const content = readFileSync(join(fixturesDir, "name-scopes.cfg"), "utf-8");
    const lineTokens = await tokenizeDocument(content);
    for (const { line, text, scope } of NAME_SCOPE_EXPECTATIONS) {
      const token = findTokenOnLine(lineTokens, line, text);
      expect(token.displayScope).toBe(scope);
    }
  });

  it("scopes ACL flags, conditionals, comparisons, and booleans explicitly", async () => {
    const aclContent = readFileSync(join(fixturesDir, "hapee-acl-snippet.cfg"), "utf-8");
    const aclTokens = await tokenizeDocument(aclContent);

    expect(findTokenOnLine(aclTokens, 2, "if").displayScope).toBe(SCOPES.condition);
    expect(findTokenOnLine(aclTokens, 2, "-m").displayScope).toBe(SCOPES.aclFlag);
    expect(findTokenOnLine(aclTokens, 5, "eq").displayScope).toBe(SCOPES.comparison);

    const directivesContent = readFileSync(join(fixturesDir, "grammar-directives.cfg"), "utf-8");
    const directiveTokens = await tokenizeDocument(directivesContent);
    expect(findTokenOnLine(directiveTokens, 4, "on").displayScope).toBe(SCOPES.boolean);
  });

  it("tokenizes nested sample fetch and converter expressions", async () => {
    const aclContent = readFileSync(join(fixturesDir, "hapee-acl-snippet.cfg"), "utf-8");
    const aclTokens = await tokenizeDocument(aclContent);
    expect(findTokenOnLine(aclTokens, 3, "req.hdr").displayScope).toBe(
      "support.variable.fetch.haproxy",
    );
    expect(findTokenOnLine(aclTokens, 4, "var").displayScope).toBe(
      "support.variable.fetch.haproxy",
    );

    const convContent = readFileSync(
      join(fixturesDir, "golden", "test-sample-fetch-conv.cfg"),
      "utf-8",
    );
    const convTokens = await tokenizeDocument(convContent);
    expect(findTokenOnLine(convTokens, 15, "hdr").displayScope).toBe(
      "support.variable.fetch.haproxy",
    );
    expect(findTokenOnLine(convTokens, 18, "ipmask").displayScope).toBe(
      "support.function.converter.haproxy",
    );
  });

  it("tokenizes sample fetches inside inline acl conditions", async () => {
    const lineTokens = await tokenizeDocument(
      "frontend web\n    http-request set-header Host unless { req.hdr(Host) -m found }\n",
    );
    expect(findTokenOnLine(lineTokens, 2, "req.hdr").displayScope).toBe(
      "support.variable.fetch.haproxy",
    );
  });

  it("tokenizes cache-use and cache-store as single rule actions", async () => {
    const lineTokens = await tokenizeDocument(
      [
        "frontend web",
        "  http-request cache-use maintenance_cache",
        "  http-response cache-store maintenance_cache",
      ].join("\n"),
    );
    expect(findTokenOnLine(lineTokens, 2, "cache-use").displayScope).toBe(
      "keyword.other.directive.haproxy",
    );
    expect(findTokenOnLine(lineTokens, 3, "cache-store").displayScope).toBe(
      "keyword.other.directive.haproxy",
    );
  });

  it("tokenizes global h1 directives with hyphenated prefix siblings", async () => {
    const lineTokens = await tokenizeDocument(
      [
        "global",
        "    h1-case-adjust host Host",
        "    h1-case-adjust-file /etc/haproxy/h1-headers.map",
      ].join("\n"),
    );
    expect(findTokenOnLine(lineTokens, 2, "h1-case-adjust").displayScope).toBe(SCOPES.directive);
    expect(findTokenOnLine(lineTokens, 3, "h1-case-adjust-file").displayScope).toBe(
      SCOPES.directive,
    );
  });

  it("keeps nested quoted log-format-sd brackets in one sample-expression region", async () => {
    const line =
      '    log-format-sd "$fusion_log_format_sd_default[custom@58750 Origin-URI=%[var(txn.orgpath)] Request-Host-Header=%[var(txn.hostheader)] Rewritten-URI=%[var(txn.rwtpath)]]"';
    const lineTokens = await tokenizeDocument(`defaults\n${line}\n`);
    const tokens = lineTokens[1]?.tokens ?? [];
    const vars = tokens.filter((token) => token.text === "var");
    expect(vars).toHaveLength(3);
    expect(vars.every((token) => token.displayScope === "support.variable.fetch.haproxy")).toBe(
      true,
    );

    const closes = tokens.filter((token) => token.text === "]");
    expect(closes.length).toBe(4);
    const lastClose = closes[closes.length - 1];
    expect(
      lastClose?.scopes.some((scope) => scope.includes("meta.embedded.sample-expression")),
    ).toBe(true);
    const firstOpen = tokens.find((token) => token.text === "[");
    expect(
      firstOpen?.scopes.some((scope) => scope.includes("meta.embedded.sample-expression")),
    ).toBe(true);
  });

  it("recovers highlighting after an unclosed sample expression", async () => {
    const lineTokens = await tokenizeDocument(
      [
        "frontend broken_expr",
        "    http-request set-header x-bad %[req.hdr(host)",
        "defaults malformed_defaults",
        "    mode http",
      ].join("\n"),
    );
    expect(findTokenOnLine(lineTokens, 3, "defaults").displayScope).toBe(
      "entity.name.type.section.haproxy",
    );
    expect(findTokenOnLine(lineTokens, 3, "malformed_defaults").displayScope).toBe(SCOPES.label);
    expect(findTokenOnLine(lineTokens, 4, "mode").displayScope).toBe(
      "keyword.other.directive.haproxy",
    );
  });
});

it("keeps directive words in values and call arguments out of directive scopes", async () => {
  const tokens = await tokenizeDocument(
    'http-request set-header X-Label timeout\nhttp-request set-header X-Test %[req.hdr(timeout),lower]\nsetenv CONFIG "${CONFIG_DIR}"\n.if defined(SSL) && !feature(QUIC)',
  );
  expect(findTokenOnLine(tokens, 1, "timeout").displayScope).not.toBe(SCOPES.directive);
  expect(findTokenOnLine(tokens, 2, "timeout").displayScope).not.toBe(SCOPES.directive);
  expect(findTokenOnLine(tokens, 3, "${CONFIG_DIR}").displayScope).toBe(
    "variable.other.environment.haproxy",
  );
  expect(findTokenOnLine(tokens, 4, "defined").displayScope).toBe(
    "support.function.builtin.haproxy",
  );
});

it("colors a trailing comment after a long dotted name within the tokenization budget", async () => {
  const grammar = await createHaproxyGrammar("3.4");
  const line = `${"a.".repeat(4000)} # trailing`;
  grammar.tokenizeLine(line, null);
  const started = performance.now();
  const { tokens, stoppedEarly } = grammar.tokenizeLine(line, null, 32);
  expect(performance.now() - started).toBeLessThan(50);
  expect(stoppedEarly).toBe(false);
  const hash = line.indexOf("#");
  const token = tokens.find((entry, index) => {
    const end = tokens[index + 1]?.startIndex ?? line.length;
    return hash >= entry.startIndex && hash < end;
  });
  expect(token?.scopes.some((scope) => scope.startsWith("comment.line"))).toBe(true);
});

it("treats an indented hash line as one comment and skips the rest", async () => {
  const grammar = await createHaproxyGrammar("3.4");
  const line = `    # bind ${"a.".repeat(4000)}cfg "quotes" { braces }`;
  grammar.tokenizeLine(line, null);
  const started = performance.now();
  const { tokens, stoppedEarly } = grammar.tokenizeLine(line, null, 32);
  expect(performance.now() - started).toBeLessThan(50);
  expect(stoppedEarly).toBe(false);
  expect(tokens).toHaveLength(1);
  expect(tokens[0]?.startIndex).toBe(0);
  expect(tokens[0]?.endIndex).toBe(line.length);
  expect(tokens[0]?.scopes.some((scope) => scope.startsWith("comment.line"))).toBe(true);
});

it("scopes multi-dot filenames", async () => {
  const tokens = await tokenizeDocument("file.name.crt\n");
  expect(findTokenOnLine(tokens, 1, "file.name.crt").displayScope).toBe("string.unquoted.haproxy");
});

it.each(["2.6", "2.6r1", "2.8", "2.8r1", "3.0", "3.0r1", "3.2", "3.2r1", "3.4", "3.4r1"])(
  "uses precise expression scopes in %s",
  async (version) => {
    const tokens = await tokenizeDocument(
      "http-request set-header X-Test %[req.hdr(host),lower]\nhttp-request set-header X-Label deny\nsetenv HOST example.invalid\nserver s1 127.0.0.1:80 check",
      version,
    );
    expect(findTokenOnLine(tokens, 1, "req.hdr").displayScope).toBe(
      "support.variable.fetch.haproxy",
    );
    expect(findTokenOnLine(tokens, 1, "lower").displayScope).toBe(
      "support.function.converter.haproxy",
    );
    expect(findTokenOnLine(tokens, 2, "deny").displayScope).not.toBe(SCOPES.directive);
    expect(findTokenOnLine(tokens, 3, "example.invalid").displayScope).not.toBe(
      "support.variable.fetch.haproxy",
    );
    expect(findTokenOnLine(tokens, 4, "check").displayScope).toBe("keyword.other.option.haproxy");
  },
);
