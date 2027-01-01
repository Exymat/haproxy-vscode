import { describe, test } from "vitest";

import {
  clearParseCache,
  benchVscode,
  createDocument as createDocumentImpl,
  provideCompletionItems as provideCompletionItemsImpl,
  provideSignatureHelp as provideSignatureHelpImpl,
} from "./generated/featureBundle";
import { loadSchemaBundle } from "../helpers/schema";
import { findLineContaining, readFixture } from "./helpers";

// Copied once so timed iterations do not read Vite export getters.
const provideCompletionItems = provideCompletionItemsImpl;
const provideSignatureHelp = provideSignatureHelpImpl;
const createDocument = createDocumentImpl;
const { Position } = benchVscode;

const bundle = loadSchemaBundle("3.2");
const largeContent = readFixture("large-valid.cfg", "bench");
const largeBackendLine = findLineContaining(largeContent, "balance ");

interface CompletionCase {
  name: string;
  content: string;
  line: number;
  character: number;
}

const completionCases: CompletionCase[] = [
  {
    name: "defaults directives",
    content: "defaults\n    ",
    line: 1,
    character: 4,
  },
  {
    name: "http-request action",
    content: "frontend web\n    http-request ",
    line: 1,
    character: "    http-request ".length,
  },
  {
    name: "section header",
    content: "",
    line: 0,
    character: 0,
  },
  {
    name: "large-valid.cfg backend directive",
    content: largeContent,
    line: largeBackendLine,
    character: 4,
  },
  {
    name: "log-format alias prefix",
    content: 'defaults\n    log-format "%c',
    line: 1,
    character: '    log-format "%c'.length,
  },
  {
    name: "log-format flag prefix",
    content: 'defaults\n    log-format "%{+',
    line: 1,
    character: '    log-format "%{+'.length,
  },
];

describe("completion", () => {
  test("signature help: errorfile path", async ({ bench }) => {
    const line = "    errorfile 400 ";
    const doc = createDocument(`defaults\n${line}`);
    const position = new Position(1, line.length) as never;
    const help = () =>
      provideSignatureHelp(doc, position, bundle.schema, bundle.languageData, 4000);
    if (!help()?.signatures.length) throw new Error("Missing errorfile signature");
    await bench("signature help: errorfile path", () => {
      help();
    }).run();
  });

  for (const testCase of completionCases) {
    for (const state of ["cold", "warm"]) {
      test(`completion ${state}: ${testCase.name}`, async ({ bench, task }) => {
        const name = task.name;
        let doc = createDocument(testCase.content);
        const position = new Position(testCase.line, testCase.character) as never;
        const complete = () =>
          provideCompletionItems(doc, position, bundle.languageData, bundle.schema);
        const items = await complete();
        if (!items?.length) throw new Error(`No suggestions for ${name}`);
        await bench(
          name,
          {
            beforeEach() {
              if (state === "cold") {
                clearParseCache();
                doc = createDocument(testCase.content);
              }
            },
          },
          async () => {
            await complete();
          },
        ).run();
      });
    }
  }
});
