import { describe, expect, it, vi } from "vitest";
import * as vscode from "vscode";

import { CODE_ACTION_RULES, provideHaproxyCodeActions } from "../../../src/diagnostics/codeActions";
import {
  provideMissingAclStubCodeActions,
  provideUnusedAclCodeActions,
} from "../../../src/diagnostics/codeActions/aclFixes";
import { provideCloseDelimiterCodeActions } from "../../../src/diagnostics/codeActions/closeDelimiters";
import * as delimiterDiagnostics from "../../../src/diagnostics/delimiterDiagnostics";
import { closestNames, editDistance } from "../../../src/diagnostics/codeActions/editDistance";
import {
  deleteLineRange,
  haproxyDiagnosticCode,
  leadingIndent,
} from "../../../src/diagnostics/codeActions/helpers";
import { provideRequiredOptionFixes } from "../../../src/diagnostics/codeActions/requiredOption";
import { provideModeHttpCodeActions } from "../../../src/diagnostics/codeActions/modeHttp";
import { provideSpellingCodeActions } from "../../../src/diagnostics/codeActions/spelling";
import {
  provideDeprecatedFlagCodeActions,
  provideExperimentalFlagCodeActions,
} from "../../../src/diagnostics/codeActions/versioned/exposeFlags";
import {
  provideEmptyArgumentCodeActions,
  provideUnusedExperimentalFlagCodeActions,
} from "../../../src/diagnostics/codeActions/versioned/rejectedLeftovers";
import { provideRemovedKeywordCodeActions } from "../../../src/diagnostics/codeActions/versioned/removedKeywords";
import type { CodeActionProvideContext } from "../../../src/diagnostics/codeActions/types";
import { makeDiagnostic } from "../../../src/diagnostics/diagnosticUtils";
import { createDocument } from "../../helpers/document";
import { loadSchemaBundle } from "../../helpers/schema";

interface RecordedEdit {
  range: vscode.Range;
  newText: string;
}

interface RecordedInsert {
  position: vscode.Position;
  newText: string;
}

function diagnostic(
  line: number,
  start: number,
  end: number,
  message: string,
  code: string,
): vscode.Diagnostic {
  return makeDiagnostic(
    new vscode.Range(line, start, line, end),
    message,
    vscode.DiagnosticSeverity.Error,
    code,
  );
}

function contextFor(
  content: string,
  diagnostics: vscode.Diagnostic[],
  version?: string,
): CodeActionProvideContext {
  const document = createDocument(content);
  if (!version) {
    return {
      document,
      context: { diagnostics, only: undefined, triggerKind: 1 },
      maxSymbolLines: 4000,
    };
  }
  const bundle = loadSchemaBundle(version);
  return {
    document,
    context: { diagnostics, only: undefined, triggerKind: 1 },
    schema: bundle.schema,
    languageData: bundle.languageData,
    maxSymbolLines: 4000,
  };
}

function recordedEdits(action: vscode.CodeAction | undefined): RecordedEdit[] {
  return (action?.edit as unknown as { edits: RecordedEdit[] } | undefined)?.edits ?? [];
}

function recordedInserts(action: vscode.CodeAction | undefined): RecordedInsert[] {
  return (
    (action?.edit as unknown as { insertions: RecordedInsert[] } | undefined)?.insertions ?? []
  );
}

function applyAction(content: string, action: vscode.CodeAction | undefined): string {
  const lines = content.split("\n");
  const edits = [...recordedEdits(action)].sort((left, right) => {
    if (left.range.start.line !== right.range.start.line) {
      return right.range.start.line - left.range.start.line;
    }
    return right.range.start.character - left.range.start.character;
  });
  for (const edit of edits) {
    const startLine = edit.range.start.line;
    const endLine = edit.range.end.line;
    const startText = lines[startLine] ?? "";
    const endText = lines[endLine] ?? "";
    const replacement =
      startText.slice(0, edit.range.start.character) +
      edit.newText +
      endText.slice(edit.range.end.character);
    lines.splice(startLine, endLine - startLine + 1, ...replacement.split("\n"));
  }
  const inserts = [...recordedInserts(action)].sort((left, right) => {
    if (left.position.line !== right.position.line) {
      return right.position.line - left.position.line;
    }
    return right.position.character - left.position.character;
  });
  for (const insert of inserts) {
    const line = lines[insert.position.line] ?? "";
    const next =
      line.slice(0, insert.position.character) +
      insert.newText +
      line.slice(insert.position.character);
    lines.splice(insert.position.line, 1, ...next.split("\n"));
  }
  return lines.join("\n");
}

