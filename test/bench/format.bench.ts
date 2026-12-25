import { describe, test } from "vitest";

import { formatConfig as formatConfigImpl } from "./generated/featureBundle";
import { formatOptionsWithSchema } from "../helpers/formatOptions";
import { BENCH_FIXTURES, readFixture } from "./helpers";

const formatConfig = formatConfigImpl;

const formatOptions = formatOptionsWithSchema("3.2");

describe("format", () => {
  for (const fixture of BENCH_FIXTURES) {
    const content = readFixture(fixture.file, fixture.from);
    const lineCount = content.split(/\r?\n/).length;

    test(`format: ${fixture.file} (${lineCount} lines)`, async ({ bench }) => {
      await bench(`format: ${fixture.file} (${lineCount} lines)`, () => {
        formatConfig(content, formatOptions);
      }).run();
    });
  }

  const messyContent = readFixture("messy-format.cfg", "integration");
  const messyLines = messyContent.split(/\r?\n/).length;

  test(`format: messy-format.cfg (${messyLines} lines)`, async ({ bench }) => {
    await bench(`format: messy-format.cfg (${messyLines} lines)`, () => {
      formatConfig(messyContent, formatOptions);
    }).run();
  });
});
