import { describe, expect, it } from "vitest";

import { parseDocument as parseDocumentRaw } from "../../../src/parser";
import { applyEffectiveParseState } from "../../../src/parser/effectiveParseState";
import { sectionHeaderSet } from "../../../src/schema/layout";
import { createDocument } from "../../helpers/document";
import { loadSchema } from "../../helpers/schema";

const schema = loadSchema("3.4");
const headers = sectionHeaderSet(schema);

describe("applyEffectiveParseState", () => {
  it("keeps the previous section when a sparse parsed slot is missing", () => {
    const sparse = parseDocumentRaw(createDocument("frontend web"), { sectionHeaders: headers });
    sparse[1] = undefined as never;
    expect(applyEffectiveParseState(sparse)[0]?.section).toBe("frontend");
  });
});