function actionByTitle(actions: vscode.CodeAction[], title: string): vscode.CodeAction | undefined {
  return actions.find((action) => action.title === title);
}

describe("code action helpers", () => {
  it("ignores diagnostics from another source and missing codes", () => {
    const other = diagnostic(0, 0, 1, "x", "unknown-keyword");
    other.source = "other";
    expect(haproxyDiagnosticCode(other)).toBeNull();

    const missing = diagnostic(0, 0, 1, "x", "unknown-keyword");
    missing.code = undefined;
    expect(haproxyDiagnosticCode(missing)).toBeNull();
  });

  it("deletes a trailing line and a single-line document", () => {
    const trailing = createDocument("frontend web\n    acl allowed always_true");
    expect(deleteLineRange(trailing, 1)).toEqual(
      new vscode.Range(0, "frontend web".length, 1, "    acl allowed always_true".length),
    );

    const only = createDocument("acl allowed always_true");
    expect(deleteLineRange(only, 0)).toEqual(new vscode.Range(0, 0, 0, 23));
    expect(leadingIndent("    acl")).toBe("    ");
    expect(leadingIndent("acl")).toBe("");
  });
});

describe("edit distance helpers", () => {
  it("covers identity, empty strings, and closest-name filters", () => {
    expect(editDistance("same", "same")).toBe(0);
    expect(editDistance("", "abc")).toBe(3);
    expect(editDistance("abc", "")).toBe(3);
    expect(editDistance("kitten", "sitting")).toBe(3);

    expect(
      closestNames("use-backend", ["", "use-backend", "USE_BACKEND", "use_backend", "bind"], 3),
    ).toEqual(["USE_BACKEND"]);
    expect(closestNames("zzzz", ["bind", "mode", "timeout"])).toEqual([]);
    expect(closestNames("mod", ["mode", "mods", "mood", "moan"], 2)).toHaveLength(2);
  });
});

describe("code action registry branches", () => {
  it("skips schema-only and versioned rules when no schema is loaded", () => {
    const ctx = contextFor("frontend web\n    use-backend api", [
      diagnostic(
        1,
        4,
        15,
        "Unknown keyword 'use-backend' in section 'frontend'",
        "unknown-keyword",
      ),
      diagnostic(1, 16, 18, "Argument number 3 is empty", "empty-argument"),
    ]);
    const actions = provideHaproxyCodeActions(ctx);
    expect(actionByTitle(actions, "Replace 'use-backend' with 'use_backend'")).toBeUndefined();
    expect(actionByTitle(actions, "Remove empty argument")).toBeUndefined();
    expect(actions.some((action) => action.title.startsWith("Ignore HAProxy diagnostic"))).toBe(
      true,
    );
  });

  it("skips diagnostics that have no code", () => {
    const withoutCode = diagnostic(1, 4, 15, "missing code", "unknown-keyword");
    withoutCode.code = undefined;
    const ctx = contextFor("frontend web\n    use-backend api", [withoutCode], "3.4");
    expect(provideHaproxyCodeActions(ctx)).toEqual([]);
  });

  it("returns no collision fixes when the proxy rule is invoked without a schema", () => {
    const rule = CODE_ACTION_RULES.find((entry) => entry.id === "proxy-name-collision");
    expect(rule).toBeDefined();
    const ctx = contextFor("frontend web\nbackend web", [
      diagnostic(0, 9, 12, "collision", "proxy-name-collision"),
    ]);
    expect(rule?.provide(ctx)).toEqual([]);
  });
});

