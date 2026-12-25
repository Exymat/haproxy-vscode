import { describe, test } from "vitest";

import { loadSchemaBundle } from "../helpers/schema";
import {
  clearDiagnosticsCache as clearDiagnosticsCacheImpl,
  clearParseCache as clearParseCacheImpl,
  createDocument as createDocumentImpl,
  parseDocument as parseDocumentImpl,
  ruleFlowDiagnostics as ruleFlowDiagnosticsImpl,
  sectionHeaderSet as sectionHeaderSetImpl,
  runDiagnostics as runDiagnosticsImpl,
  updateDocument as updateDocumentImpl,
  type DiagnosticsRunOptions,
} from "./generated/featureBundle";
import { BENCH_LARGE_MAX_LINES, BENCH_FIXTURES, readFixture } from "./helpers";

// Copied once so timed iterations do not read Vite export getters.
const clearDiagnosticsCache = clearDiagnosticsCacheImpl;
const clearParseCache = clearParseCacheImpl;
const createDocument = createDocumentImpl;
const updateDocument = updateDocumentImpl;
const runDiagnostics = runDiagnosticsImpl;
const parseDocument = parseDocumentImpl;
const ruleFlowDiagnostics = ruleFlowDiagnosticsImpl;
const sectionHeaderSet = sectionHeaderSetImpl;

const bundle = loadSchemaBundle("3.4");
const logFormatContent = [
  "defaults",
  '    log-format "%{+Q}o %ci"',
  '    error-log-format "%zz"',
  "frontend web",
  "    bind :80",
].join("\n");

const editScenarios = {
  "large-valid.cfg": ["global maxconn change", "maxconn 200000", "maxconn 8192"],
  "large-mixed.cfg": ["repair invalid timeout", "timeout server banana", "timeout server 30s"],
  "sample.cfg": ["mode line change", "mode http", "mode tcp"],
  "diagnostics-long.cfg": ["buffer size change", "tune.bufsize 16384", "tune.bufsize 32768"],
} as const;

function diagnosticsBenchmarks(
  content: string,
  name: string,
  options?: DiagnosticsRunOptions,
  edit?: readonly [string, string, string],
) {
  const descriptor = edit ? `${name} (${content.split(/\r?\n/).length} lines)` : name;

  test(`diagnostics reopen: ${descriptor}`, async ({ bench }) => {
    runDiagnostics(createDocument(content), bundle, options);
    let doc: ReturnType<typeof createDocument>;
    await bench(
      `diagnostics reopen: ${descriptor}`,
      {
        beforeEach() {
          doc = createDocument(content);
        },
      },
      () => {
        runDiagnostics(doc, bundle, options);
      },
    ).run();
  });

  test(`diagnostics warm: ${descriptor}`, async ({ bench }) => {
    const doc = createDocument(content);
    runDiagnostics(doc, bundle, options);
    await bench(`diagnostics warm: ${descriptor}`, () => {
      runDiagnostics(doc, bundle, options);
    }).run({ warmupIterations: 2 });
  });

  if (!edit) {
    return;
  }

  const [description, original, replacement] = edit;
  const edited = content.replace(original, replacement);
  if (edited === content) {
    throw new Error(`Expected "${original}" in diagnostics fixture ${name}`);
  }
  const editName = `${name} (${description})`;

  test(`diagnostics edit baseline: ${editName}`, async ({ bench }) => {
    let doc: ReturnType<typeof createDocument>;
    let nextContent = edited;
    // Full recomputes are comparison samples and do not gate incremental edit latency.
    await bench(
      `diagnostics edit baseline: ${editName}`,
      {
        beforeEach() {
          // A fresh document alone can restore both caches from its URI.
          clearDiagnosticsCache();
          clearParseCache();
          doc = createDocument(nextContent);
          nextContent = nextContent === edited ? content : edited;
        },
      },
      () => {
        runDiagnostics(doc, bundle, options);
      },
    ).run({ iterations: 12, warmupIterations: 2 });
  });

  test(`diagnostics edit: ${editName}`, async ({ bench }) => {
    const doc = createDocument(content);
    runDiagnostics(doc, bundle, options);
    let nextContent = edited;
    await bench(
      `diagnostics edit: ${editName}`,
      {
        beforeEach() {
          updateDocument(doc, nextContent);
          nextContent = nextContent === edited ? content : edited;
        },
      },
      () => {
        runDiagnostics(doc, bundle, options);
      },
    ).run();
  });
}

describe("diagnostics", () => {
  for (const fixture of BENCH_FIXTURES) {
    const content = readFixture(fixture.file, fixture.from);
    const edit = editScenarios[fixture.file];

    diagnosticsBenchmarks(content, fixture.file, { maxSymbolLines: 4000 }, edit);
    if (fixture.from === "bench") {
      diagnosticsBenchmarks(
        content,
        `${fixture.file} unusedSymbols`,
        { unusedSymbols: true, maxSymbolLines: BENCH_LARGE_MAX_LINES },
        edit,
      );
    }
  }

  diagnosticsBenchmarks(logFormatContent, "log-format validation");

  const largeValid = readFixture("large-valid.cfg", "bench");
  const worstCase = Array.from({ length: 400 }, (_, index) =>
    [
      `frontend fe_${index}`,
      "    bind :80",
      "    mode http",
      "    use_backend api",
      "    http-request deny",
      "    use_backend other if is_other",
      "    http-request set-header X-Foo bar",
    ].join("\n"),
  ).join("\n");

  for (const [name, content] of [
    ["large-valid.cfg", largeValid],
    ["worst-case rules", worstCase],
  ] as const) {
    test(`diagnostics rule-flow: ${name}`, async ({ bench }) => {
      const doc = createDocument(content);
      const parsed = parseDocument(doc, { sectionHeaders: sectionHeaderSet(bundle.schema) });
      await bench(`diagnostics rule-flow: ${name}`, () => {
        ruleFlowDiagnostics(doc, parsed, bundle.schema);
      }).run({ warmupIterations: 2 });
    });
  }
});
