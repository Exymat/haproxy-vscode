/** Parses and orders HAProxy release and artifact identifiers. */

/** A community release (`3.5`) or a development branch (`3.6-dev`). */
const RELEASE_PATTERN = String.raw`\d+\.\d+(?:-dev)?`;
const RELEASE_ID = new RegExp(`^${RELEASE_PATTERN}$`);
/** HAPEE only publishes `r1` manuals for stable releases, never for `-dev`. */
const ARTIFACT_ID = /^(\d+\.\d+)(?:(r1)|(-dev))?$/;
const LANGUAGE_PREFIX = "haproxy-";

export interface ArtifactIdParts {
  /** Value used by `haproxy.version`, for example `3.5` or `3.6-dev`. */
  version: string;
  hapee: boolean;
}

export function isReleaseId(value: string): boolean {
  return RELEASE_ID.test(value);
}

/** Splits `3.3r1`, `3.5`, or `3.6-dev` into a release and an edition. */
export function parseArtifactId(value: string): ArtifactIdParts | null {
  const match = ARTIFACT_ID.exec(value);
  if (!match) {
    return null;
  }
  return { version: `${match[1]}${match[3] ?? ""}`, hapee: match[2] !== undefined };
}

export function parseArtifactLanguageId(languageId: string): ArtifactIdParts | null {
  return typeof languageId === "string" && languageId.startsWith(LANGUAGE_PREFIX)
    ? parseArtifactId(languageId.slice(LANGUAGE_PREFIX.length))
    : null;
}

/** Orders releases numerically, with `X.Y-dev` just before the `X.Y` it leads to. */
export function compareVersions(a: string, b: string): number {
  const parts = (value: string): [number, number, number] => {
    const [major, minor = "0"] = value.replace(/-dev$/, "").split(".");
    return [Number(major), Number(minor), value.endsWith("-dev") ? 0 : 1];
  };
  const left = parts(a);
  const right = parts(b);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

/** Path segment docs.haproxy.org uses for a release. The dev branch lives under `dev`. */
export function docsVersionSegment(version: string): string {
  return version.endsWith("-dev") ? "dev" : version;
}
