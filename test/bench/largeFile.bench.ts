import { test } from "vitest";
import { loadSchemaBundle } from "../helpers/schema";
import { readFixture, findLineContaining } from "./helpers";
import {
  createDocument,
  runDiagnostics,
  updateDocument,
  visibleDiagnostics,
  provideCompletionItems,
  provideHover,
  benchVscode,
} from "./generated/featureBundle";

const { schema, languageData } = loadSchemaBundle("3.4");
const content = readFixture("large-valid.cfg", "bench");
const line = findLineContaining(content, "balance ");
const limit = 8000;

test("visible diagnostics after edit: large-valid.cfg", async ({ bench, task }) => {
  // Alternate snapshots so timing excludes rebuilding the mock's 24,000 offsets.
  const snapshots = [content, content.replace("balance ", "balance (")].map((text) => {
    const document = createDocument(text);
    const editors = [
      { document, visibleRanges: [new benchVscode.Range(line, 0, line + 59, 0) as never] },
    ];
    return () => visibleDiagnostics(document, editors);
  });
  if (!snapshots[1]().length) throw new Error("Missing delimiter error");
  let next = 0;
  await bench(task.name, () => {
    snapshots[next]();
    next = 1 - next;
  }).run();
});

test("local completion: large-valid.cfg", async ({ bench, task }) => {
  const doc = createDocument(content);
  const position = new benchVscode.Position(line, 4) as never;
  const complete = () => provideCompletionItems(doc, position, languageData, schema, limit);
  if (!(await complete()).length) throw new Error("Missing local completion");
  await bench(task.name, async () => {
    await complete();
  }).run();
});

test("local hover: large-valid.cfg", async ({ bench, task }) => {
  const doc = createDocument(content);
  const position = new benchVscode.Position(line, 6) as never;
  const hover = () => provideHover(doc, position, languageData, schema, limit);
  if (!hover()) throw new Error("Missing local hover");
  await bench(task.name, () => {
    hover();
  }).run();
});

test("full diagnostics: insert and remove a line at the top of large-valid.cfg", async ({
  bench,
  task,
}) => {
  const doc = createDocument(content, "file:///insert.cfg");
  const compute = () =>
    runDiagnostics(doc, { schema, languageData }, { unusedSymbols: true, maxSymbolLines: 25000 });
  const expected = compute().length;
  let added = false;
  const moved = "# edit\n" + content;
  await bench(
    task.name,
    {
      beforeEach() {
        added = !added;
        updateDocument(doc, added ? moved : content);
      },
    },
    () => {
      if (compute().length !== expected)
        throw new Error("Unexpected diagnostics after shifting lines");
    },
  ).run({ time: 500, iterations: 10, warmupIterations: 2 });
});

test("distant section completion: 24000-line backend", async ({ bench, task }) => {
  const doc = createDocument("backend pool\n" + "    # padding\n".repeat(23998) + "    bal");
  const pos = new benchVscode.Position(23999, 7) as never;
  const complete = () => provideCompletionItems(doc, pos, languageData, schema, limit);
  if (!(await complete()).some((item) => item.label === "balance"))
    throw new Error("Missing backend directive");
  await bench(task.name, async () => {
    await complete();
  }).run();
});
