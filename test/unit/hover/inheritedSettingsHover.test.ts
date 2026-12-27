import { provideHover } from "../../../src/hover";
import { createDocument, updateDocument } from "../../helpers/document";
import { setMockWorkspaceFile } from "../../helpers/vscode";
import { buildWorkspace, setupWorkspaceSymbolIndexTests } from "../workspaceSymbolIndex/helpers";
import { bundles, hoverMarkdown, hoverText } from "./helpers";

function headerHover(document: ReturnType<typeof createDocument>, line = 0): string {
  const { languageData, schema } = bundles["3.4"];
  const hover = provideHover(document, { line, character: 1 } as never, languageData, schema);
  return hover ? hoverText(hover) : "";
}

describe("inherited settings hover", () => {
  setupWorkspaceSymbolIndexTests();

  it("shows implicit defaults from an unopened file and links to the declaration", async () => {
    const defaultsUri = "file:///repo/haproxy.d/defaults.cfg";
    const frontendUri = "file:///repo/haproxy.d/frontends/web.cfg";
    const config = "frontend web\n    bind :8080\n    timeout client 60s";
    setMockWorkspaceFile(
      defaultsUri,
      "defaults\n    mode http\n    timeout client 30s\n    timeout http-request 5s",
    );
    setMockWorkspaceFile(frontendUri, config);
    await buildWorkspace();

    const text = headerHover(createDocument(config, frontendUri));
    expect(text).toContain("mode http — [defaults, line 2 in ");
    expect(text).toContain("timeout http\\-request 5s — [defaults, line 4 in ");
    expect(text).not.toContain("timeout client");
    const link = text.match(/command:vscode\.open\?([^>]+)/)?.[1];
    if (!link) {
      throw new Error("Missing source link");
    }
    const opened = JSON.parse(decodeURIComponent(link)) as Array<{ fsPath?: string }>;
    expect(opened[0]?.fsPath?.replace(/\\/g, "/")).toContain("/repo/haproxy.d/defaults.cfg");
    expect(opened[1]).toEqual({
      selection: { start: { line: 1, character: 4 }, end: { line: 1, character: 4 } },
    });
  });

  it("follows named defaults chains across indexed extensionless files and refreshes on edits", async () => {
    const baseUri = "file:///repo/haproxy.d/default";
    const profileUri = "file:///repo/haproxy.d/defaults";
    const backendUri = "file:///repo/haproxy.d/backends/api";
    const config = "backend api from web";
    const backend = createDocument(config, backendUri);
    const include = ["**/haproxy.d/**/*"];
    setMockWorkspaceFile(baseUri, "defaults base\n    mode http\n    timeout connect 5s");
    setMockWorkspaceFile(profileUri, "defaults web from base\n    timeout server 30s");
    setMockWorkspaceFile(backendUri, config);
    await buildWorkspace(undefined, undefined, include);

    expect(headerHover(backend)).toContain("mode http — [defaults base, line 2 in ");
    expect(headerHover(backend)).toContain("timeout server 30s — [defaults web, line 2 in ");
    expect(headerHover(backend)).toContain("timeout connect 5s — [defaults base, line 3 in ");

    setMockWorkspaceFile(baseUri, "defaults base\n    mode http\n    timeout connect 10s");
    await buildWorkspace(undefined, undefined, include);
    expect(headerHover(backend)).toContain("timeout connect 10s");

    setMockWorkspaceFile(baseUri, "defaults base from web\n    mode http");
    await buildWorkspace(undefined, undefined, include);
    expect(headerHover(backend)).not.toContain("Inherited from defaults");
  });

  it("skips ambiguous workspace sources and preserves local defaults precedence", async () => {
    const backendUri = "file:///repo/haproxy.d/backends/api.cfg";
    const config = [
      "backend implicit",
      "backend explicit from shared",
      "backend incomplete from",
      "defaults local",
      "    mode tcp",
      "backend with-local-defaults",
    ].join("\n");
    const backend = createDocument(config, backendUri);
    setMockWorkspaceFile(backendUri, config);
    setMockWorkspaceFile(
      "file:///repo/haproxy.d/first.cfg",
      "defaults shared\n    mode http\ndefaults shared\n    mode tcp",
    );
    setMockWorkspaceFile("file:///repo/haproxy.d/second.cfg", "defaults shared\n    mode http");
    await buildWorkspace();

    expect(headerHover(backend, 0)).not.toContain("Inherited from defaults");
    expect(headerHover(backend, 1)).not.toContain("Inherited from defaults");
    expect(headerHover(backend, 2)).not.toContain("Inherited from defaults");
    expect(headerHover(backend, 5)).toContain("mode tcp — [defaults local, line 5]");
  });
  it("shows the closest declaration in a defaults chain and links to its source", () => {
    const config = [
      "defaults base",
      "    mode http",
      "    timeout client 30s",
      "    timeout connect 5s",
      "defaults web from base",
      "    timeout http-request 5s",
      "defaults public from web",
      "    timeout client 60s",
      "defaults unrelated",
      "    mode tcp",
      "frontend public from public",
      "    bind :8080",
    ].join("\n");

    const text = hoverMarkdown(config, 10, 11, "3.2");
    expect(text).toContain("Inherited from defaults");
    expect(text).toContain("mode http — [defaults base, line 2]");
    expect(text).toContain("timeout client 60s — [defaults public, line 8]");
    expect(text).toContain("timeout http\\-request 5s — [defaults web, line 6]");
    expect(text).not.toContain("timeout connect");
    expect(text).not.toContain("30s");
    const link = text.match(/command:vscode\.open\?([^>]+)/)?.[1];
    if (!link) {
      throw new Error("Missing source link");
    }
    const [, options] = JSON.parse(decodeURIComponent(link)) as [unknown, unknown];
    expect(options).toEqual({
      selection: { start: { line: 1, character: 4 }, end: { line: 1, character: 4 } },
    });

    const profileHover = hoverMarkdown(config, 10, 23, "3.2");
    expect(profileHover).toContain("Peek Definition");
    expect(profileHover).not.toContain("Inherited from defaults");
    expect(hoverMarkdown(config, 6, 2, "3.2")).toContain("mode http");
  });

  it("uses the nearest implicit defaults, filters by section, and refreshes after edits", () => {
    const config = [
      "defaults older",
      "    timeout server 90s",
      "defaults",
      "    mode http",
      "    timeout client 30s",
      "    timeout connect 5s",
      "backend api",
      "    mode tcp",
    ].join("\n");
    const document = createDocument(config);
    const { languageData, schema } = bundles["3.4"];
    const hover = () => {
      const result = provideHover(
        document,
        { line: 6, character: 1 } as never,
        languageData,
        schema,
      );
      return result ? hoverText(result) : "";
    };
    expect(hover()).toContain("timeout connect 5s — [defaults, line 6]");
    expect(hover()).not.toMatch(/mode|timeout client|timeout server/);

    updateDocument(document, config.replace("5s", "10s"));
    expect(hover()).toContain("timeout connect 10s");
    updateDocument(document, document.getText() + "\n    timeout connect 1s");
    expect(hover()).not.toContain("Inherited from defaults");
  });

  it("does not fall back to implicit defaults for unresolved explicit parents", () => {
    const config = [
      "defaults other",
      "    mode http",
      "frontend early from later",
      "defaults later",
      "    mode http",
      "defaults later",
      "    mode tcp",
      "frontend ambiguous from later",
      "frontend incomplete from",
    ].join("\n");
    for (const line of [2, 7, 8]) {
      expect(hoverMarkdown(config, line, 1, "3.4")).not.toContain("Inherited from defaults");
    }
  });

  it("skips inactive defaults and suppresses timeouts whose source depends on a condition", () => {
    const config = [
      "defaults base",
      "    mode http",
      "    timeout client 30s",
      ".if defined(EXTERNAL)",
      "    timeout client 60s",
      ".endif",
      ".if false",
      "defaults inactive",
      "    mode tcp",
      ".endif",
      "frontend web",
    ].join("\n");
    const text = hoverMarkdown(config, 10, 1, "3.4");
    expect(text).toContain("mode http");
    expect(text).not.toContain("timeout client");
  });

  it("only uses a conditional defaults section when it is known to be active", () => {
    const config = [
      "defaults base",
      "    mode http",
      ".if defined(EXTERNAL)",
      "defaults conditional",
      ".endif",
      "global",
      "frontend implicit",
      "frontend explicit from base",
    ].join("\n");

    expect(hoverMarkdown(config, 3, 10, "3.4")).not.toContain("Inherited from defaults");
    expect(hoverMarkdown(config, 5, 1, "3.4")).not.toContain("Inherited from defaults");
    expect(hoverMarkdown(config, 6, 1, "3.4")).not.toContain("Inherited from defaults");
    expect(hoverMarkdown(config, 7, 1, "3.4")).toContain("mode http");
  });
});
