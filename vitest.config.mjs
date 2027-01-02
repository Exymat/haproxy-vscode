import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["test/unit/**/*.test.{ts,mjs}"],
    fileParallelism: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      exclude: [
        "src/symbolIndex.ts",
        "src/schema.ts",
        "src/schema/index.ts",
        "src/schema/types.ts",
        "src/symbolIndex/index.ts",
        "src/symbolIndex/workspace.ts",
        "src/symbolIndex/workspaceUri.ts",
        "src/symbolIndex/cache.ts",
        "src/hover/index.ts",
        "src/hover/types.ts",
        "src/symbolIndex/workspaceTypes.ts",
        "src/completion/types.ts",
        "src/diagnostics/conditionalDirectives.ts",
        "src/navigation/sectionOutline.ts",
      ],
      reporter: ["text", "lcov", "html"],
      thresholds: {
        branches: 98,
        lines: 100,
        statements: 100,
        functions: 100,
      },
    },
  },
  resolve: {
    alias: {
      vscode: path.resolve(import.meta.dirname, "test/__mocks__/vscode.ts"),
    },
    // Prefer .ts sources over stray tsc emit next to .ts files (see .gitignore).
    extensions: [".ts", ".tsx", ".mts", ".mjs", ".js", ".jsx", ".json"],
  },
});
