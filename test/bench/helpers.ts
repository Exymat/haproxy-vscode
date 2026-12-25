import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) {
    return 0;
  }
  const idx = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(idx, sorted.length - 1))];
}

export function summarizeSamples(samplesMs: number[]): {
  count: number;
  mean: number;
  median: number;
  p95: number;
  min: number;
  max: number;
} {
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    count: sorted.length,
    mean: total / sorted.length,
    median: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    min: sorted[0] ?? 0,
    max: sorted[sorted.length - 1] ?? 0,
  };
}

export async function measureAsync(
  fn: () => void | Promise<void>,
  options: { warmup?: number; iterations?: number } = {},
): Promise<ReturnType<typeof summarizeSamples>> {
  const warmup = options.warmup ?? 3;
  const iterations = options.iterations ?? 20;
  for (let i = 0; i < warmup; i += 1) {
    await fn();
  }
  const samples: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    const start = performance.now();
    await fn();
    samples.push(performance.now() - start);
  }
  return summarizeSamples(samples);
}

export interface PerfReportEntry {
  name: string;
  unit: "ms";
  stats: ReturnType<typeof summarizeSamples>;
  metadata?: Record<string, unknown>;
}

export interface PerfReport {
  generatedAt: string;
  platform: string;
  nodeVersion: string;
  benchmarks: PerfReportEntry[];
}

export function writePerfReport(reportPath: string, benchmarks: PerfReportEntry[]): void {
  const report: PerfReport = {
    generatedAt: new Date().toISOString(),
    platform: process.platform,
    nodeVersion: process.version,
    benchmarks,
  };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`);
}

function resolveBenchFixturesDir(): string {
  const adjacent = join(__dirname, "fixtures");
  if (existsSync(join(adjacent, "manifest.json"))) {
    return adjacent;
  }
  const fromCompiledIntegration = join(__dirname, "..", "..", "..", "test", "bench", "fixtures");
  if (existsSync(join(fromCompiledIntegration, "manifest.json"))) {
    return fromCompiledIntegration;
  }
  throw new Error(`Bench fixtures not found (searched ${adjacent} and ${fromCompiledIntegration})`);
}

export function benchFixturePath(relativePath: string): string {
  return join(resolveBenchFixturesDir(), relativePath);
}

export function integrationFixturePath(relativePath: string): string {
  return join(__dirname, "..", "integration", "fixtures", relativePath);
}

export function readFixture(relativePath: string, from: "bench" | "integration" = "bench"): string {
  const filePath =
    from === "bench" ? benchFixturePath(relativePath) : integrationFixturePath(relativePath);
  return readFileSync(filePath, "utf-8");
}

export const extensionRoot = join(__dirname, "..", "..");

export const BENCH_FIXTURES = [
  { file: "sample.cfg", from: "integration" },
  { file: "diagnostics-long.cfg", from: "integration" },
  { file: "large-valid.cfg", from: "bench" },
  { file: "large-mixed.cfg", from: "bench" },
] as const;

export function findLineContaining(content: string, needle: string): number {
  const index = content.split(/\r?\n/).findIndex((line) => line.includes(needle));
  if (index < 0) {
    throw new Error(`Expected to find line containing "${needle}" in benchmark fixture`);
  }
  return index;
}

/** Override the extension line cap to exercise symbol providers on stress fixtures. */
export const BENCH_LARGE_MAX_LINES = 26_000;