describe("removed keyword quick fixes", () => {
  it("rewrites remaining timeout aliases, tune.chksize, and bind process", () => {
    const timeouts = [
      ["contimeout", "timeout connect"],
      ["srvtimeout", "timeout server"],
    ] as const;
    for (const [keyword, replacement] of timeouts) {
      const content = `defaults\n    ${keyword} 5s`;
      const actions = provideRemovedKeywordCodeActions(
        contextFor(content, [
          diagnostic(1, 4, 4 + keyword.length, `${keyword} removed`, "removed-keyword"),
        ]),
      );
      expect(applyAction(content, actions[0])).toBe(`defaults\n    ${replacement} 5s`);
    }

    const tune = "global\n    tune.chksize 16384";
    const tuneActions = provideRemovedKeywordCodeActions(
      contextFor(tune, [diagnostic(1, 4, 16, "tune.chksize removed", "removed-keyword")]),
    );
    expect(applyAction(tune, tuneActions[0])).toBe("global\n    tune.bufsize 16384");

    const bind = "frontend web\n    bind :80 process 1";
    const bindActions = provideRemovedKeywordCodeActions(
      contextFor(bind, [diagnostic(1, 14, 21, "bind process removed", "removed-keyword")]),
    );
    expect(applyAction(bind, bindActions[0])).toBe("frontend web\n    bind :80 thread 1");
  });

  it("skips unmatched, empty, bind-without-process, unknown, and duplicate diagnostics", () => {
    expect(
      provideRemovedKeywordCodeActions(
        contextFor("defaults\n    clitimeout 5s", [
          diagnostic(1, 4, 14, "other", "unknown-keyword"),
        ]),
      ),
    ).toEqual([]);

    expect(
      provideRemovedKeywordCodeActions(
        contextFor("defaults\n", [diagnostic(1, 0, 0, "empty", "removed-keyword")]),
      ),
    ).toEqual([]);

    expect(
      provideRemovedKeywordCodeActions(
        contextFor("frontend web\n    bind :80", [
          diagnostic(1, 4, 8, "bind removed", "removed-keyword"),
        ]),
      ),
    ).toEqual([]);

    expect(
      provideRemovedKeywordCodeActions(
        contextFor("global\n    nbproc 2", [
          diagnostic(1, 4, 10, "nbproc removed", "removed-keyword"),
        ]),
      ),
    ).toEqual([]);

    const duplicate = diagnostic(1, 4, 14, "clitimeout removed", "removed-keyword");
    expect(
      provideRemovedKeywordCodeActions(
        contextFor("defaults\n    clitimeout 5s", [duplicate, duplicate]),
      ),
    ).toHaveLength(1);
  });
});

describe("expose flag quick fixes", () => {
  it("inserts flags when global is missing or appears after the diagnostic", () => {
    const noGlobal = "frontend web\n    bind :80";
    const noGlobalActions = provideExperimentalFlagCodeActions(
      contextFor(noGlobal, [
        diagnostic(1, 4, 8, "experimental", "experimental-keyword"),
        diagnostic(1, 4, 8, "experimental again", "experimental-keyword"),
      ]),
    );
    expect(applyAction(noGlobal, noGlobalActions[0])).toBe(
      "global\n    expose-experimental-directives\n\nfrontend web\n    bind :80",
    );

    const lateGlobal = "frontend web\n    bind :80\nglobal\n    daemon";
    const lateActions = provideExperimentalFlagCodeActions(
      contextFor(lateGlobal, [diagnostic(1, 4, 8, "experimental", "experimental-keyword")]),
    );
    expect(
      applyAction(lateGlobal, lateActions[0]).startsWith("global\n    expose-experimental"),
    ).toBe(true);
  });

  it("skips unrelated diagnostics and documents that already expose the flag", () => {
    expect(
      provideExperimentalFlagCodeActions(
        contextFor("global\n    daemon", [diagnostic(1, 4, 10, "other", "unknown-keyword")]),
      ),
    ).toEqual([]);

    expect(
      provideExperimentalFlagCodeActions(
        contextFor("global\n    expose-experimental-directives\nfrontend web\n    bind :80", [
          diagnostic(3, 4, 8, "experimental", "experimental-keyword"),
        ]),
      ),
    ).toEqual([]);
  });

  it("still offers the experimental flag quick fix when the flag is outside global", () => {
    const content =
      "frontend web\n    expose-experimental-directives\n    bind :80\n    http-request normalize-uri";
    const bundle = loadSchemaBundle("3.4");
    const document = createDocument(content);
    const diagnostics = [
      diagnostic(3, 17, 30, "'normalize-uri' is experimental", "experimental-keyword"),
    ];
    const actions = provideExperimentalFlagCodeActions({
      document,
      context: { diagnostics, only: undefined, triggerKind: 1 },
      schema: bundle.schema,
      languageData: bundle.languageData,
      maxSymbolLines: 4000,
    });
    expect(actions.map((action) => action.title)).toContain(
      "Insert 'expose-experimental-directives' in global",
    );
  });

  it("still offers an experimental flag quick fix when the flag is only inactive", () => {
    const content = [
      "global",
      "    .if FALSE",
      "    expose-experimental-directives",
      "    .endif",
      "frontend web",
      "    bind :80",
      "    http-request normalize-uri",
    ].join("\n");
    expect(
      provideExperimentalFlagCodeActions(
        contextFor(
          content,
          [diagnostic(6, 17, 30, "'normalize-uri' is experimental", "experimental-keyword")],
          "3.4",
        ),
      ),
    ).toHaveLength(1);
  });

  it("inserts expose-deprecated-directives for program sections", () => {
    const content = "global\n    daemon\nprogram checker";
    const actions = provideDeprecatedFlagCodeActions(
      contextFor(content, [
        diagnostic(2, 0, 7, "program deprecated", "deprecated-program-section"),
      ]),
    );
    expect(applyAction(content, actions[0])).toContain(
      "global\n    expose-deprecated-directives\n    daemon",
    );
  });
});

