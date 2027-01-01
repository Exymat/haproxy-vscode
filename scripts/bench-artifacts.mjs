/** Measure warmed filesystem reads with fresh JS objects for each profile and trial. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { createDocument, extensionRoot } from "./lib/extension-runtime.mjs";

const roots = process.argv.slice(2).map((p) => resolve(p));
if (!roots.length) roots.push(extensionRoot);
const modes = ["pretty", "compact", "paired", "lazy"];
const groups = ["sample_fetches", "sample_converters"];
const input =
  "global\n  maxconn 1000\ndefaults\n  mode http\n  timeout client 5s\n  timeout connect 3s\n  timeout server 5s\nfrontend web\n  bind :8080\n  http-request set-header X-Client %[src]\n  default_backend app\nbackend app\n  server one 127.0.0.1:8000";
const json = JSON.stringify;

// Reconstruct full inputs so the baseline stays reproducible after regeneration.
function expand(schema, language, restoreArtifact) {
  restoreArtifact(schema, "schema");
  restoreArtifact(language, "language");
  for (const group of groups) {
    const docs = new Map(language.groups[group].map((item) => [item.name, item.description]));
    for (const [name, item] of Object.entries(schema[group])) {
      if (!Object.hasOwn(item, "description")) item.description = docs.get(name);
    }
  }
}

async function parse(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

async function prepare(root, id, base, restoreArtifact) {
  const paths = ["schema", "language"].map((kind) =>
    join(root, "schemas", "haproxy-" + id + "." + kind + ".json"),
  );
  const original = await Promise.all(paths.map(parse));
  const full = structuredClone(original);
  expand(...full, restoreArtifact);
  const files = {};
  const sizes = {};
  for (const mode of ["pretty", "compact", "paired"]) {
    const docs = mode === "paired" ? original : full;
    const texts = docs.map((d) => json(d, null, mode === "pretty" ? 2 : 0) + "\n");
    sizes[mode] = texts.reduce(
      ([raw, zip], text) => [raw + Buffer.byteLength(text), zip + deflateRawSync(text).length],
      [0, 0],
    );
    files[mode] = texts.map((_, i) => base + "-" + mode + i + ".json");
    await Promise.all(texts.map((text, i) => writeFile(files[mode][i], text)));
    const decoded = await Promise.all(files[mode].map(parse));
    if (mode === "paired") expand(...decoded, restoreArtifact);
    assert.deepEqual(decoded, full);
  }
  files.lazy = files.paired;
  sizes.lazy = sizes.paired;
  return { id, files, sizes };
}

function percentile(values, p) {
  const sorted = values.toSorted((a, b) => a - b);
  return +sorted[Math.ceil(p * sorted.length) - 1].toFixed(2);
}

async function run(temp) {
  const entry = join(temp, "bench.cjs");
  await build({
    stdin: {
      contents:
        'export {restoreArtifact} from "./src/schema/artifact"; export {normalizeSchemaData} from "./src/schema/contract"; export {computeDiagnostics} from "./src/diagnostics";',
      resolveDir: extensionRoot,
    },
    alias: { vscode: join(extensionRoot, "scripts/mock-vscode.cjs") },
    platform: "node",
    bundle: true,
    outfile: entry,
  });
  const { restoreArtifact, normalizeSchemaData, computeDiagnostics } = createRequire(
    import.meta.url,
  )(entry);
  const profiles = [];
  for (const root of roots) {
    for (const file of (await readdir(join(root, "schemas"))).sort()) {
      const match = /^haproxy-(.+)\.schema\.json$/.exec(file);
      if (match)
        profiles.push(
          await prepare(root, match[1], join(temp, String(profiles.length)), restoreArtifact),
        );
    }
  }
  assert(profiles.length > 0);
  const results = Object.fromEntries(modes.map((mode) => [mode, []]));
  const rounds = 8;
  // Rotate order to balance JIT, allocation and filesystem effects. Drop warm-up.
  for (let round = -1; round < rounds; round++) {
    for (const [i, profile] of profiles.entries()) {
      for (let j = 0; j < modes.length; j++) {
        const mode = modes[(j + round + i + modes.length) % modes.length];
        const [schemaPath, languagePath] = profile.files[mode];
        const start = performance.now();
        const lazy = mode === "lazy";
        // Match the loader. Each read is parsed and normalized as soon as it finishes.
        const readDocs = async () => restoreArtifact(await parse(languagePath), "language");
        const [schema, docs] = await Promise.all([
          parse(schemaPath).then(normalizeSchemaData),
          lazy ? undefined : readDocs(),
        ]);
        const ready = performance.now();
        // Existing experimental/deprecation diagnostics require the language data.
        const languageData = docs ?? (await readDocs());
        const loaded = performance.now();
        const diagnostics = computeDiagnostics(createDocument(input), schema, {
          languageData,
          deprecatedWarnings: true,
        });
        const done = performance.now();
        profile.expected ??= diagnostics;
        assert.deepEqual(diagnostics, profile.expected, profile.id + " " + mode);
        if (round >= 0) results[mode].push([ready - start, loaded - start, done - start]);
      }
    }
  }
  console.log(
    process.version,
    profiles.length,
    "profiles,",
    rounds,
    "rounds. Schema + language only. Times in ms, fresh parse, warm filesystem.",
  );
  console.table(
    modes.map((mode) => {
      const times = results[mode],
        sum = (k) => profiles.reduce((n, p) => n + p.sizes[mode][k], 0);
      const time = (column, p = 0.5) =>
        percentile(
          times.map((t) => t[column]),
          p,
        );
      return {
        mode,
        bytes: sum(0),
        deflate: sum(1),
        readyP50: time(0),
        withDocsP50: time(1),
        diagnosticsP50: time(2),
        diagnosticsP95: time(2, 0.95),
      };
    }),
  );
}

const temp = await mkdtemp(join(tmpdir(), "haproxy-artifacts-"));
try {
  await run(temp);
} finally {
  await rm(temp, { recursive: true, force: true });
}
