// @ts-check
import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import eslintConfigPrettier from "eslint-config-prettier";
import globals from "globals";
import tseslint from "typescript-eslint";
import vitest from "@vitest/eslint-plugin";
import noHardcodedVersion from "./scripts/lib/no-hardcoded-haproxy-version.mjs";

const srcFiles = ["src/**/*.ts"];
const testFiles = ["test/**/*.ts"];

/** @type {import("eslint").Linter.RulesRecord} */
const testRuleOverrides = {
  "vitest/no-mocks-import": "off",
  "vitest/expect-expect": [
    "error",
    {
      assertFunctionNames: [
        "expect",
        "assert",
        "assertDiagnosticCounts",
        "assertDiagnosticMinimumCounts",
        "expectNoDiagnosticCode",
        "assertDef",
        "runDiagnosticCase",
        "assertGrammarLineIsolated",
        "assertRefCount",
        "assertResolve",
        "expectMalformedGeneratedMetadata",
        "runCase",
      ],
      additionalTestBlockFunctions: ["it", "test"],
    },
  ],
};

export default defineConfig(
  {
    ignores: [
      "out/**",
      "coverage/**",
      "node_modules/**",
      "schemas/**",
      "syntaxes/**",
      ".vscode-test/**",
      "*.vsix",
    ],
  },
  {
    files: [...srcFiles, ...testFiles],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommendedTypeChecked,
      eslintConfigPrettier,
    ],
    languageOptions: {
      parserOptions: {
        project: ["./tsconfig.eslint.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-require-imports": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: srcFiles,
    plugins: { haproxy: { rules: { "no-hardcoded-version": noHardcodedVersion } } },
    rules: {
      "haproxy/no-hardcoded-version": "error",
      complexity: ["error", 20],
    },
  },
  {
    files: testFiles,
    plugins: { vitest },
    rules: {
      .../** @type {import("eslint").Linter.RulesRecord} */ (vitest.configs.recommended.rules),
      ...testRuleOverrides,
      "@typescript-eslint/no-non-null-assertion": "error",
      "@typescript-eslint/no-unnecessary-type-assertion": "error",
    },
    languageOptions: {
      globals: {
        ...globals.node,
        ...vitest.environments.env.globals,
        ...globals.mocha,
      },
    },
  },
  {
    files: ["test/bench/**/*.bench.ts"],
    rules: {
      "vitest/expect-expect": "off",
    },
  },
  {
    files: ["test/integration/**/*.ts"],
    rules: {
      "vitest/expect-expect": [
        "error",
        {
          assertFunctionNames: [
            "expect",
            "assert",
            "assertDiagnosticCounts",
            "assertDiagnosticMinimumCounts",
            "assertHaproxyLanguage",
          ],
          additionalTestBlockFunctions: ["test"],
        },
      ],
    },
  },
  {
    files: ["scripts/**/*.mjs", "vitest.config.mjs", "vitest.bench.config.mjs"],
    extends: [js.configs.recommended, eslintConfigPrettier],
    languageOptions: {
      globals: globals.node,
      sourceType: "module",
    },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    files: ["scripts/screenshots.mjs"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },
);
