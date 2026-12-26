/** Parses HAProxy schema versions such as `3.2` and `3.2r1`. */

export interface HaproxyVersionParts {
  major: number;
  minor: number;
}

export function parseHaproxyVersion(version: string): HaproxyVersionParts | null {
  const match = /^(\d+)\.(\d+)/.exec(version);
  if (!match) {
    return null;
  }
  return { major: Number(match[1]), minor: Number(match[2]) };
}

export function versionAtLeast(version: string, major: number, minor: number): boolean {
  const parsed = parseHaproxyVersion(version);
  if (!parsed) {
    return false;
  }
  return parsed.major > major || (parsed.major === major && parsed.minor >= minor);
}

export function versionEquals(version: string, major: number, minor: number): boolean {
  const parsed = parseHaproxyVersion(version);
  return !!parsed && parsed.major === major && parsed.minor === minor;
}

export interface HaproxyVersionRange {
  from?: string;
  until?: string;
  /** Exclusive upper bound for behavior replaced at the start of a release. */
  before?: string;
}

export function compareHaproxyVersions(left: string, right: string): number | null {
  const parsedLeft = parseHaproxyVersion(left);
  const parsedRight = parseHaproxyVersion(right);
  if (!parsedLeft || !parsedRight) {
    return null;
  }
  if (parsedLeft.major !== parsedRight.major) {
    return parsedLeft.major - parsedRight.major;
  }
  return parsedLeft.minor - parsedRight.minor;
}

export function versionInRange(version: string, range: HaproxyVersionRange): boolean {
  if (!parseHaproxyVersion(version)) {
    return false;
  }
  if (range.from) {
    const compared = compareHaproxyVersions(version, range.from);
    if (compared === null || compared < 0) {
      return false;
    }
  }
  if (range.until) {
    const compared = compareHaproxyVersions(version, range.until);
    if (compared === null || compared > 0) {
      return false;
    }
  }
  if (range.before) {
    const compared = compareHaproxyVersions(version, range.before);
    if (compared === null || compared >= 0) {
      return false;
    }
  }
  return true;
}

export function rangeMatchesAnyVersion(
  range: HaproxyVersionRange,
  versions: readonly string[],
): boolean {
  return versions.some((version) => versionInRange(version, range));
}
