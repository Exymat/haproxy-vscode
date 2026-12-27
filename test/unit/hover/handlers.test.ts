import { afterEach, describe, expect, it, vi } from "vitest";

import * as directiveUtils from "../../../src/language/directiveUtils";
import { languageDataIndexFns } from "../../../src/language/languageDataIndexes";
import { tryActionHover } from "../../../src/hover/handlers/actionHover";
import { tryDirectiveHover } from "../../../src/hover/handlers/directiveHover";
import { tryExpressionHover } from "../../../src/hover/handlers/expressionHover";
import { tryLogFormatHover } from "../../../src/hover/handlers/logFormatHover";
import { tryOptionHover } from "../../../src/hover/handlers/optionHover";
import type { DocumentContextWithToken, HoverContext } from "../../../src/hover/types";
import { getLineSemanticContext } from "../../../src/parser/lineSemanticContext";
import {
  actionHoverContext,
  bundles,
  hoverText,
  logFormatHoverContext,
  optionHoverContext,
} from "./helpers";
import {
  loadSchemaBundle,
  SUPPORTED_VERSIONS,
  HAPEE_SCHEMA_VERSIONS,
  hapeeArtifactId,
} from "../../helpers/schema";
import { logFormatCompletionItems } from "../../../src/completion/helpers";
import { createDocument } from "../../helpers/document";
import { Range } from "../../helpers/vscode";

function ruleActionHoverContext(lineText: string, character: number): HoverContext {
  const doc = createDocument(`frontend web\n${lineText}`);
  const position = { line: 1, character } as never;
  const data = bundles["3.4"].languageData;
  const schema = bundles["3.4"].schema;
  const semantic = getLineSemanticContext(doc, position, schema, data);
  if (!semantic?.ctx.token) {
    throw new Error("ruleActionHoverContext requires a token at the cursor");
  }
  const ctx = semantic.ctx as DocumentContextWithToken;
  return {
    document: doc,
    position,
    data,
    schema,
    semantic,
    ctx,
    range: new Range(1, ctx.token.start, 1, ctx.token.end) as never,
    cursorOffset: character - ctx.token.start,
    tokenLower: ctx.token.text.toLowerCase(),
    analyzed: semantic.analyzed,
  };
}

