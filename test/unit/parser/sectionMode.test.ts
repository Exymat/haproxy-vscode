import { getParsedDocumentEntry, ParsedDocumentReuse } from "../../../src/parser/parseCache";
import { parseDocument } from "../../helpers/parse";
import { runtimeModeForDocument, runtimeModeForLine } from "../../../src/parser/sectionMode";
import { createDocument, updateDocument } from "../../helpers/document";
import { parseOptionsWithSchema } from "../../helpers/formatOptions";
import { loadSchema } from "../../helpers/schema";

function craftedReuse(overrides: Partial<ParsedDocumentReuse>): ParsedDocumentReuse {
  return {
    previousVersion: 1,
    prefixLines: 0,
    suffixLines: 0,
    oldSuffixStart: 0,
    newSuffixStart: 0,
    ...overrides,
  };
}

const schema = loadSchema("3.4");
const parseOptions = parseOptionsWithSchema("3.4");

describe("sectionMode", () => {
  it("reuses inherited modes for a timeout edit and invalidates them on mode removal and insertion", () => {
    const base = ["defaults", "    mode http", "    timeout connect 5s", "backend web"].join("\n");
    const doc = createDocument(base);
    function readModes(previous?: ReturnType<typeof runtimeModeForDocument>) {
      const entry = getParsedDocumentEntry(doc, parseOptions);
      return runtimeModeForDocument(entry.parsed, doc.version, entry.reuse, previous, schema);
    }

    const first = readModes();
    const edited = base.replace("5s", "10s");
    updateDocument(doc, edited);
    const second = readModes(first);
    expect(second.modes).toBe(first.modes);
    expect(second.modes[3]).toBe("http");
    updateDocument(doc, edited.replace("mode http", "retries 3"));
    const removed = readModes(second);
    expect(removed.modes[3]).toBeNull();
    updateDocument(doc, edited.replace("mode http", "mode tcp"));
    expect(readModes(removed).modes[3]).toBe("tcp");
  });

  it("ignores mode directives and section headers in inactive branches", () => {
    const parsed = parseDocument(
      createDocument(
        "defaults\n    mode http\n.if FALSE\n    mode tcp\nbackend hidden\n.endif\n    timeout connect 5s\nfrontend web",
      ),
      "3.4",
    );
    const modes = runtimeModeForLine(parsed, schema);
    expect(modes[6]).toBe("http");
    expect(modes[7]).toBe("http");
  });
  it("resolves inherited runtime mode from defaults", () => {
    const doc = createDocument(
      ["defaults", "    mode http", "frontend web", "    bind :80"].join("\n"),
    );
    const entry = getParsedDocumentEntry(doc, parseOptions);
    const modes = runtimeModeForLine(entry.parsed, schema);
    expect(modes[2]).toBe("http");

    const named = parseDocument(
      createDocument(
        [
          "defaults tcp-defaults",
          "    mode tcp",
          "defaults other",
          "    mode http",
          "frontend web from tcp-defaults",
        ].join("\n"),
      ),
    );
    expect(runtimeModeForLine(named, schema)[4]).toBe("tcp");
  });

  it("reuses cached modes when edited lines do not touch mode or sections", () => {
    const parsed = parseDocument(
      createDocument(["defaults", "    timeout connect 5s", "backend api"].join("\n")),
    );
    const cached = runtimeModeForDocument(
      parsed,
      1,
      craftedReuse({ previousVersion: null }),
      undefined,
      schema,
    );

    const result = runtimeModeForDocument(
      parsed,
      2,
      craftedReuse({ prefixLines: 1, suffixLines: 2, newSuffixStart: 2 }),
      cached,
      schema,
    );
    expect(result.modes).toBe(cached.modes);
    expect(result.version).toBe(2);
  });

  it("recomputes modes when a mode line changes in the edited region", () => {
    const before = parseDocument(
      createDocument(["defaults", "    mode http", "backend api"].join("\n")),
    );
    const cached = runtimeModeForDocument(
      before,
      1,
      craftedReuse({ previousVersion: null }),
      undefined,
      schema,
    );

    const after = parseDocument(
      createDocument(["defaults", "    mode tcp", "backend api"].join("\n")),
    );
    const result = runtimeModeForDocument(
      after,
      2,
      craftedReuse({ prefixLines: 1, suffixLines: 2, newSuffixStart: 2 }),
      cached,
      schema,
    );
    expect(result.modes).not.toBe(cached.modes);
    expect(result.modes[1]).toBe("tcp");
  });

  it("reuses modes when entire document is unchanged", () => {
    const doc = createDocument(["defaults", "    mode http"].join("\n"));
    const entry1 = getParsedDocumentEntry(doc, parseOptions);
    const cached = runtimeModeForDocument(
      entry1.parsed,
      doc.version,
      entry1.reuse,
      undefined,
      schema,
    );

    updateDocument(doc, ["defaults", "    mode http"].join("\n"));
    const entry2 = getParsedDocumentEntry(doc, parseOptions);
    const result = runtimeModeForDocument(entry2.parsed, doc.version, entry2.reuse, cached, schema);
    expect(result.modes).toBe(cached.modes);
  });

  it("recomputes modes when suffix reuse is incomplete", () => {
    const doc = createDocument(["defaults", "    mode http", "    timeout connect 5s"].join("\n"));
    const entry1 = getParsedDocumentEntry(doc, parseOptions);
    const cached = runtimeModeForDocument(
      entry1.parsed,
      doc.version,
      entry1.reuse,
      undefined,
      schema,
    );

    updateDocument(doc, ["defaults", "    mode http", "    timeout connect 10s"].join("\n"));
    const entry2 = getParsedDocumentEntry(doc, parseOptions);
    const result = runtimeModeForDocument(entry2.parsed, doc.version, entry2.reuse, cached, schema);
    expect(result.modes).not.toBe(cached.modes);
    expect(result.modes[1]).toBe("http");
  });

  it("recomputes modes when a section header changes in the edited region", () => {
    const before = parseDocument(
      createDocument(["defaults", "    mode http", "backend api"].join("\n")),
    );
    const cached = runtimeModeForDocument(
      before,
      1,
      craftedReuse({ previousVersion: null }),
      undefined,
      schema,
    );

    const after = parseDocument(
      createDocument(["defaults", "    mode http", "frontend web"].join("\n")),
    );
    const result = runtimeModeForDocument(
      after,
      2,
      craftedReuse({ prefixLines: 1, suffixLines: 2, newSuffixStart: 2 }),
      cached,
      schema,
    );
    expect(result.modes).not.toBe(cached.modes);
    expect(result.modes[2]).toBe("http");
  });

  it("handles malformed headers and missing defaults parents", () => {
    const parsed = [
      { line: 0, tokens: [], isSectionHeader: true, section: null },
      ...parseDocument(
        createDocument(["frontend web from missing", "    mode invalid"].join("\n")),
      ),
    ] as never;
    const modes = runtimeModeForLine(parsed, schema);
    expect(modes[0]).toBeNull();
    expect(modes[1]).toBeNull();
  });

  it("recomputes modes when the cached version or line count no longer match", () => {
    const parsed = parseDocument(createDocument(["defaults", "    mode http"].join("\n")));
    const cached = runtimeModeForDocument(
      parsed,
      1,
      craftedReuse({ previousVersion: null }),
      undefined,
      schema,
    );

    const versionMismatch = runtimeModeForDocument(
      parsed,
      2,
      craftedReuse({ previousVersion: 999, prefixLines: parsed.length }),
      cached,
      schema,
    );
    expect(versionMismatch.modes).not.toBe(cached.modes);

    const longer = parseDocument(
      createDocument(["defaults", "    mode http", "backend api"].join("\n")),
    );
    const lengthMismatch = runtimeModeForDocument(
      longer,
      2,
      craftedReuse({ previousVersion: 1, prefixLines: longer.length }),
      cached,
      schema,
    );
    expect(lengthMismatch.modes).not.toBe(cached.modes);
  });
});
