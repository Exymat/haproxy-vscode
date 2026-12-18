import path from "node:path";
import esbuild from "esbuild";
import { defineConfig } from "vitest/config";

const root = import.meta.dirname;
const extensionDir = path.resolve(root, "src/extension");

// One module for the timed diagnostics path. Live source imports stay on
// Vite's module runner, whose export getters dominate short iterations and
// large-file passes. See test/bench/diagnosticsBundleEntry.ts.
await esbuild.build({
  entryPoints: [path.resolve(root, "test/bench/diagnosticsBundleEntry.ts")],
  bundle: true,
  outfile: path.resolve(root, "test/bench/generated/diagnosticsBundle.js"),
  platform: "node",
  format: "esm",
  target: "es2024",
  alias: {
    vscode: path.resolve(root, "test/__mocks__/vscode.ts"),
  },
  external: ["vitest"],
  // version.ts discovers schemas from __dirname. The ESM bundle has no
  // CommonJS __dirname, and that scan runs at import time.
  banner: {
    js: `const __filename = ${JSON.stringify(path.join(extensionDir, "version.ts"))};\nconst __dirname = ${JSON.stringify(extensionDir)};`,
  },
  legalComments: "none",
  sourcemap: true,
  logLevel: "warning",
});

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["test/bench/**/*.bench.ts"],
    // Vitest 5 bench projects clamp timeouts below 60s up to 60s, so `0` becomes
    // 60s and fails large tokenize runs (~90–120s on CI).
    testTimeout: 300_000,
    hookTimeout: 120_000,
    benchmark: {
      include: ["test/bench/**/*.bench.ts"],
    },
  },
  resolve: {
    alias: {
      vscode: path.resolve(import.meta.dirname, "test/__mocks__/vscode.ts"),
    },
  },
});
