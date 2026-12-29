#!/usr/bin/env node
/** Capture the README examples in a disposable VS Code profile. */
import { downloadAndUnzipVSCode } from "@vscode/test-electron";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { _electron as electron } from "playwright";
import { encodeGif } from "./lib/screenshot-gif.mjs";

const root = resolve(import.meta.dirname, "..");
const version = "1.151.1";
const profile = {
  "workbench.colorTheme": "Default Dark Modern",
  "workbench.startupEditor": "none",
  "workbench.tips.enabled": false,
  "workbench.activityBar.location": "hidden",
  "workbench.editor.showTabs": "none",
  "workbench.secondarySideBar.defaultVisibility": "hidden",
  "workbench.reduceMotion": "on",
  "breadcrumbs.enabled": false,
  "window.commandCenter": false,
  "window.menuBarVisibility": "hidden",
  "update.mode": "none",
  "extensions.autoCheckUpdates": false,
  "extensions.autoUpdate": false,
  "telemetry.telemetryLevel": "off",
  "chat.disableAIFeatures": true,
  "editor.minimap.enabled": false,
  "editor.stickyScroll.enabled": false,
  "editor.fontFamily": "Consolas, 'Liberation Mono', monospace",
  "editor.fontSize": 17,
  "editor.lineHeight": 26,
  "editor.padding.top": 16,
  "editor.lineNumbersMinChars": 3,
  "editor.cursorBlinking": "solid",
  "editor.renderLineHighlight": "none",
  // Keep the References view's own matches, without delayed highlights from the previous cursor.
  "editor.occurrencesHighlight": "off",
  "editor.hideCursorInOverviewRuler": true,
  "editor.overviewRulerBorder": false,
  "editor.overviewRulerLanes": 0,
  "editor.scrollbar.vertical": "hidden",
  "editor.hover.delay": 150,
  "editor.hover.above": false,
  "editor.hover.sticky": false,
  "editor.suggestSelection": "first",
  "editor.quickSuggestions": { other: "off" },
  "editor.suggestOnTriggerCharacters": false,
  "editor.lightbulb.enabled": "off",
  "editor.formatOnSave": false,
  "files.associations": { "*.cfg": "haproxy" },
  "haproxy.version": "3.2",
  "haproxy.edition": "community",
  // Only these two examples form one configuration.
  "haproxy.workspaceSymbols.include": ["**/navigation.cfg", "**/backends.cfg"],
};

const editor = (page) => page.locator(".part.editor .monaco-editor[data-uri^='file:']").first();
const versionItem = (page) =>
  page.locator(".statusbar-item").filter({ hasText: "HAProxy 3.2" }).first();
const shortcut = process.platform === "darwin" ? "Meta" : "Control";

async function reset(page) {
  await page.mouse.move(0, 0);
  await page.keyboard.press("Escape");
  const bar = page.locator(".part.sidebar");
  if (await bar.isVisible()) {
    await page.keyboard.press(shortcut + "+B");
    await bar.waitFor({ state: "hidden" });
  }
}

async function openFixture(page, name) {
  await page.keyboard.press(shortcut + "+P");
  const picker = page.locator(".quick-input-widget");
  await picker.locator("input").fill(name);
  await picker.locator(".monaco-list-row.focused").filter({ hasText: name }).waitFor();
  await page.keyboard.press("Enter");
  await picker.waitFor({ state: "hidden" });
  await page
    .locator(`.part.editor .monaco-editor[data-uri$="/${name}"] .view-line`)
    .first()
    .waitFor();
  await versionItem(page).waitFor({ timeout: 20000 });
}

// Measure a real glyph even when syntax coloring splits the text across spans.
// Using Find here leaves selection and match decorations in the screenshot.
async function pointAt(page, text, click = false) {
  const line = editor(page).locator(".view-line").filter({ hasText: text }).first();
  const { x, y } = await line.evaluate((el, needle) => {
    const start = el.textContent.replaceAll("\u00a0", " ").indexOf(needle);
    if (start < 0) throw new Error("Missing token: " + needle);
    let index = start + Math.floor(needle.length / 2);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (index < node.length) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const box = range.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      }
      index -= node.length;
    }
    throw new Error("No glyph for " + needle);
  }, text);
  if (click) {
    await page.mouse.click(x, y);
    await page.mouse.move(0, 0);
  } else {
    await page.mouse.move(x, y);
  }
}

