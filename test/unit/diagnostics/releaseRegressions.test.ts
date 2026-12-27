import { expect, it } from "vitest";

import { computeDiagnostics } from "../../../src/diagnostics";
import { createDocument } from "../../helpers/document";
import { releaseRegressions } from "../../helpers/releaseRegressions";
import {
  loadSchemaBundle,
  SUPPORTED_VERSIONS,
  HAPEE_SCHEMA_VERSIONS,
  hapeeArtifactId,
} from "../../helpers/schema";

it.each([...SUPPORTED_VERSIONS, ...HAPEE_SCHEMA_VERSIONS.map(hapeeArtifactId)])(
  "checks release regressions for %s",
  (id) => {
    const { schema, languageData } = loadSchemaBundle(id);
    for (const [content, expected] of releaseRegressions(id)) {
      const diagnostics = computeDiagnostics(createDocument(content), schema, {
        languageData,
        unusedSymbols: false,
      });
      expect
        .soft({ content, codes: diagnostics.map((d) => d.code) })
        .toEqual({ content, codes: expected });
    }
  },
);
