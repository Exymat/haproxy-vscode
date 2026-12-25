import { describe, test } from "vitest";

import {
  clearParseCache,
  benchVscode,
  createDocument as createDocumentImpl,
  provideHover as provideHoverImpl,
} from "./generated/featureBundle";
import { loadSchemaBundle } from "../helpers/schema";

const provideHover = provideHoverImpl;
const createDocument = createDocumentImpl;
const { Position } = benchVscode;

const bundle = loadSchemaBundle("3.2");

interface HoverCase {
  name: string;
  content: string;
  line: number;
  character: number;
}

const inlineConditionLine = "    http-request set-header Host unless { req.hdr(Host) -m found }";

const hoverCases: HoverCase[] = [
  {
    name: "directive (balance)",
    content: "defaults\n    balance roundrobin",
    line: 1,
    character: 6,
  },
  {
    name: "option (httplog)",
    content: "defaults\n    option httplog",
    line: 1,
    character: 11,
  },
  {
    name: "action (deny)",
    content: "frontend web\n    http-request deny",
    line: 1,
    character: "    http-request deny".indexOf("deny"),
  },
  {
    name: "expression (req.hdr)",
    content: "frontend web\n    http-request set-header X-Test %[req.hdr(host)]",
    line: 1,
    character: "    http-request set-header X-Test %[req.hdr(host)]".indexOf("req.hdr") + 2,
  },
  {
    name: "log-format alias (ci)",
    content: 'defaults\n    log-format "%{+Q}o %ci"',
    line: 1,
    character: '    log-format "%{+Q}o %ci"'.indexOf("ci") + 1,
  },
  {
    name: "log-format flag (Q)",
    content: 'defaults\n    log-format "%{+Q}"',
    line: 1,
    character: '    log-format "%{+Q}"'.indexOf("Q"),
  },
  {
    name: "inline condition fetch (req.hdr)",
    content: `frontend web\n${inlineConditionLine}`,
    line: 1,
    character: inlineConditionLine.indexOf("req.hdr") + 2,
  },
  {
    name: "inline condition ACL match (found)",
    content: `frontend web\n${inlineConditionLine}`,
    line: 1,
    character: inlineConditionLine.indexOf("found") + 1,
  },
];

describe("hover", () => {
  for (const testCase of hoverCases) {
    for (const state of ["cold", "warm"]) {
      test(`hover ${state}: ${testCase.name}`, async ({ bench, task }) => {
        const name = task.name;
        let doc = createDocument(testCase.content);
        const position = new Position(testCase.line, testCase.character) as never;
        const hover = () => provideHover(doc, position, bundle.languageData, bundle.schema);
        if (!hover()) throw new Error(`Missing result for ${name}`);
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
          () => {
            hover();
          },
        ).run();
      });
    }
  }
});