// Frame the code and the actual widget, leaving room below its shadow.
async function frame(page, { widget, height, side = false, width = 680 } = {}) {
  const box = await editor(page).boundingBox();
  const last = editor(page).locator(".view-line").last();
  const line = await last.boundingBox();
  const pop = await widget?.boundingBox();
  const x = side ? 0 : box.x;
  const right = Math.max(x + width, pop ? pop.x + pop.width + 18 : 0);
  const bottom = Math.max(line.y + line.height, pop ? pop.y + pop.height : 0) + 18;
  // Exclude the overview ruler while keeping the whole popup inside the frame.
  const edge = box.x + box.width - 6;
  if (
    pop &&
    (pop.x < x ||
      pop.x + pop.width > edge ||
      pop.y < box.y ||
      pop.y + pop.height > box.y + box.height)
  ) {
    throw new Error("Widget exceeds editor bounds");
  }
  return page.screenshot({
    animations: "disabled",
    clip: { x, y: box.y, width: Math.min(right, edge) - x, height: height ?? bottom - box.y },
  });
}

// A cold window can show the status item before the editor has switched grammars
// or the workspace index has finished. Reissue the request if it arrived too early.
async function showHover(page, target, expected) {
  const widget = page.locator(".monaco-hover:visible").filter({ hasText: expected }).first();
  for (let attempt = 1; ; attempt++) {
    await page.mouse.move(0, 0);
    await pointAt(page, target);
    try {
      await widget.waitFor({ timeout: 2000 });
      return widget;
    } catch (error) {
      if (attempt === 3 || error.name !== "TimeoutError") throw error;
    }
  }
}

function hover(file, target, expected, diagnostic = false) {
  return {
    file,
    async capture(page) {
      if (diagnostic)
        await editor(page)
          .locator(".squiggly-error, .squiggly-warning, .squiggly-inline-unnecessary")
          .first()
          .waitFor();
      const widget = await showHover(page, target, expected);
      const clipped = await widget.evaluate((el) =>
        [...el.querySelectorAll(".monaco-hover-content")].some(
          (content) => content.scrollHeight > content.clientHeight + 1,
        ),
      );
      if (clipped) throw new Error("Hover content is cut off for " + target);
      return frame(page, { widget });
    },
  };
}

function suggest(file, prefix, expected) {
  return {
    file,
    typing: true,
    async capture(page) {
      await page.keyboard.press(shortcut + "+End");
      await page.keyboard.insertText(prefix);
      await page.keyboard.press("Control+Space");
      const widget = page.locator(".suggest-widget.visible").filter({ hasText: expected });
      await widget.waitFor();
      return frame(page, { widget, width: 650 });
    },
  };
}

function references(target, expected) {
  return {
    file: "navigation.cfg",
    async capture(page) {
      // Resolve the definition in backends.cfg before requesting cross-file references.
      await showHover(page, "api_pool", "server api2");
      await page.mouse.move(0, 0);
      await page.keyboard.press("Escape");
      await pointAt(page, target, true);
      await page.keyboard.press("Shift+Alt+F12");
      const bar = page.locator(".part.sidebar");
      await bar.getByText(expected).waitFor();
      if (target === "api_pool") {
        const file = bar.locator(".monaco-list-row").filter({ hasText: "backends.cfg" });
        if ((await file.getAttribute("aria-expanded")) === "false")
          await file.locator(".monaco-tl-twistie").click();
        await bar.getByText("backend api_pool").first().waitFor();
        await page.mouse.move(0, 0);
      }
      return frame(page, { side: true, width: 884 });
    },
  };
}