describe("rejected leftover quick fixes", () => {
  it("deletes empty arguments with surrounding spaces", () => {
    const emptyLeading = '"" path';
    const emptyActions = provideEmptyArgumentCodeActions(
      contextFor(emptyLeading, [diagnostic(0, 0, 2, "empty", "empty-argument")]),
    );
    expect(applyAction(emptyLeading, emptyActions[0])).toBe("path");

    const emptyTrailing = 'acl ok path ""';
    const emptyTrailingActions = provideEmptyArgumentCodeActions(
      contextFor(emptyTrailing, [diagnostic(0, 12, 14, "empty", "empty-argument")]),
    );
    expect(applyAction(emptyTrailing, emptyTrailingActions[0])).toBe("acl ok path");

    const emptyBare = 'path""';
    const emptyBareActions = provideEmptyArgumentCodeActions(
      contextFor(emptyBare, [diagnostic(0, 4, 6, "empty", "empty-argument")]),
    );
    expect(applyAction(emptyBare, emptyBareActions[0])).toBe("path");

    expect(
      provideEmptyArgumentCodeActions(
        contextFor(emptyBare, [diagnostic(0, 4, 6, "other", "unknown-keyword")]),
      ),
    ).toEqual([]);
  });

  it("removes an unused experimental flag and skips mismatched lines", () => {
    const content = "global\n    expose-experimental-directives\n    daemon";
    const actions = provideUnusedExperimentalFlagCodeActions(
      contextFor(content, [diagnostic(1, 4, 35, "unused flag", "unused-experimental-directives")]),
    );
    expect(applyAction(content, actions[0])).toBe("global\n    daemon");

    expect(
      provideUnusedExperimentalFlagCodeActions(
        contextFor(content, [diagnostic(1, 4, 35, "other", "unknown-keyword")]),
      ),
    ).toEqual([]);

    expect(
      provideUnusedExperimentalFlagCodeActions(
        contextFor("global\n    daemon", [
          diagnostic(1, 4, 10, "unused flag", "unused-experimental-directives"),
        ]),
      ),
    ).toEqual([]);
  });
});

