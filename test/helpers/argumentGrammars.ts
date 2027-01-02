import type { ArgumentGrammarNode, HaproxySchema } from "../../src/schema/types";
import { loadSchemaBundle } from "./schema";

export const PRODUCTION_GRAMMARS: Record<string, ArgumentGrammarNode> = {
  "http-check send": {
    type: "repeat",
    min: 0,
    item: {
      type: "choice",
      branches: [
        {
          type: "sequence",
          items: [
            { type: "literal", text: "meth" },
            { type: "value", name: "method", value_kind: "generic", role: "http-method" },
          ],
        },
        {
          type: "sequence",
          items: [
            { type: "literal", text: "uri" },
            { type: "value", name: "uri", value_kind: "generic", role: "uri" },
          ],
        },
        {
          type: "sequence",
          items: [
            { type: "literal", text: "uri-lf" },
            { type: "value", name: "fmt", value_kind: "log-format" },
          ],
        },
        {
          type: "sequence",
          items: [
            { type: "literal", text: "ver" },
            { type: "value", name: "version", value_kind: "generic" },
          ],
        },
        {
          type: "sequence",
          items: [
            { type: "literal", text: "hdr" },
            { type: "value", name: "name", value_kind: "header-name" },
            { type: "value", name: "fmt", value_kind: "log-format" },
          ],
        },
        {
          type: "sequence",
          items: [
            { type: "literal", text: "body" },
            { type: "value", name: "body", value_kind: "generic" },
          ],
        },
        {
          type: "sequence",
          items: [
            { type: "literal", text: "body-lf" },
            { type: "value", name: "fmt", value_kind: "log-format" },
          ],
        },
        {
          type: "sequence",
          items: [
            { type: "literal", text: "comment" },
            { type: "value", name: "msg", value_kind: "generic" },
          ],
        },
      ],
    },
  },
  "http-check expect": {
    type: "unordered",
    items: [
      {
        type: "repeat",
        min: 0,
        item: {
          type: "choice",
          branches: [
            {
              type: "sequence",
              items: [
                { type: "literal", text: "min-recv" },
                { type: "value", name: "count", value_kind: "integer", role: "min-recv" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "comment" },
                { type: "value", name: "msg", value_kind: "generic" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "ok-status" },
                { type: "value", name: "status", value_kind: "generic", role: "ok-status" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "error-status" },
                { type: "value", name: "status", value_kind: "generic", role: "error-status" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "tout-status" },
                { type: "value", name: "status", value_kind: "generic", role: "tout-status" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "on-success" },
                { type: "value", name: "fmt", value_kind: "log-format" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "on-error" },
                { type: "value", name: "fmt", value_kind: "log-format" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "status-code" },
                { type: "value", name: "expr", value_kind: "sample-expression" },
              ],
            },
          ],
        },
      },
      {
        type: "sequence",
        items: [
          { type: "optional", item: { type: "literal", text: "!" } },
          {
            type: "choice",
            branches: [
              {
                type: "sequence",
                items: [
                  { type: "literal", text: "status" },
                  { type: "value", name: "pattern", value_kind: "generic", role: "status-list" },
                ],
              },
              {
                type: "sequence",
                items: [
                  { type: "literal", text: "rstatus" },
                  { type: "value", name: "pattern", value_kind: "regex" },
                ],
              },
              {
                type: "sequence",
                items: [
                  { type: "literal", text: "string" },
                  { type: "value", name: "pattern", value_kind: "generic" },
                ],
              },
              {
                type: "sequence",
                items: [
                  { type: "literal", text: "rstring" },
                  { type: "value", name: "pattern", value_kind: "regex" },
                ],
              },
              {
                type: "sequence",
                items: [
                  { type: "literal", text: "string-lf" },
                  { type: "value", name: "pattern", value_kind: "log-format" },
                ],
              },
              hdrMatcher("hdr"),
              hdrMatcher("fhdr"),
              {
                type: "sequence",
                items: [{ type: "literal", text: "custom" }],
              },
            ],
          },
        ],
      },
      {
        type: "repeat",
        min: 0,
        item: {
          type: "choice",
          branches: [
            {
              type: "sequence",
              items: [
                { type: "literal", text: "min-recv" },
                { type: "value", name: "count", value_kind: "integer", role: "min-recv" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "comment" },
                { type: "value", name: "msg", value_kind: "generic" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "ok-status" },
                { type: "value", name: "status", value_kind: "generic", role: "ok-status" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "error-status" },
                { type: "value", name: "status", value_kind: "generic", role: "error-status" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "tout-status" },
                { type: "value", name: "status", value_kind: "generic", role: "tout-status" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "on-success" },
                { type: "value", name: "fmt", value_kind: "log-format" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "on-error" },
                { type: "value", name: "fmt", value_kind: "log-format" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "status-code" },
                { type: "value", name: "expr", value_kind: "sample-expression" },
              ],
            },
          ],
        },
      },
    ],
  },
};

function hdrMatcher(keyword: string): ArgumentGrammarNode {
  const matchMethod: ArgumentGrammarNode = {
    type: "optional",
    item: {
      type: "sequence",
      items: [
        { type: "literal", text: "-m" },
        { type: "value", name: "method", value_kind: "generic", role: "hdr-match" },
      ],
    },
  };
  return {
    type: "sequence",
    items: [
      { type: "literal", text: keyword },
      {
        type: "choice",
        branches: [
          {
            type: "sequence",
            items: [
              { type: "literal", text: "name" },
              matchMethod,
              { type: "value", name: "name", value_kind: "generic", role: "header-name" },
            ],
          },
          {
            type: "sequence",
            items: [
              { type: "literal", text: "name-lf" },
              matchMethod,
              { type: "value", name: "name", value_kind: "log-format" },
            ],
          },
        ],
      },
      {
        type: "optional",
        item: {
          type: "choice",
          branches: [
            {
              type: "sequence",
              items: [
                { type: "literal", text: "value" },
                matchMethod,
                { type: "value", name: "value", value_kind: "generic" },
              ],
            },
            {
              type: "sequence",
              items: [
                { type: "literal", text: "value-lf" },
                matchMethod,
                { type: "value", name: "value", value_kind: "log-format" },
              ],
            },
          ],
        },
      },
    ],
  };
}

export function schemaWithGrammars(
  grammars: Record<string, ArgumentGrammarNode> = PRODUCTION_GRAMMARS,
): HaproxySchema {
  const schema = structuredClone(loadSchemaBundle("3.4").schema);
  schema.validation_rules.argument_grammars = grammars;
  return schema;
}

export function backendCheck(line: string): string {
  return `backend b\n  option httpchk\n  ${line}`;
}