const scenes = {
  "backend-preview": hover("navigation.cfg", "api_pool", "Peek Definition"),
  "syntax-highlight": { file: "syntax.cfg", capture: (page) => frame(page, { width: 720 }) },
  "completion-directives": suggest("completion.cfg", "    timeout", "timeout client"),
  "partial-section-completion": suggest("partial-section.cfg", "fron", "frontend"),
  "signature-help": {
    file: "signature-help.cfg",
    typing: true,
    async capture(page) {
      await page.keyboard.press(shortcut + "+End");
      await page.keyboard.insertText("    server api1 ");
      await page.keyboard.press(shortcut + "+Shift+Space");
      const widget = page.locator(".parameter-hints-widget").filter({ hasText: "<address>" });
      await widget.locator(".active").filter({ hasText: "address" }).waitFor();
      return frame(page, { widget });
    },
  },
  "hover-documentation": hover("hover.cfg", "default-server", "HAProxy documentation"),
  "bind-server-hover-1": hover("bind.cfg", "ssl-min-ver", "TLSv1.3"),
  "bind-server-hover-2": hover("bind-server-hover.cfg", "fall", "fall <count>"),
  "log-format1": hover("log-format.cfg", "{+Q}", "quote a string"),
  "log-format-2": hover("log-format.cfg", "%t", "Accept date"),
  "log-format-3": hover("request-id.cfg", "uuid", "Versions 4 and 7"),
  "diagnostics-wrong-section": hover("wrong-section.cfg", "daemon", "wrong-section", true),
  "delimiter-diagnostic": hover("delimiter-error.cfg", "[", "missing closing", true),
  "unused-symbols": hover("unused-symbols.cfg", "old_api", "unused-section", true),
  "unreachable-rule": hover("unreachable-rule.cfg", "api_pool", "unreachable-rule", true),
  "febe-findreferences": references("api_pool", "2 results in 2 files"),
  "acl-findreferences": references("acl is_api", "3 results in 1 file"),
  "version-select": {
    file: "syntax.cfg",
    async capture(page) {
      await versionItem(page).click();
      const picker = page.locator(".quick-input-widget").filter({ hasText: "HAProxy Enterprise" });
      const { x, y, width, height } = await picker.boundingBox();
      return page.screenshot({
        clip: {
          x: Math.ceil(x),
          y: Math.ceil(y),
          width: Math.floor(width) - 1,
          height: Math.floor(height) - 1,
        },
      });
    },
  },
  "status-bar": {
    file: "syntax.cfg",
    async capture(page) {
      await versionItem(page).hover();
      const tip = page
        .locator(".monaco-hover:visible")
        .filter({ hasText: "Click to change the version" });
      const box = await tip.boundingBox();
      const bar = await page.locator(".part.statusbar").boundingBox();
      const y = box.y - 12;
      return page.screenshot({
        clip: {
          x: box.x - 12,
          y,
          width: bar.x + bar.width - box.x + 12,
          height: bar.y + bar.height - y,
        },
      });
    },
  },
  settings: {
    async capture(page) {
      await page.keyboard.press(shortcut + "+,");
      const input = page.locator("[data-uri^='settingseditor:searchinput']");
      await input.click();
      await page.keyboard.insertText("@ext:Exymat.haproxy-config format");
      await page
        .getByText(/Format: Indent/)
        .first()
        .waitFor();
      const settings = await input.evaluate((el) =>
        el.closest(".settings-editor").getBoundingClientRect().toJSON(),
      );
      const last = await page
        .getByText(/Format: Line Ending/)
        .first()
        .evaluate((el) => el.closest(".monaco-list-row").getBoundingClientRect().bottom);
      return page.screenshot({
        clip: {
          x: settings.x,
          y: settings.y,
          width: settings.width,
          height: last - settings.y + 6,
        },
      });
    },
  },
  "outline-folding": {
    file: "outline.cfg",
    gif: true,
    async capture(page) {
      await page.keyboard.press(shortcut + "+Shift+E");
      const bar = page.locator(".part.sidebar");
      for (const text of ["Fixtures", "Outline"]) {
        const header = bar
          .locator(".pane-header")
          .filter({ hasText: new RegExp(text, "i") })
          .first();
        if (((await header.getAttribute("aria-expanded")) === "true") !== (text === "Outline"))
          await header.click();
      }
      await bar.getByText("listen stats").first().waitFor();
      await pointAt(page, "frontend www", true);
      await page.keyboard.press("Home");
      const fold = editor(page).locator(".codicon-folding-expanded").nth(2);
      await fold.hover();
      const options = { side: true, width: 810, height: 492 };
      const before = await frame(page, options);
      await fold.click();
      await editor(page).getByText("default_backend app").waitFor({ state: "hidden" });
      return encodeGif([before, await frame(page, options)], 1800);
    },
  },
  "format-document": {
    file: "format-before.cfg",
    gif: true,
    async capture(page) {
      await page.setViewportSize({ width: 700, height: 820 });
      const options = { width: 668, height: 395 };
      const firstLine = editor(page).locator(".view-line").first();
      if (!/^\s+global$/.test(await firstLine.textContent()))
        throw new Error("Expected an indented global section");
      const before = await frame(page, options);
      await page.keyboard.press("F1");
      const palette = page.locator(".quick-input-widget");
      await palette.locator("input").fill(">Format Document");
      await palette
        .locator(".monaco-list-row.focused")
        .filter({ hasText: "Format Document" })
        .waitFor();
      const action = await frame(page, options);
      await page.keyboard.press("Enter");
      await palette.waitFor({ state: "hidden" });
      await page.waitForFunction(
        () => document.querySelector(".part.editor .view-line")?.textContent === "global",
      );
      return encodeGif([before, action, await frame(page, options)], 1800);
    },
  },
};

