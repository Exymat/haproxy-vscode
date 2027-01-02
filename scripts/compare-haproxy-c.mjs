#!/usr/bin/env node
/**
 * Run `haproxy -c` on each .cfg and compare first error line with extension diagnostics.
 * Also flags extension errors on files haproxy accepts, and haproxy errors with no extension match.
 * `--schema-root <dir>` checks versions shipped by a version pack instead of this extension.
 */
import {
  readFileSync,
  writeFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  unlinkSync,
  rmdirSync,
} from "node:fs";
import { join, resolve, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

import { tmpdir } from "node:os";
import { compareDiagnostics, parseCheckOutput, matchesVersion } from "./lib/diagnostic-parity.mjs";
import { parseVersionArgs } from "./lib/cli.mjs";
import { collectCfgFiles, languageDataPath } from "./lib/fs-utils.mjs";
import { SUPPORTED_VERSIONS } from "./lib/versions.mjs";
import {
  createDocument,
  extensionRoot,
  loadCompiledModule,
  loadDiagnosticSeverity,
  loadSchema,
  loadLanguageData,
} from "./lib/extension-runtime.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);

if (argv.includes("--matrix")) {
  const { runtime, schemaRoot } = parseVersionArgs(argv);
  const targets = [
    { name: "tests-conf", parts: ["tests", "conf"] },
    { name: "examples", parts: ["examples"] },
  ];
  const confRoot = resolve(
    process.env.HAPROXY_CONF_ROOT ?? join(extensionRoot, "..", "haproxy_git"),
  );
  const reportDir = resolve(process.env.HAPROXY_COMPARE_REPORT_DIR ?? join(__dirname, "reports"));
  const compareScript = join(__dirname, "compare-haproxy-c.mjs");

  if (!existsSync(reportDir)) {
    mkdirSync(reportDir, { recursive: true });
  }

  let failures = 0;
  for (const version of SUPPORTED_VERSIONS) {
    for (const target of targets) {
      const confDir = join(confRoot, `haproxy-${version}`, ...target.parts);
      const reportPath = join(reportDir, `compare-haproxy-c-${version}-${target.name}.json`);
      console.log(`\n=== Comparing HAProxy ${version} (${target.name}) ===`);
      const result = spawnSync(
        process.execPath,
        [
          compareScript,
          confDir,
          reportPath,
          "--version",
          version,
          "--runtime",
          runtime,
          ...(schemaRoot ? ["--schema-root", schemaRoot] : []),
        ],
        { stdio: "inherit", env: process.env },
      );
      if (result.status !== 0) {
        failures += 1;
        if (result.status === 2) {
          console.error("\nMatrix comparison stopped: HAProxy runtime is unavailable.");
          process.exit(2);
        }
      }
    }
  }

  if (failures > 0) {
    console.error(`\nMatrix comparison failed in ${failures} run(s).`);
    process.exit(1);
  }

  console.log(`\nMatrix comparison passed for all versions (runtime=${runtime}).`);
  process.exit(0);
}

const { version, runtime, schemaRoot, positional } = parseVersionArgs(argv);
const defaultConfDir = resolve(
  extensionRoot,
  "..",
  "haproxy_git",
  `haproxy-${version}`,
  "tests",
  "conf",
);

const { computeDiagnostics } = loadCompiledModule("diagnostics.js");
const DiagnosticSeverity = loadDiagnosticSeverity();
const resolvedSchemaRoot = schemaRoot ? resolve(schemaRoot) : extensionRoot;
const schema = loadSchema(version, resolvedSchemaRoot);
const languageDataFile = languageDataPath(resolvedSchemaRoot, version);
const languageData = existsSync(languageDataFile)
  ? loadLanguageData(version, resolvedSchemaRoot)
  : undefined;

function isExtensionSeverity(severity) {
  return severity === DiagnosticSeverity.Error || severity === DiagnosticSeverity.Warning;
}

function smokeConfigPath() {
  const confRoot = resolve(
    process.env.HAPROXY_CONF_ROOT ?? join(extensionRoot, "..", "haproxy_git"),
    `haproxy-${version}`,
  );
  for (const parts of [
    ["examples", "content-sw-sample.cfg"],
    ["tests", "conf", "basic-check.cfg"],
  ]) {
    const candidate = join(confRoot, ...parts);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function runLocal(command, args) {
  return spawnSync(command[0], [...command.slice(1), ...args], {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function localBinaryVersion(command) {
  const result = runLocal(command, ["-v"]);
  if (result.status !== 0 || !matchesVersion(result.stdout, version)) return undefined;
  const smoke = smokeConfigPath();
  if (smoke) {
    const path = process.platform === "win32" ? wslPath(smoke) : smoke;
    const check = runLocal(command, ["-c", "-f", path]);
    if (check.status !== 0 || check.signal) return undefined;
  }
  return result.stdout.split(/\s+/)[2];
}

function dockerAvailable() {
  const dockerCmd = (
    process.env.HAPROXY_DOCKER_CMD ?? (process.platform === "win32" ? "wsl docker" : "docker")
  )
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const res = spawnSync(dockerCmd[0], [...dockerCmd.slice(1), "info"], {
    encoding: "utf-8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return res.status === 0;
}

function resolveCheckRuntime() {
  if (runtime === "docker") return { runtime };
  const builds = [
    resolve(
      process.env.HAPROXY_CONF_ROOT ?? join(extensionRoot, "..", "haproxy_git"),
      "haproxy-" + version,
      "haproxy",
    ),
    resolve(extensionRoot, "..", "haproxy-schema", "haproxy_schema", "bin", "haproxy-" + version),
  ];
  const candidates = process.env.HAPROXY_CMD
    ? [process.env.HAPROXY_CMD.trim().split(/\s+/)]
    : [
        ...builds
          .filter((file) => existsSync(file))
          .map((file) => (process.platform === "win32" ? ["wsl", wslPath(file)] : [file])),
        process.platform === "win32" ? ["wsl", "haproxy"] : ["haproxy"],
      ];
  for (const command of candidates) {
    const release = localBinaryVersion(command);
    if (release) return { runtime, command, release };
  }
  if (!process.env.HAPROXY_CMD && dockerAvailable()) return { runtime: "docker" };
  console.error(
    "No working HAProxy " + version + " binary for -c. Check HAPROXY_CMD or use Docker.",
  );
  process.exit(2);
}

const { runtime: checkRuntime, command, release } = resolveCheckRuntime();
const HAPROXY_DOCKER_IMAGE = process.env.HAPROXY_DOCKER_IMAGE ?? `haproxy:${version}-trixie`;
const HAPROXY_DOCKER_CMD =
  process.env.HAPROXY_DOCKER_CMD ?? (process.platform === "win32" ? "wsl docker" : "docker");
const confDir = resolve(positional[0] ?? defaultConfDir);
const reportPath = positional[1] ?? join(__dirname, `compare-haproxy-c-${version}-report.json`);

const ALERT_RE = /\[ALERT\]/i;
const SKIPPABLE_HAPROXY_FAILURE_RE =
  /unable to stat SSL|Couldn't open the ca-file|Couldn't open the crt-file|lua-load|lua_load|failed to load lua|Cannot load lua|error in Lua file|external-check|ext-check/i;
const DOCKER_INFRA_FAILURE_RE =
  /invalid volume specification|Cannot connect to the Docker daemon|error during connect|is the docker daemon running|docker: command not found/i;
const WSL_INFRA_FAILURE_RE =
  /Windows Subsystem for Linux.*no installed distributions|Sous-syst[eè]me Windows pour Linux.*aucune distribution|wsl\.exe --install|\bWsl\/E_ACCESSDENIED\b/i;

/** HAProxy upstream configs that intentionally exercise sample-expression validation. */
const SAMPLE_EXPRESSION_TEST_FILES = new Set([
  "test-acl-args.cfg",
  "test-sample-fetch-args.cfg",
  "test-sample-fetch-conv.cfg",
]);

/** Extension diagnostics excluded from matrix parity (stricter than haproxy -c by design). */
const MATRIX_EXCLUDED_DIAG_CODES = new Set([
  "deprecated-sample",
  "sample-unknown-fetch",
  "sample-syntax",
  "sample-fetch-args",
  "sample-unknown-converter",
  "sample-converter-cast",
  "sample-converter-args",
  "wrong-context",
]);

function isExcludedExtensionDiagnostic(diag) {
  return MATRIX_EXCLUDED_DIAG_CODES.has(diag.code ?? "");
}

function isInfrastructureFailure(haproxy) {
  if (haproxy.spawnError) {
    return true;
  }
  if (WSL_INFRA_FAILURE_RE.test(haproxy.raw)) {
    return true;
  }
  if (DOCKER_INFRA_FAILURE_RE.test(haproxy.raw)) {
    return true;
  }
  if (!haproxy.ok && haproxy.lines.length === 0 && !haproxy.raw.trim()) {
    return true;
  }
  return false;
}

function normalizeProcessOutput(raw) {
  return raw.replace(/\0/g, "").trim();
}

function extensionDiagnostics(filePath, content) {
  const doc = createDocument(content, "file://" + filePath);
  return computeDiagnostics(doc, schema, { languageData })
    .filter((d) => isExtensionSeverity(d.severity) && !isExcludedExtensionDiagnostic(d))
    .map((d) => ({
      line: d.range.start.line + 1,
      error: d.severity === DiagnosticSeverity.Error,
      code: d.code ?? "unknown",
      message: d.message,
    }));
}

function uniqueLines(diagnostics) {
  return [...new Set(diagnostics.map((d) => d.line))].sort((a, b) => a - b);
}

function interpretHaproxyCheck(status, raw, spawnError) {
  if (spawnError || status === null || status >= 128 || /\(_enter__\)/.test(raw)) {
    return { ok: false, lines: [], raw, spawnError: true };
  }
  if (/Configuration file has no error/i.test(raw)) {
    return { ok: true, lines: [], raw };
  }
  if (status === 0 && !ALERT_RE.test(raw)) {
    return { ok: true, lines: [], raw };
  }
  return { ok: false, lines: [...parseCheckOutput(raw).errors].sort((a, b) => a - b), raw };
}

function wslPath(winPath) {
  const drive = winPath[0].toLowerCase();
  return `/mnt/${drive}/${winPath.slice(3).replace(/\\/g, "/")}`;
}

function dockerMountPath(hostDir, dockerCmd) {
  if (process.platform !== "win32") {
    return hostDir;
  }
  if (dockerCmd[0]?.toLowerCase() === "wsl") {
    return wslPath(hostDir);
  }
  // Docker Desktop on Windows accepts forward slashes in volume sources.
  return hostDir.replace(/\\/g, "/");
}

function runHaproxyCheck(filePath) {
  if (checkRuntime === "docker") {
    const hostDir = dirname(resolve(filePath));
    const fileName = basename(filePath);
    const mountPath = "/work";
    const dockerCmd = HAPROXY_DOCKER_CMD.trim().split(/\s+/).filter(Boolean);
    const hostMountDir = dockerMountPath(hostDir, dockerCmd);
    const args = [
      "run",
      "--rm",
      "-v",
      `${hostMountDir}:${mountPath}:ro`,
      HAPROXY_DOCKER_IMAGE,
      "haproxy",
      "-c",
      "-f",
      `${mountPath}/${fileName}`,
    ];
    const res = spawnSync(dockerCmd[0], [...dockerCmd.slice(1), ...args], {
      encoding: "utf-8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const raw = normalizeProcessOutput(
      `${res.stdout ?? ""}${res.stderr ?? ""}${res.error?.message ?? ""}`,
    );
    return interpretHaproxyCheck(res.status, raw, Boolean(res.error));
  }

  const cfgPath = process.platform === "win32" ? wslPath(resolve(filePath)) : filePath;
  const res = runLocal(command, ["-c", "-f", cfgPath]);
  const raw = normalizeProcessOutput(
    `${res.stdout ?? ""}${res.stderr ?? ""}${res.error?.message ?? ""}`,
  );
  return interpretHaproxyCheck(res.status, raw, Boolean(res.error));
}

function recheck(content) {
  const dir = mkdtempSync(join(tmpdir(), "haproxy-parity-"));
  const file = join(dir, "check.cfg");
  try {
    writeFileSync(file, content, "utf8");
    const result = runHaproxyCheck(file);
    return { ...result, failed: isInfrastructureFailure(result) };
  } finally {
    if (existsSync(file)) unlinkSync(file);
    rmdirSync(dir);
  }
}

const files = collectCfgFiles(confDir);
if (files.length === 0) {
  console.error("No .cfg files under " + confDir);
  process.exit(2);
}
const report = [];

for (const file of files) {
  const content = readFileSync(file, "utf-8");
  const name = basename(file);
  const haproxy = runHaproxyCheck(file);
  const diagnostics = extensionDiagnostics(file, content);
  const errors = diagnostics.filter((d) => d.error);
  const extLines = uniqueLines(errors);
  const extDiagLines = uniqueLines(diagnostics);

  const entry = {
    file: name,
    haproxyOk: haproxy.ok,
    haproxyLines: haproxy.lines,
    extensionLines: extLines,
    extensionDiagnosticLines: extDiagLines,
    extensionCount: errors.length,
    diagnostics,
    runtime: release ?? HAPROXY_DOCKER_IMAGE,
    issues: [],
  };

  if (isInfrastructureFailure(haproxy)) {
    entry.issues.push({
      kind: "haproxy-runtime-unavailable",
      message: "HAProxy runtime failed before checking the config",
      haproxyRaw: haproxy.raw.slice(0, 500),
    });
    report.push(entry);
    break;
  }

  const { checks, unmatched, failure } = compareDiagnostics(content, haproxy, diagnostics, recheck);
  entry.rechecks = checks;
  if (failure) {
    entry.issues.push({
      kind: "haproxy-runtime-unavailable",
      message: "HAProxy failed during recheck",
      haproxyRaw: failure.raw.slice(0, 500),
    });
    report.push(entry);
    break;
  }
  if (unmatched.length) {
    entry.issues.push({
      kind: haproxy.ok ? "extension-only" : "extension-only-lines",
      message: "No matching HAProxy diagnostic on " + uniqueLines(unmatched).length + " line(s)",
      lines: uniqueLines(unmatched),
      diagnostics: unmatched,
    });
  }

  const sampleExpressionTest = SAMPLE_EXPRESSION_TEST_FILES.has(name);

  if (!haproxy.ok && !sampleExpressionTest) {
    const firstHa = haproxy.lines[0];
    const skippable = SKIPPABLE_HAPROXY_FAILURE_RE.test(haproxy.raw);
    if (firstHa && !extLines.includes(firstHa) && !skippable) {
      entry.issues.push({
        kind: "haproxy-missed",
        message: `haproxy first error line ${firstHa} has no extension error`,
        haproxyRaw: haproxy.raw.slice(0, 500),
      });
    }
  }

  if (!haproxy.ok && extLines.length === 0 && !sampleExpressionTest) {
    const skippable =
      SKIPPABLE_HAPROXY_FAILURE_RE.test(haproxy.raw) || isInfrastructureFailure(haproxy);
    if (!skippable) {
      entry.issues.push({
        kind: "no-extension-errors",
        message: "haproxy failed but extension reports no errors",
        haproxyRaw: haproxy.raw.slice(0, 500),
      });
    }
  }

  report.push(entry);
}

writeFileSync(reportPath, JSON.stringify(report, null, 2) + "\n", "utf-8");

const drift = report.filter((r) => r.issues.length > 0);
console.log(`Compared ${files.length} files under ${confDir}`);
console.log(`Version: ${version}`);
console.log(`Runtime: ${checkRuntime}`);
if (checkRuntime !== "docker") {
  console.log("HAProxy command:", command.join(" "), release);
}
console.log(`Drift: ${drift.length} file(s)`);
for (const r of drift) {
  console.log(`\n## ${r.file}`);
  for (const issue of r.issues) {
    console.log(`  [${issue.kind}] ${issue.message}`);
    if (issue.lines) {
      console.log(`    extension lines: ${issue.lines.join(", ")}`);
    }
    if (r.haproxyLines.length) {
      console.log(`    haproxy lines: ${r.haproxyLines.join(", ")}`);
    }
    if (issue.haproxyRaw) {
      const firstRawLine = issue.haproxyRaw.split("\n").find((l) => l.trim());
      console.log(
        `    haproxy: ${issue.haproxyRaw.split("\n").find((l) => l.includes("ALERT") || l.includes("parsing")) ?? firstRawLine ?? ""}`,
      );
    }
    if (issue.kind === "extension-only" || issue.kind === "extension-only-lines") {
      const shown = issue.diagnostics;
      for (const d of shown.slice(0, 8)) {
        console.log(`    L${d.line} [${d.code}] ${d.message}`);
      }
      if (shown.length > 8) {
        console.log(`    ... +${shown.length - 8} more`);
      }
    }
  }
}

const hasInfrastructureFailure = drift.some((r) =>
  r.issues.some((issue) => issue.kind === "haproxy-runtime-unavailable"),
);
process.exit(hasInfrastructureFailure ? 2 : drift.length > 0 ? 1 : 0);
