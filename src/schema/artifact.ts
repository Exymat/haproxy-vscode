/** Expand a freshly parsed compact artifact once, before validation and caching. */
import { assertRecordShape, isRecord, metadataContractError } from "./contractHelpers";
import {
  ARTIFACT_FORMAT,
  LANGUAGE_VARIANT_FIELDS,
  SCHEMA_VARIANT_FIELDS,
} from "./metadata.generated";

export function restoreArtifact<T>(data: T, kind: "schema" | "language"): T {
  if (!isRecord(data) || !Object.hasOwn(data, "artifact_format")) return data;
  if (data.artifact_format !== ARTIFACT_FORMAT)
    throw new Error("Unsupported HAProxy artifact format " + String(data.artifact_format));
  const fields = kind === "schema" ? SCHEMA_VARIANT_FIELDS : LANGUAGE_VARIANT_FIELDS;
  const keywords = assertRecordShape(data.keywords, "keywords");
  for (const [name, raw] of Object.entries(keywords)) {
    const keyword = assertRecordShape(raw, "keywords." + name);
    const variants = keyword.variants;
    if (!Array.isArray(variants)) throw metadataContractError("keywords." + name + ".variants");
    for (const value of variants) {
      const variant = assertRecordShape(value, "keywords." + name + ".variant");
      for (const key of fields) {
        // Explicit null and empty overrides must not inherit. Loaded data is read-only.
        if (Object.hasOwn(variant, key)) continue;
        if (!Object.hasOwn(keyword, key))
          throw metadataContractError("keywords." + name + "." + key);
        variant[key] = keyword[key];
      }
    }
  }
  delete data.artifact_format;
  return data;
}
