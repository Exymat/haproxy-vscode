#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "package.json");

/** @param {string} message */
function fail(message) {
  console.error(`package.json validation failed: ${message}`);
  process.exit(1);
}

/**
 * Scope name implied by a shipped grammar path.
 * `haproxy-3.2.tmLanguage.json` -> `source.haproxy.3.2`
 * `haproxy-3.2r1.tmLanguage.json` -> `source.haproxy.3.2.r1`
 * @param {string} grammarPath
 * @returns {string | null}
 */
export function scopeNameForGrammarPath(grammarPath) {
  const artifact = /haproxy-(\d+\.\d+)(r1)?\.tmLanguage\.json$/.exec(
    grammarPath.replace(/\\/g, "/"),
  );
  if (!artifact) {
    return null;
  }
  return `source.haproxy.${artifact[1]}${artifact[2] ? `.${artifact[2]}` : ""}`;
}

/** @param {string} text */
export function extractNpmRunScriptNames(text) {
  const names = [];
  const pattern = /\bnpm run ([A-Za-z0-9:_.-]+)/g;
  let match = pattern.exec(text);
  while (match !== null) {
    names.push(match[1]);
    match = pattern.exec(text);
  }
  return names;
}

/**
 * @param {Record<string, string>} scripts
 * @param {string} source
 * @param {string} text
 * @returns {string[]}
 */
export function findMissingScriptReferences(scripts, source, text) {
  const missing = [];
  for (const name of extractNpmRunScriptNames(text)) {
    if (!(name in scripts)) {
      missing.push(`${source}: npm run ${name}`);
    }
  }
  return missing;
}

/**
 * @param {Record<string, string>} scripts
 * @param {{ workflowsDir?: string | null }} [options]
 * @returns {string[]}
 */
export function collectMissingScriptReferences(scripts, options = {}) {
  const missing = [];

  for (const [scriptName, command] of Object.entries(scripts)) {
    missing.push(
      ...findMissingScriptReferences(scripts, `package.json scripts.${scriptName}`, command),
    );
  }

  const workflowsDir =
    options.workflowsDir === undefined ? join(root, ".github", "workflows") : options.workflowsDir;
  if (workflowsDir && existsSync(workflowsDir)) {
    for (const fileName of readdirSync(workflowsDir)) {
      if (!fileName.endsWith(".yml") && !fileName.endsWith(".yaml")) {
        continue;
      }
      const workflowPath = join(workflowsDir, fileName);
      const workflowText = readFileSync(workflowPath, "utf8");
      missing.push(
        ...findMissingScriptReferences(scripts, `.github/workflows/${fileName}`, workflowText),
      );
    }
  }

  return missing;
}

const isMainModule =
  process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(manifestPath, "utf8"));
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }

  for (const field of ["name", "version", "publisher", "engines", "main", "contributes"]) {
    if (pkg[field] == null || pkg[field] === "") {
      fail(`missing required field: ${field}`);
    }
  }

  if (!pkg.engines?.vscode) {
    fail("missing engines.vscode");
  }

  if (!pkg.engines?.node) {
    fail("missing engines.node");
  }

  const engineMatch =
    typeof pkg.engines.vscode === "string" ? /(\d+\.\d+\.\d+)/.exec(pkg.engines.vscode) : null;
  const typesVersion = pkg.devDependencies?.["@types/vscode"];
  if (!engineMatch) {
    fail(`cannot parse engines.vscode: ${pkg.engines.vscode}`);
  }
  if (typesVersion !== engineMatch[1]) {
    fail(
      `@types/vscode must be pinned to engines.vscode ${engineMatch[1]}, found ${typesVersion ?? "missing"}`,
    );
  }

  /** @param {string} relativePath */
  function requireFile(relativePath) {
    const path = join(root, relativePath.replace(/^\.\//, ""));
    if (!existsSync(path)) {
      fail(`missing file referenced in package.json: ${relativePath}`);
    }
  }

  if (pkg.icon) {
    requireFile(pkg.icon);
  }

  const languages = pkg.contributes?.languages ?? [];
  const languageIds = new Set();
  for (const language of languages) {
    if (!language.id) {
      fail("language entry is missing id");
    }
    if (languageIds.has(language.id)) {
      fail(`duplicate language id: ${language.id}`);
    }
    languageIds.add(language.id);
  }

  const grammarLanguages = new Set();
  /** @type {Map<string, string>} */
  const scopeToPath = new Map();
  for (const grammar of pkg.contributes?.grammars ?? []) {
    if (!languageIds.has(grammar.language)) {
      fail(`grammar references undeclared language id: ${grammar.language}`);
    }
    if (grammarLanguages.has(grammar.language)) {
      fail(`duplicate grammar for language id: ${grammar.language}`);
    }
    grammarLanguages.add(grammar.language);
    if (!grammar.path) {
      fail("grammar entry is missing path");
    }
    const artifact = /^haproxy-(\d+\.\d+(?:r1)?)$/.exec(grammar.language)?.[1];
    if (artifact) {
      const expectedPath = `./syntaxes/haproxy-${artifact}.tmLanguage.json`;
      if (grammar.path !== expectedPath) {
        fail(
          `${grammar.language} must use its dedicated grammar ${expectedPath}, found ${grammar.path}`,
        );
      }
    }
    requireFile(grammar.path);
    const expectedScope = scopeNameForGrammarPath(grammar.path);
    if (!expectedScope) {
      fail(`${grammar.language} grammar path has no version scope: ${grammar.path}`);
    }
    if (grammar.scopeName !== expectedScope) {
      fail(`${grammar.language} scopeName must be ${expectedScope}, found ${grammar.scopeName}`);
    }
    const grammarFile = join(root, grammar.path.replace(/^\.\//, ""));
    const grammarJson = JSON.parse(readFileSync(grammarFile, "utf8"));
    if (grammarJson.scopeName !== grammar.scopeName) {
      fail(
        `${grammar.path} scopeName is ${grammarJson.scopeName}, package.json declares ${grammar.scopeName}`,
      );
    }
    const previousPath = scopeToPath.get(grammar.scopeName);
    if (previousPath && previousPath !== grammar.path) {
      fail(`scope ${grammar.scopeName} is used by both ${previousPath} and ${grammar.path}`);
    }
    scopeToPath.set(grammar.scopeName, grammar.path);
  }

  const activationEvents = new Set(pkg.activationEvents ?? []);
  for (const language of languages) {
    if (!grammarLanguages.has(language.id)) {
      fail(`language id has no grammar: ${language.id}`);
    }
    // VS Code 1.74+ infers onLanguage:<id> from contributes.languages.
    if (activationEvents.has(`onLanguage:${language.id}`)) {
      fail(
        `redundant activation event onLanguage:${language.id}; VS Code generates this from contributes.languages`,
      );
    }
    if (language.configuration) {
      requireFile(language.configuration);
    }
  }

  const scripts = pkg.scripts ?? {};
  const missingScriptReferences = collectMissingScriptReferences(scripts);
  if (missingScriptReferences.length > 0) {
    fail(
      `npm run references missing scripts:\n${[...new Set(missingScriptReferences)].map((line) => `  - ${line}`).join("\n")}`,
    );
  }

  console.log("package.json validation passed");
}
