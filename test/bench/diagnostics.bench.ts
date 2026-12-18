import { describe, test } from "vitest";

import {
  createDocument as createDocumentImpl,
  updateDocument as updateDocumentImpl,
} from "../helpers/document";
import { loadSchemaBundle } from "../helpers/schema";
import {
  clearDiagnosticsCache as clearDiagnosticsCacheImpl,
  clearParseCache as clearParseCacheImpl,
  runDiagnostics as runDiagnosticsImpl,
  type DiagnosticsRunOptions,
} from "./generated/diagnosticsBundle";
import { BENCH_LARGE_MAX_LINES, fixturesForScenario, readFixture } from "./helpers";

// Copied once so timed iterations do not read Vite export getters.
const clearDiagnosticsCache = clearDiagnosticsCacheImpl;
const clearParseCache = clearParseCacheImpl;
const createDocument = createDocumentImpl;
const updateDocument = updateDocumentImpl;
const runDiagnostics = runDiagnosticsImpl;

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
    ).run();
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
  for (const fixture of fixturesForScenario("diagnostics")) {
    const content = readFixture(fixture.file, fixture.from);
    const edit = editScenarios[fixture.name as keyof typeof editScenarios];

    diagnosticsBenchmarks(content, fixture.name, undefined, edit);
    if (fixture.workload === "valid-large" || fixture.workload === "mixed-large") {
      diagnosticsBenchmarks(
        content,
        `${fixture.name} unusedSymbols`,
        { unusedSymbols: true, maxSymbolLines: BENCH_LARGE_MAX_LINES },
        edit,
      );
    }
  }

  diagnosticsBenchmarks(logFormatContent, "log-format validation");
});
