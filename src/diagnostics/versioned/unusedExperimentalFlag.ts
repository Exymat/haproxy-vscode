/** Warns when expose-experimental-directives is set but unused from HAProxy 3.3 onward. */

import {
  UNUSED_EXPERIMENTAL_FLAG_CODE,
  unusedExperimentalFlagDiagnostics,
} from "../experimentalDiagnostics";
import { UNUSED_EXPERIMENTAL_FLAG_VERSIONS } from "./compatibility";
import type { DocumentVersionedRule } from "./types";

export const unusedExperimentalFlagRule: DocumentVersionedRule = {
  id: "unused-experimental-flag",
  codes: [UNUSED_EXPERIMENTAL_FLAG_CODE],
  appliesTo: UNUSED_EXPERIMENTAL_FLAG_VERSIONS,
  scope: "document",
  run: (_document, parsed, schema, languageData) =>
    unusedExperimentalFlagDiagnostics(parsed, schema, languageData),
};
