import { describe, expect, it } from "vitest";
import { restoreArtifact } from "../../../src/schema/artifact";
import { ARTIFACT_FORMAT } from "../../../src/schema/metadata.generated";

describe("compact artifacts", () => {
  const keyword = {
    sections: ["frontend"],
    signatures: ["test"],
    contexts: ["http"],
    argument_model: { slots: [] },
    arguments: [],
    description: "base",
    examples: [],
    docsUrl: "example",
  };
  function compact(variants: unknown) {
    return { artifact_format: ARTIFACT_FORMAT, keywords: { test: { ...keyword, variants } } };
  }

  it("inherits only declared fields, keeping empty and null overrides", () => {
    const variant = { argument_model: null, sections: [] };
    const data = compact([variant]);
    restoreArtifact(data, "schema");
    expect(variant).toEqual({
      argument_model: null,
      sections: [],
      signatures: ["test"],
      contexts: ["http"],
      arguments: [],
    });
    expect(restoreArtifact(data, "schema")).toBe(data);
    expect(data).not.toHaveProperty("artifact_format");
  });
  it("keeps a local description and shares documentation arrays", () => {
    const variant = { description: "" };
    restoreArtifact(compact([variant]), "language");
    expect(variant).toEqual({
      description: "",
      arguments: [],
      sections: ["frontend"],
      signatures: ["test"],
      examples: [],
      docsUrl: "example",
    });
  });
  it("rejects unknown formats, malformed variants and missing parents", () => {
    expect(() =>
      restoreArtifact({ ...compact([]), artifact_format: ARTIFACT_FORMAT + 1 }, "schema"),
    ).toThrow("Unsupported");
    expect(() => restoreArtifact(compact("bad"), "language")).toThrow("keywords.test.variants");
    const broken = compact([{}]);
    Reflect.deleteProperty(broken.keywords.test, "sections");
    expect(() => restoreArtifact(broken, "schema")).toThrow("keywords.test.sections");
  });
});