function selectedScenes() {
  const {
    values: { only, preview },
  } = parseArgs({ options: { only: { type: "string" }, preview: { type: "boolean" } } });
  const ids = new Set(
    only === undefined ? Object.keys(scenes) : only.split(",").map((id) => id.trim()),
  );
  for (const id of ids) {
    if (!Object.hasOwn(scenes, id))
      throw new Error(`Unknown screenshot "${id}". Choose from ${Object.keys(scenes).join(", ")}`);
  }
  // Keep the same order for partial runs. Formatting changes the viewport last.
  return { preview, entries: Object.entries(scenes).filter(([id]) => ids.has(id)) };
}

async function captureSession(executablePath, entries, temp, typing, images) {
  const workspace = join(temp, "fixtures");
  const data = join(temp, "profile");
  cpSync(join(root, "docs/fixtures"), workspace, { recursive: true });
  mkdirSync(join(data, "User"), { recursive: true });
  // Incomplete words can acquire squiggles mid-capture. Keep the three typing
  // examples in their own profile instead of racing the diagnostics debounce.
  const settings = typing ? { ...profile, "haproxy.diagnostics.enabled": false } : profile;
  writeFileSync(join(data, "User/settings.json"), JSON.stringify(settings));
  const app = await electron.launch({
    executablePath,
    args: [
      workspace,
      `--user-data-dir=${data}`,
      `--extensions-dir=${join(temp, "extensions")}`,
      `--extensionDevelopmentPath=${root}`,
      "--locale=en",
      "--force-device-scale-factor=1",
      "--disable-workspace-trust",
      "--skip-welcome",
      "--skip-release-notes",
      "--disable-updates",
    ],
  });
  try {
    if ((await app.evaluate(({ app }) => app.getPath("userData"))) !== data)
      throw new Error("Expected an isolated VS Code profile");
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    // A tall viewport gives Monaco room to display full hover docs before cropping.
    await page.setViewportSize({ width: 884, height: 1500 });
    await page.locator(".monaco-workbench").waitFor({ timeout: 20000 });
    for (const [id, scene] of entries) {
      const file = id + (scene.gif ? ".gif" : ".png");
      console.log("Capturing " + file);
      try {
        await reset(page);
        if (scene.file) await openFixture(page, scene.file);
        images.set(file, await scene.capture(page));
      } catch (error) {
        const debug = join(temp, id + "-failed.png");
        await page.screenshot({ path: debug, timeout: 5000 }).catch(() => {});
        throw new Error(`Failed to capture ${id}. Inspect ${debug}`, { cause: error });
      }
    }
  } finally {
    await app.close();
  }
}

function saveImages(images, preview) {
  const dir = join(root, preview ? ".vscode-test/screenshots" : "docs/images");
  mkdirSync(dir, { recursive: true });
  for (const [file, buffer] of images) writeFileSync(join(dir, file), buffer);
  if (preview) {
    const path = join(dir, "index.html");
    const figures = [...images.keys()].map(
      (file) =>
        `<figure><figcaption>${file}</figcaption><img src="${file}" alt="${file}"></figure>`,
    );
    writeFileSync(
      path,
      `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>HAProxy README screenshots</title>
<style>body{max-width:820px;margin:auto;padding:16px;font:16px system-ui;color-scheme:light dark}figure{margin:0 0 32px}figcaption{margin-bottom:8px}img{max-width:100%}</style>
${figures.join("\n")}`,
    );
    console.log("Preview: " + path);
  }
}

const { preview, entries } = selectedScenes();
const executablePath = await downloadAndUnzipVSCode(version);
const temp = mkdtempSync(join(tmpdir(), "haproxy-screenshots-"));
const images = new Map();
for (const typing of [false, true]) {
  const batch = entries.filter(([, scene]) => Boolean(scene.typing) === typing);
  if (batch.length) {
    const dir = join(temp, typing ? "typing" : "standard");
    await captureSession(executablePath, batch, dir, typing, images);
  }
}
// Publish only after every requested scene has passed. Preserve failures for inspection.
rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
saveImages(images, preview);