describe("hover handlers", () => {
  it.each([...SUPPORTED_VERSIONS, ...HAPEE_SCHEMA_VERSIONS.map(hapeeArtifactId)])(
    "documents individual log-format variables in %s",
    (id) => {
      const { schema, languageData: data } = loadSchemaBundle(id);
      const aliases = data.groups.logformat_aliases;
      expect(aliases.map((entry) => entry.name).sort()).toEqual(
        Object.keys(schema.logformat_aliases ?? {}).sort(),
      );
      const items = logFormatCompletionItems(data, schema, "%", 1);
      const line = '    log-format "%ci:%cp %ST %tsc"';
      for (const [name, field] of [
        ["%ci", "client_ip"],
        ["%ST", "status_code"],
        ["%tsc", "termination_state"],
      ]) {
        const hover = tryLogFormatHover({
          ...logFormatHoverContext(line, line.indexOf(name) + 1),
          schema,
          data,
        });
        if (!hover) throw new Error(`Missing hover for ${name} in ${id}`);
        expect(hoverText(hover)).toContain(field);
        const item = items.find((entry) => entry.detail === name);
        expect(item?.documentation).toHaveProperty("value", expect.stringContaining(field));
      }
      expect(aliases.find((item) => item.name === "%tsc")?.description).not.toContain("client_ip");
    },
  );

  describe("option and action hover handlers", () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("tryOptionHover rejects invalid contexts", () => {
      expect(
        tryOptionHover(
          optionHoverContext("httplog", {
            kind: "directive",
          }),
        ),
      ).toBeNull();
      expect(
        tryOptionHover(
          optionHoverContext("httplog", {
            tokenIndex: 0,
            token: { text: "option", start: 4, end: 10 },
          }),
        ),
      ).toBeNull();
    });

    it("tryOptionHover returns null when neither group nor keyword docs exist", () => {
      vi.spyOn(directiveUtils, "getKeywordFromLanguage").mockReturnValue(undefined);
      expect(tryOptionHover(optionHoverContext("notreal"))).toBeNull();
    });

    it("tryOptionHover uses language keyword metadata", () => {
      const hover = tryOptionHover(optionHoverContext("httplog"));
      expect(hover).not.toBeNull();
      if (hover === null) {
        throw new Error("expected hover");
      }
      const text = hoverText(hover);
      expect(text).toContain("option httplog");
      expect(text).toContain("option httplog [ clf ]");
      expect(text).toContain("Enable logging of HTTP request");
      expect(text).toContain("Valid in sections:");
      expect(text).toContain("Valid in modes:");
      expect(text).toContain("[HAProxy documentation](");
    });

    it("tryOptionHover resolves no-option keywords", () => {
      vi.spyOn(directiveUtils, "getKeywordFromLanguage").mockImplementation((_data, keyword) => {
        if (keyword === "no option httplog") {
          return bundles["3.4"].languageData.keywords["option httplog"];
        }
        return undefined;
      });

      const hover = tryOptionHover(optionHoverContext("httplog"));
      expect(hover).not.toBeNull();
      if (hover === null) {
        throw new Error("expected hover");
      }
      expect(hoverText(hover)).toContain("Enable logging of HTTP request");
    });

    it("tryOptionHover uses group metadata when language lookup misses", () => {
      const data = structuredClone(bundles["3.4"].languageData);
      data.groups.options = [
        {
          name: "groupopt",
          description: "Group-only option docs.",
          docsUrl: "https://example.test/groupopt",
          rulesets: [],
          signature: "option groupopt",
        },
      ];
      vi.spyOn(directiveUtils, "getKeywordFromLanguage").mockReturnValue(undefined);

      const hover = tryOptionHover({
        ...optionHoverContext("groupopt"),
        data,
      });
      expect(hover).not.toBeNull();
      if (hover === null) {
        throw new Error("expected hover");
      }
      const text = hoverText(hover);
      expect(text).toContain("option groupopt");
      expect(text).toContain("Group-only option docs.");
      expect(text).toContain("https://example.test/groupopt");
    });

    it("tryOptionHover leaves description empty when no docs exist", () => {
      vi.spyOn(directiveUtils, "getKeywordFromLanguage").mockReturnValue({
        name: "option emptydesc",
        sections: [],
        signatures: ["option emptydesc"],
        arguments: [],
      } as never);

      const hover = tryOptionHover(optionHoverContext("emptydesc"));
      expect(hover).not.toBeNull();
      if (hover === null) {
        throw new Error("expected hover");
      }
      expect(hoverText(hover)).toBe("**option emptydesc**\n\n`option emptydesc`");
    });

    it("tryOptionHover falls back to schema option contexts and token text", () => {
      const bundle = bundles["3.4"];
      const schema = structuredClone(bundle.schema);
      schema.keyword_group_contexts = {
        ...schema.keyword_group_contexts,
        options: {
          ...schema.keyword_group_contexts?.options,
          customopt: ["tcp", "http"],
        },
      };
      vi.spyOn(directiveUtils, "getKeywordFromLanguage").mockReturnValue({
        name: "option customopt",
        description: "Custom option.",
        sections: ["defaults"],
        signatures: [],
        arguments: [],
      } as never);
      vi.spyOn(directiveUtils, "getKeywordFromSchema").mockReturnValue(undefined);

      const hover = tryOptionHover({
        ...optionHoverContext("customopt"),
        schema,
      });
      expect(hover).not.toBeNull();
      if (hover === null) {
        throw new Error("expected hover");
      }
      const text = hoverText(hover);
      expect(text).toContain("option customopt");
      expect(text).toContain("Custom option.");
      expect(text).toContain("**Valid in modes:** tcp, http");
    });

    it("tryActionHover documents actions with and without rulesets", () => {
      const denyHover = tryActionHover(actionHoverContext("deny"));
      expect(denyHover).not.toBeNull();
      if (denyHover === null) {
        throw new Error("expected hover");
      }
      const denyText = hoverText(denyHover);
      expect(denyText.toLowerCase()).toContain("deny");
      expect(denyText).toContain("immediately rejects");
      expect(denyText).toContain("**Rulesets:** http-request, http-response");

      const closeHover = tryActionHover(actionHoverContext("close"));
      expect(closeHover).not.toBeNull();
      if (closeHover === null) {
        throw new Error("expected hover");
      }
      expect(hoverText(closeHover)).not.toContain("**Rulesets:**");
    });

    it("tryActionHover scans later action groups and rejects unknown actions", () => {
      const attachHover = tryActionHover(actionHoverContext("attach-srv"));
      expect(attachHover).not.toBeNull();
      if (attachHover === null) {
        throw new Error("expected hover");
      }
      expect(hoverText(attachHover)).toContain("attach-srv");

      expect(tryActionHover(actionHoverContext("not-a-real-action"))).toBeNull();
    });

    it("tryActionHover resolves parenthesized action names", () => {
      const hover = tryActionHover(actionHoverContext("set-var-fmt(txn.bench_log)"));
      expect(hover).not.toBeNull();
      if (hover === null) {
        throw new Error("expected hover");
      }
      const text = hoverText(hover);
      expect(text).toContain("set-var-fmt");
      expect(text).toContain("variable");
      expect(text).not.toContain("Access control for Layer 7 requests");
    });

    it("tryExpressionHover rejects non-expression contexts", () => {
      expect(tryExpressionHover(optionHoverContext("httplog"))).toBeNull();
    });

    it("tryExpressionHover documents sample converters in expression context", () => {
      const hover = tryExpressionHover(
        optionHoverContext("lower", {
          kind: "expression-converter",
          tokenIndex: 2,
        }),
      );
      expect(hover).not.toBeNull();
      if (hover === null) {
        throw new Error("expected hover");
      }
      expect(hoverText(hover).toLowerCase()).toContain("lower");
    });

    it("tryExpressionHover documents sample fetches on rule action arguments", () => {
      const hover = tryExpressionHover(
        optionHoverContext("req.hdr(host)", {
          kind: "http-request",
          tokenIndex: 2,
        }),
      );
      expect(hover).not.toBeNull();
      if (hover === null) {
        throw new Error("expected hover");
      }
      expect(hoverText(hover).toLowerCase()).toContain("req.hdr");
    });

    it("tryExpressionHover documents sample fetches in generic argument contexts", () => {
      const hover = tryExpressionHover(
        optionHoverContext("req.hdr(host)", {
          kind: "directive-argument",
          tokenIndex: 2,
        }),
      );
      expect(hover).not.toBeNull();
      if (hover === null) {
        throw new Error("expected hover");
      }
      expect(hoverText(hover).toLowerCase()).toContain("req.hdr");
    });

    it("tryExpressionHover ignores dash-prefixed tokens when resolving sample fetches", () => {
      expect(
        tryExpressionHover(
          optionHoverContext("-m", {
            kind: "http-request",
            tokenIndex: 3,
          }),
        ),
      ).toBeNull();
    });

    it("tryExpressionHover does not treat ambiguous action tokens as sample fetches", () => {
      const origFindIndexedGroupItem = languageDataIndexFns.findIndexedGroupItem;
      vi.spyOn(languageDataIndexFns, "findIndexedGroupItem").mockImplementation(
        (data, group, name) => {
          const lower = name.toLowerCase();
          if (
            lower === "ambiguous" &&
            (group === "sample_fetches" || group === "http_request_actions")
          ) {
            return {
              name: "ambiguous",
              signature: "ambiguous",
              description: "ambiguous",
              rulesets: [],
              docsUrl: "",
              examples: [],
            };
          }
          return origFindIndexedGroupItem(data, group, name);
        },
      );
      expect(
        tryExpressionHover(
          optionHoverContext("ambiguous", {
            kind: "http-request",
            tokenIndex: 1,
          }),
        ),
      ).toBeNull();
    });

    it("tryDirectiveHover yields to expression hover on sample fetches in rule actions", () => {
      const line = "  http-request set-src req.hdr(X-Forwarded-For)";
      const hc = ruleActionHoverContext(line, line.indexOf("req.hdr") + 3);
      expect(tryExpressionHover(hc)).not.toBeNull();
      expect(tryDirectiveHover(hc)).toBeNull();
    });

    it("tryLogFormatHover documents aliases, flags, and rejects unknown items", () => {
      const aliasLine = '    log-format "%{+Q}o %ci"';
      const aliasHover = tryLogFormatHover(
        logFormatHoverContext(aliasLine, aliasLine.indexOf("ci") + 1),
      );
      expect(aliasHover).not.toBeNull();
      if (aliasHover === null) {
        throw new Error("expected alias hover");
      }
      expect(hoverText(aliasHover)).toContain("%ci");

      const origFindIndexedGroupItem = languageDataIndexFns.findIndexedGroupItem;
      const aliasSpy = vi
        .spyOn(languageDataIndexFns, "findIndexedGroupItem")
        .mockImplementation((data, group, name) => {
          if (group === "logformat_aliases") {
            return undefined;
          }
          return origFindIndexedGroupItem(data, group, name);
        });
      const schemaAliasHover = tryLogFormatHover(
        logFormatHoverContext(aliasLine, aliasLine.indexOf("ci") + 1),
      );
      expect(schemaAliasHover).not.toBeNull();
      if (schemaAliasHover === null) {
        throw new Error("expected schema alias hover");
      }
      expect(hoverText(schemaAliasHover)).toContain("client_ip");
      aliasSpy.mockRestore();

      const flagLine = '    log-format "%{+Q}"';
      const flagHover = tryLogFormatHover(logFormatHoverContext(flagLine, flagLine.indexOf("Q")));
      expect(flagHover).not.toBeNull();
      if (flagHover === null) {
        throw new Error("expected flag hover");
      }
      expect(hoverText(flagHover)).toContain("Q");

      const unknownLine = '    log-format "%zz"';
      expect(
        tryLogFormatHover(logFormatHoverContext(unknownLine, unknownLine.indexOf("zz"))),
      ).toBeNull();

      const outsideLine = "    mode http";
      expect(tryLogFormatHover(logFormatHoverContext(outsideLine, 8))).toBeNull();

      const gapLine = '    log-format "%o  ci"';
      expect(
        tryLogFormatHover(logFormatHoverContext(gapLine, gapLine.indexOf("%o  ") + 3)),
      ).toBeNull();

      const plusLine = '    log-format "%{+Q}"';
      expect(tryLogFormatHover(logFormatHoverContext(plusLine, plusLine.indexOf("+")))).toBeNull();

      const exprLine = '    log-format "%[src]"';
      expect(
        tryLogFormatHover(logFormatHoverContext(exprLine, exprLine.indexOf("src"))),
      ).toBeNull();

      const quoteLine = '    log-format "%ci"';
      expect(
        tryLogFormatHover(logFormatHoverContext(quoteLine, quoteLine.indexOf('"'))),
      ).toBeNull();

      const minusFlagLine = '    log-format "%{-E}"';
      const minusFlagHover = tryLogFormatHover(
        logFormatHoverContext(minusFlagLine, minusFlagLine.indexOf("E")),
      );
      expect(minusFlagHover).not.toBeNull();

      vi.spyOn(languageDataIndexFns, "findIndexedGroupItem").mockImplementation(
        (data, group, name) => {
          if (group === "logformat_flags") {
            return undefined;
          }
          return origFindIndexedGroupItem(data, group, name);
        },
      );
      const noDocFlagLine = '    log-format "%{+Q}"';
      expect(
        tryLogFormatHover(logFormatHoverContext(noDocFlagLine, noDocFlagLine.indexOf("Q"))),
      ).toBeNull();
    });

    it("covers directive hover argument fallback behavior", () => {
      const noArgDescHover = tryDirectiveHover(
        optionHoverContext("http_auth", {
          kind: "directive-argument",
          tokenIndex: 1,
          line: {
            line: 1,
            section: "defaults",
            tokens: [
              { text: "notakeyword", start: 4, end: 15 },
              { text: "http_auth", start: 16, end: 25 },
            ],
            isSectionHeader: false,
            anonymousDefaults: false,
          },
          token: { text: "http_auth", start: 16, end: 25 },
          lineText: "    notakeyword http_auth",
        }),
      );
      expect(noArgDescHover).not.toBeNull();
      if (noArgDescHover === null) {
        throw new Error("expected hover");
      }
      expect(hoverText(noArgDescHover)).toContain("http_auth");
    });

    it("does not document the directive for tokens after if/unless", () => {
      const hover = tryDirectiveHover(
        optionHoverContext("HTTP", {
          kind: "directive-argument",
          tokenIndex: 3,
          line: {
            line: 1,
            section: "frontend",
            tokens: [
              { text: "use_backend", start: 4, end: 15 },
              { text: "static", start: 16, end: 22 },
              { text: "if", start: 23, end: 25 },
              { text: "HTTP", start: 26, end: 30 },
            ],
            isSectionHeader: false,
            anonymousDefaults: false,
          },
          token: { text: "HTTP", start: 26, end: 30 },
          lineText: "    use_backend static if HTTP",
        }),
      );
      expect(hover).not.toBeNull();
      if (hover === null) {
        throw new Error("expected hover");
      }
      const text = hoverText(hover);
      expect(text).toContain("req.proto_http");
      expect(text).not.toContain("Switch to a specific backend");
    });
  });
});
