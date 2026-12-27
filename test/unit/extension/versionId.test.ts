import { describe, expect, it } from "vitest";

import {
  compareVersions,
  docsVersionSegment,
  isReleaseId,
  parseArtifactId,
  parseArtifactLanguageId,
} from "../../../src/extension/versionId";
import {
  compareHaproxyVersions,
  parseHaproxyVersion,
} from "../../../src/diagnostics/haproxyVersion";
import { configurationDocsUrl } from "../../../src/language/docsUrl";
import { conditionalBlocksDocsUrl } from "../../../src/parser/conditionalDirectives";

describe("version IDs", () => {
  it.each([
    ["2.4", { version: "2.4", hapee: false }],
    ["3.5", { version: "3.5", hapee: false }],
    ["3.3r1", { version: "3.3", hapee: true }],
    ["3.6-dev", { version: "3.6-dev", hapee: false }],
    ["2.10", { version: "2.10", hapee: false }],
  ])("parses %s", (id, expected) => {
    expect(parseArtifactId(id)).toEqual(expected);
    expect(parseArtifactLanguageId(`haproxy-${id}`)).toEqual(expected);
  });

  it.each(["", "3", "3.6-dev2", "3.6-devr1", "3.6r1-dev", "3.3r2", "v3.5", "3.5.1", "../3.5"])(
    "rejects %j",
    (id) => {
      expect(parseArtifactId(id)).toBeNull();
      expect(parseArtifactLanguageId(`haproxy-${id}`)).toBeNull();
    },
  );

  it("only treats prefixed IDs as language IDs", () => {
    expect(parseArtifactLanguageId("haproxy")).toBeNull();
    expect(parseArtifactLanguageId("3.5")).toBeNull();
  });

  it("separates releases from HAPEE artifact IDs", () => {
    expect(isReleaseId("3.5")).toBe(true);
    expect(isReleaseId("3.6-dev")).toBe(true);
    expect(isReleaseId("3.3r1")).toBe(false);
  });

  it("sorts development branches before the release they lead to", () => {
    expect(["3.6-dev", "2.10", "3.5", "3.6", "2.4", "3.7", "2.9"].sort(compareVersions)).toEqual([
      "2.4",
      "2.9",
      "2.10",
      "3.5",
      "3.6-dev",
      "3.6",
      "3.7",
    ]);
    expect(compareVersions("3.5", "3.5")).toBe(0);
  });

  it("applies rule windows to pack versions by release number", () => {
    expect(parseHaproxyVersion("3.6-dev")).toEqual({ major: 3, minor: 6 });
    expect(parseHaproxyVersion("3.3r1")).toEqual({ major: 3, minor: 3 });
    expect(compareHaproxyVersions("3.6-dev", "3.5")).toBeGreaterThan(0);
  });

  it("links development docs to the rolling dev manual", () => {
    expect(docsVersionSegment("3.6-dev")).toBe("dev");
    expect(docsVersionSegment("3.5")).toBe("3.5");
    expect(configurationDocsUrl("3.6-dev", "maxconn", "3.2")).toBe(
      "https://docs.haproxy.org/dev/configuration.html#3.2-maxconn",
    );
    expect(conditionalBlocksDocsUrl({ version: "3.6-dev" } as never, "3.6-dev")).toBe(
      "https://docs.haproxy.org/dev/configuration.html#2.4",
    );
  });
});
