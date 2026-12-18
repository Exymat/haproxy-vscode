/** Warns when expose-experimental-directives is set but unused on HAProxy 3.4. */

import {
  UNUSED_EXPERIMENTAL_FLAG_CODE,
  unusedExperimentalFlagDiagnostics,
} from "../experimentalDiagnostics";
import type { DocumentVersionedRule } from "./types";

export const unusedExperimentalFlagRule: DocumentVersionedRule = {
  id: "unused-experimental-flag",
  codes: [UNUSED_EXPERIMENTAL_FLAG_CODE],
  appliesTo: { from: "3.4" },
  scope: "document",
  run: (_document, parsed, schema, languageData) =>
    unusedExperimentalFlagDiagnostics(parsed, schema, languageData),
};