describe("ACL, delimiter, mode, and spelling branches", () => {
  it("stubs a missing ACL before the next section and skips invalid cases", () => {
    const content = "frontend web\n    http-request deny if allowed\nbackend api";
    const ctx = contextFor(
      content,
      [
        diagnostic(
          1,
          26,
          33,
          "Acl 'allowed' is referenced but not defined in this file",
          "missing-reference",
        ),
        diagnostic(
          1,
          26,
          33,
          "Acl 'allowed' is referenced but not defined in this file",
          "missing-reference",
        ),
        diagnostic(
          1,
          4,
          16,
          "Proxy section 'api' is referenced but not defined in this file",
          "missing-reference",
        ),
        diagnostic(1, 4, 8, "other", "unknown-keyword"),
      ],
      "3.4",
    );
    const actions = provideMissingAclStubCodeActions(ctx);
    expect(actions).toHaveLength(1);
    expect(applyAction(content, actions[0])).toContain("acl allowed always_true\nbackend api");

    expect(
      provideMissingAclStubCodeActions(contextFor(content, [...ctx.context.diagnostics])),
    ).toEqual([]);

    const unindented = "http-request deny if allowed";
    const unindentedActions = provideMissingAclStubCodeActions(
      contextFor(
        unindented,
        [
          diagnostic(
            0,
            22,
            29,
            "Acl 'allowed' is referenced but not defined in this file",
            "missing-reference",
          ),
        ],
        "3.4",
      ),
    );
    expect(recordedInserts(unindentedActions[0])[0]?.newText).toContain(
      "    acl allowed always_true",
    );
  });

  it("deletes unused ACL lines and skips duplicates", () => {
    const content = "frontend web\n    acl allowed always_true";
    const unused = diagnostic(1, 0, 28, "unused", "unused-acl");
    const actions = provideUnusedAclCodeActions(
      contextFor(content, [unused, unused, diagnostic(1, 0, 8, "other", "unknown-keyword")]),
    );
    expect(actions).toHaveLength(1);
    expect(applyAction(content, actions[0])).toBe("frontend web");
  });

  it("skips stale, unrelated and legacy cookie fixes", () => {
    const missing = diagnostic(1, 13, 21, "requires a mode", "missing-required-option");
    const ctx = contextFor(
      "backend b\n  server s 127.0.0.1:80",
      [missing, diagnostic(1, 2, 8, "other", "unknown-keyword")],
      "3.4",
    );
    expect(provideRequiredOptionFixes(ctx)).toEqual([]);
    expect(provideRequiredOptionFixes({ ...ctx, schema: undefined })).toEqual([]);
  });

  it("closes delimiters before comments and skips empty closer cases", () => {
    const commented = "frontend web\n    acl host hdr(host# note";
    const start = commented.split("\n")[1]?.indexOf("(") ?? -1;
    const unclosed = diagnostic(1, start, start + 1, "missing closing ')'", "delimiter-unclosed");
    const actions = provideCloseDelimiterCodeActions(
      contextFor(commented, [unclosed, unclosed, diagnostic(1, 4, 7, "other", "unknown-keyword")]),
    );
    expect(applyAction(commented, actions[0])).toBe("frontend web\n    acl host hdr(host)# note");

    expect(
      provideCloseDelimiterCodeActions(
        contextFor("frontend web\n    acl host hdr(host)", [
          diagnostic(1, 18, 19, "missing closing ')'", "delimiter-unclosed"),
        ]),
      ),
    ).toEqual([]);

    const quoted = 'frontend web\n    log "stdout';
    const quoteActions = provideCloseDelimiterCodeActions(
      contextFor(quoted, [diagnostic(1, 8, 9, "missing closing '\"'", "delimiter-unclosed")]),
    );
    expect(applyAction(quoted, quoteActions[0])).toBe('frontend web\n    log "stdout"');

    const scan = vi.spyOn(delimiterDiagnostics, "validateLineDelimiters").mockReturnValue([
      {
        start: 18,
        end: 19,
        message: "unclosed delimiter",
        code: "delimiter-unclosed",
        source: "haproxy",
      },
    ]);
    expect(
      provideCloseDelimiterCodeActions(
        contextFor("frontend web\n    acl host hdr(host", [
          diagnostic(1, 18, 19, "unclosed delimiter", "delimiter-unclosed"),
        ]),
      ),
    ).toEqual([]);
    scan.mockRestore();
  });

  it("changes the active mode line instead of an inactive one", () => {
    const content = [
      "backend api",
      "    .if FALSE",
      "    mode tcp",
      "    .endif",
      "    mode tcp",
      "    http-request deny",
    ].join("\n");
    const [action] = provideModeHttpCodeActions(
      contextFor(
        content,
        [
          diagnostic(
            5,
            4,
            16,
            "'http-request' is not supported in mode 'tcp' (allowed in: http)",
            "wrong-context",
          ),
        ],
        "3.4",
      ),
    );
    expect(recordedEdits(action)[0]?.range.start.line).toBe(4);
  });

  it("inserts a missing ACL stub after an inactive section header", () => {
    const content = [
      "frontend web",
      "    bind :80",
      "    http-request deny if missingacl",
      ".if FALSE",
      "backend hidden",
      ".endif",
      "    timeout client 1s",
    ].join("\n");
    const [action] = provideMissingAclStubCodeActions(
      contextFor(
        content,
        [
          diagnostic(
            2,
            25,
            35,
            "Acl 'missingacl' is referenced but not defined in this file",
            "missing-reference",
          ),
        ],
        "3.4",
      ),
    );
    expect(recordedInserts(action)[0]?.position.line).toBe(6);
  });

  it("offers a frontend spelling fix after an inactive backend header", () => {
    const content = [
      "frontend web",
      "    bind :80",
      ".if FALSE",
      "backend hidden",
      ".endif",
      "    bindx :81",
    ].join("\n");
    const actions = provideSpellingCodeActions(
      contextFor(
        content,
        [diagnostic(5, 4, 9, "Unknown keyword 'bindx' in section 'frontend'", "unknown-keyword")],
        "3.4",
      ),
    );
    expect(actions.some((action) => action.title.includes("'bind'"))).toBe(true);
  });

  it("does not replace mode log for a server that permits logging", () => {
    const content = "backend logs\n    mode log\n    server s1 tcp@127.0.0.1:1514";
    const warning = diagnostic(
      2,
      4,
      10,
      "'server' is not supported in mode 'log' (allowed in: http, log, tcp)",
      "wrong-context",
    );
    expect(provideModeHttpCodeActions(contextFor(content, [warning], "3.4"))).toEqual([]);
  });

  it("rewrites or skips mode http fixes for remaining branches", () => {
    expect(
      provideModeHttpCodeActions(
        contextFor("frontend web\n    http-request deny", [
          diagnostic(
            1,
            4,
            16,
            "'http-request' is not supported in mode 'tcp' (allowed in: http)",
            "wrong-context",
          ),
        ]),
      ),
    ).toEqual([]);

    const tcp = "frontend web\n    mode tcp\n    http-request deny";
    const tcpActions = provideModeHttpCodeActions(
      contextFor(
        tcp,
        [
          diagnostic(
            2,
            4,
            16,
            "'http-request' is not supported in mode 'tcp' (allowed in: http)",
            "wrong-context",
          ),
          diagnostic(
            2,
            4,
            16,
            "'http-request' is not supported in mode 'tcp' (allowed in: http)",
            "wrong-context",
          ),
        ],
        "3.4",
      ),
    );
    expect(applyAction(tcp, actionByTitle(tcpActions, "Change mode to http"))).toBe(
      "frontend web\n    mode http\n    http-request deny",
    );

    const nextSection = "frontend web\n    http-request deny\nbackend api\n    mode tcp";
    const nextSectionActions = provideModeHttpCodeActions(
      contextFor(
        nextSection,
        [
          diagnostic(
            1,
            4,
            16,
            "'http-request' is not supported in mode 'tcp' (allowed in: http)",
            "wrong-context",
          ),
        ],
        "3.4",
      ),
    );
    expect(applyAction(nextSection, actionByTitle(nextSectionActions, "Insert 'mode http'"))).toBe(
      "frontend web\n    mode http\n    http-request deny\nbackend api\n    mode tcp",
    );

    expect(
      provideModeHttpCodeActions(
        contextFor(
          "frontend web\n    mode http\n    http-request deny",
          [
            diagnostic(
              2,
              4,
              16,
              "'http-request' is not supported in mode 'tcp' (allowed in: http)",
              "wrong-context",
            ),
          ],
          "3.4",
        ),
      ),
    ).toEqual([]);

    expect(
      provideModeHttpCodeActions(
        contextFor(
          "frontend web\n    mode\n    http-request deny",
          [
            diagnostic(
              2,
              4,
              16,
              "'http-request' is not supported in mode 'tcp' (allowed in: http)",
              "wrong-context",
            ),
          ],
          "3.4",
        ),
      ).map((action) => action.title),
    ).toEqual(["Change mode to http"]);

    expect(
      provideModeHttpCodeActions(
        contextFor(
          "frontend web\n    http-request deny",
          [
            diagnostic(1, 4, 16, "not supported", "wrong-context"),
            diagnostic(
              1,
              4,
              16,
              "'http-request' is not supported in mode 'http' (allowed in: tcp)",
              "wrong-context",
            ),
            diagnostic(
              1,
              4,
              16,
              "'http-request' is not supported in mode 'tcp' (allowed in: http)",
              "unknown-keyword",
            ),
          ],
          "3.4",
        ),
      ),
    ).toEqual([]);

    expect(
      provideModeHttpCodeActions(
        contextFor(
          "    http-request deny",
          [
            diagnostic(
              0,
              4,
              16,
              "'http-request' is not supported in mode 'tcp' (allowed in: http)",
              "wrong-context",
            ),
          ],
          "3.4",
        ),
      ),
    ).toEqual([]);
  });

  it("suggests spellings for remaining diagnostic kinds and skip paths", () => {
    expect(
      provideSpellingCodeActions(
        contextFor("frontend web\n    use-backend api", [
          diagnostic(1, 4, 15, "Unknown keyword 'use-backend'", "unknown-keyword"),
        ]),
      ),
    ).toEqual([]);

    const timeout = "frontend web\n    timeout clien 5s";
    const timeoutStart = timeout.split("\n")[1]?.indexOf("clien") ?? -1;
    const timeoutActions = provideSpellingCodeActions(
      contextFor(
        timeout,
        [
          diagnostic(
            1,
            timeoutStart,
            timeoutStart + 5,
            "Unknown timeout subcommand 'clien' in section 'frontend'",
            "unknown-keyword",
          ),
        ],
        "3.4",
      ),
    );
    expect(timeoutActions.some((action) => action.title.includes("client"))).toBe(true);

    const outside = "use-backend api";
    const outsideActions = provideSpellingCodeActions(
      contextFor(
        outside,
        [diagnostic(0, 0, 11, "Unknown keyword 'use-backend'", "unknown-keyword")],
        "3.4",
      ),
    );
    expect(outsideActions.some((action) => action.title.includes("use_backend"))).toBe(true);

    const actionLine = "frontend web\n    http-request denx";
    const actionStart = actionLine.split("\n")[1]?.indexOf("denx") ?? -1;
    const actionDiag = diagnostic(
      1,
      actionStart,
      actionStart + 4,
      "Unknown action",
      "unknown-action",
    );
    const actionActions = provideSpellingCodeActions(contextFor(actionLine, [actionDiag], "3.4"));
    expect(actionActions.some((action) => action.title.includes("deny"))).toBe(true);

    const missingLine = contextFor(
      actionLine,
      [diagnostic(9, 0, 4, "Unknown action", "unknown-action")],
      "3.4",
    );
    missingLine.document.getText = (range?: vscode.Range) => {
      if (range?.start.line === 9) {
        return "denx";
      }
      return range
        ? missingLine.document
            .lineAt(range.start.line)
            .text.slice(range.start.character, range.end.character)
        : actionLine;
    };
    expect(provideSpellingCodeActions(missingLine)).toEqual([]);

    expect(
      provideSpellingCodeActions(
        contextFor(
          "frontend web\n    bind :80",
          [diagnostic(1, 4, 8, "Unknown action", "unknown-action")],
          "3.4",
        ),
      ),
    ).toEqual([]);

    const fetchLine = "frontend web\n    acl ok pat /";
    const fetchStart = fetchLine.split("\n")[1]?.indexOf("pat") ?? -1;
    expect(
      provideSpellingCodeActions(
        contextFor(
          fetchLine,
          [diagnostic(1, fetchStart, fetchStart + 3, "unknown fetch", "sample-unknown-fetch")],
          "3.4",
        ),
      ).some((action) => action.title.includes("path")),
    ).toBe(true);

    const convLine = "frontend web\n    http-request set-path lowe";
    const convStart = convLine.split("\n")[1]?.indexOf("lowe") ?? -1;
    expect(
      provideSpellingCodeActions(
        contextFor(
          convLine,
          [
            diagnostic(
              1,
              convStart,
              convStart + 4,
              "unknown converter",
              "sample-unknown-converter",
            ),
          ],
          "3.4",
        ),
      ).some((action) => action.title.includes("lower")),
    ).toBe(true);

    provideSpellingCodeActions(
      contextFor(
        "frontend web\n    http-request use-service statx",
        [diagnostic(1, 28, 33, "Unknown service", "unknown-service")],
        "3.4",
      ),
    );

    const typed = diagnostic(1, 4, 15, "Unknown keyword 'use-backend'", "unknown-keyword");
    expect(
      provideSpellingCodeActions(
        contextFor(
          "frontend web\n    use-backend api",
          [
            typed,
            typed,
            diagnostic(1, 4, 4, "empty", "unknown-keyword"),
            diagnostic(1, 4, 8, "other", "wrong-context"),
            diagnostic(1, 4, 8, "zzzz", "unknown-keyword"),
          ],
          "3.4",
        ),
      ).length,
    ).toBeGreaterThan(0);
  });
});
