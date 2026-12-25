import { ok } from "node:assert/strict";
import { describe, test } from "vitest";

import { parseOptionsWithSchema as parseOptionsWithSchemaImpl } from "../helpers/formatOptions";
import {
  buildSymbolIndex as buildSymbolIndexImpl,
  createDocument as createDocumentImpl,
  findSiteAtPosition as findSiteAtPositionImpl,
  getSymbolIndex as getSymbolIndexImpl,
  parseDocument as parseDocumentImpl,
  updateDocument as updateDocumentImpl,
} from "./generated/featureBundle";
import { loadSchemaBundle } from "../helpers/schema";
import {
  BENCH_LARGE_MAX_LINES as BENCH_LARGE_MAX_LINES_IMPL,
  findLineContaining,
  readFixture,
} from "./helpers";

const parseDocument = parseDocumentImpl;
const parseOptionsWithSchema = parseOptionsWithSchemaImpl;
const buildSymbolIndex = buildSymbolIndexImpl;
const findSiteAtPosition = findSiteAtPositionImpl;
const getSymbolIndex = getSymbolIndexImpl;
const createDocument = createDocumentImpl;
const updateDocument = updateDocumentImpl;
const BENCH_LARGE_MAX_LINES = BENCH_LARGE_MAX_LINES_IMPL;

const bundle = loadSchemaBundle("3.2");
const largeContent = readFixture("large-valid.cfg", "bench");
const largeDoc = createDocument(largeContent);
const largeDefaultBackendLine = findLineContaining(largeContent, "default_backend bench_api_0000");
const largeDefaultBackendCharacter = largeContent
  .split(/\r?\n/)
  [largeDefaultBackendLine].indexOf("bench_api_0000");

describe("symbolIndex", () => {
  test("buildSymbolIndex cold: large-valid.cfg", async ({ bench }) => {
    const options = parseOptionsWithSchema();
    await bench("buildSymbolIndex cold: large-valid.cfg", () => {
      const parsed = parseDocument(createDocument(largeContent), options);
      buildSymbolIndex(parsed, bundle.schema);
    }).run({ iterations: 24, warmupIterations: 2 });
  });

  test("getSymbolIndex warm lookup: large-valid.cfg", async ({ bench }) => {
    await bench("getSymbolIndex warm lookup: large-valid.cfg", () => {
      getSymbolIndex(largeDoc, bundle.schema, BENCH_LARGE_MAX_LINES);
    }).run({ warmupIterations: 2 });
  });

  test("findSiteAtPosition warm: large-valid.cfg", async ({ bench }) => {
    await bench("findSiteAtPosition warm: large-valid.cfg", () => {
      const index = getSymbolIndex(largeDoc, bundle.schema, BENCH_LARGE_MAX_LINES);
      if (index) {
        findSiteAtPosition(index, {
          line: largeDefaultBackendLine,
          character: largeDefaultBackendCharacter,
        } as never);
      }
    }).run({ warmupIterations: 2 });
  });

  test("incremental reuse: single-line edit", async ({ bench }) => {
    const editedContent = largeContent.replace("maxconn 200000", "maxconn 200001");
    ok(editedContent !== largeContent, "Expected maxconn directive in the benchmark fixture");

    const doc = createDocument(largeContent);
    const index = getSymbolIndex(doc, bundle.schema, BENCH_LARGE_MAX_LINES);
    ok(index, "Expected a cached symbol index before the edit");

    let nextContent = editedContent;
    await bench(
      "incremental reuse: single-line edit",
      {
        // The mock rebuilds its line offsets on each update. Time the index refresh alone.
        beforeEach() {
          updateDocument(doc, nextContent);
          nextContent = nextContent === editedContent ? largeContent : editedContent;
        },
      },
      () => {
        const updatedIndex = getSymbolIndex(doc, bundle.schema, BENCH_LARGE_MAX_LINES);
        ok(updatedIndex === index, "Expected the edit to reuse the cached symbol index");
      },
    ).run();
  });
});
