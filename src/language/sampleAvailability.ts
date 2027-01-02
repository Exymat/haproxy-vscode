/** Named HAProxy sample checkpoints shared by diagnostics and completion. */
import type { ParsedLine } from "../parser";
import type { HaproxySchema } from "../schema/types";

// Mirrors the "where" masks in cfgparse-listen.c and tcp_rules.c.
// A listen has both capabilities, so either corresponding checkpoint suffices.
function checkpointNames(line: ParsedLine): string[] {
  const keyword = line.tokens[0]?.text;
  const phase = line.tokens[1]?.text;
  const section = line.section;
  if (section !== "frontend" && section !== "backend" && section !== "listen") return [];
  function proxy(suffix: string) {
    if (section === "listen") return ["FE_" + suffix, "BE_" + suffix];
    return [(section === "frontend" ? "FE_" : "BE_") + suffix];
  }
  switch (keyword) {
    // tcpcheck.c validates both log formats and status-code with SMP_VAL_BE_CHK_RUL.
    case "http-check":
      return ["send", "expect"].includes(phase) ? ["BE_CHK_RUL"] : [];
    case "http-request":
    case "redirect":
      return proxy("HRQ_HDR");
    case "http-response":
    case "http-after-response":
      return proxy("HRS_HDR");
    case "use_backend":
      return ["FE_SET_BCK"];
    case "use-server":
      return ["BE_SET_SRV"];
    case "tcp-request":
      if (phase === "connection") return ["FE_CON_ACC"];
      if (phase === "session") return ["FE_SES_ACC"];
      if (phase === "content") return proxy("REQ_CNT");
      break;
    case "tcp-response":
      if (phase === "content") return proxy("RES_CNT");
  }
  return [];
}

/** Unknown checkpoints, missing flags and Enterprise-only samples stay usable. */
export function sampleAvailability(
  schema: HaproxySchema,
  line: ParsedLine,
): ((name: string) => boolean) | undefined {
  const names = schema.semantic_groups.sample_checkpoints;
  if (!names?.length) return;
  const keys = checkpointNames(line);
  if (!keys.length) return;
  const columns = keys.map((key) => names.indexOf(key));
  if (columns.some((i) => i < 0 || names.lastIndexOf(names[i]) !== i)) return;
  return (name) => {
    const flags = schema.sample_fetches?.[name]?.contexts;
    return flags?.length !== names.length || columns.some((i) => flags[i]);
  };
}
