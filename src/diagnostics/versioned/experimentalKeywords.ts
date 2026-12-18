/** Requires expose-experimental-directives before experimental keywords. */

import { experimentalDiagnostics, EXPERIMENTAL_CODE } from "../experimentalDiagnostics";
import type { LineVersionedRule } from "./types";

export const experimentalKeywordsRule: LineVersionedRule = {
  id: "experimental-keywords",
  codes: [EXPERIMENTAL_CODE],
  appliesTo: {},
  scopes: ["line", "section"],
  run: (ctx, line, memo) => experimentalDiagnostics(ctx, line, memo),
};
