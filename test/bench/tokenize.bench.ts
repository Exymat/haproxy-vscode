import type { StateStack } from "vscode-textmate";
import { beforeAll, describe, test } from "vitest";

import { createHaproxyGrammar } from "../helpers/highlight";
import { BENCH_FIXTURES, readFixture } from "./helpers";

describe("tokenization", () => {
  let grammar: Awaited<ReturnType<typeof createHaproxyGrammar>>;
  beforeAll(async () => {
    grammar = await createHaproxyGrammar();
  });

  for (const fixture of BENCH_FIXTURES) {
    const lines = readFixture(fixture.file, fixture.from).split(/\r?\n/);
    const lineCount = lines.length;

    test(`tokenize ${fixture.file} (${lineCount} lines)`, async ({ bench }) => {
      await bench(`tokenize ${fixture.file} (${lineCount} lines)`, () => {
        let stack: StateStack | null = null;
        for (const line of lines) {
          stack = grammar.tokenizeLine(line, stack).ruleStack;
        }
      }).run({ iterations: 16, warmupIterations: 2 });
    });
  }
});
