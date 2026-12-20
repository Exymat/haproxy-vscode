/** Edit-distance helpers for did-you-mean quick fixes. */

export function editDistance(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  if (left.length === 0) {
    return right.length;
  }
  if (right.length === 0) {
    return left.length;
  }

  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 0; i < left.length; i += 1) {
    const current = [i + 1];
    for (let j = 0; j < right.length; j += 1) {
      const cost = left[i] === right[j] ? 0 : 1;
      current.push(
        Math.min((current[j] ?? 0) + 1, (previous[j + 1] ?? 0) + 1, (previous[j] ?? 0) + cost),
      );
    }
    previous.splice(0, previous.length, ...current);
  }
  return previous[right.length] ?? right.length;
}

function normalizeName(name: string): string {
  return name.toLowerCase().replaceAll("-", "_");
}

export function closestNames(typed: string, candidates: Iterable<string>, limit = 3): string[] {
  const needle = typed.toLowerCase();
  const normalizedNeedle = normalizeName(typed);
  const scored: Array<{ name: string; distance: number }> = [];
  const seen = new Set<string>();

  for (const candidate of candidates) {
    const name = candidate.toLowerCase();
    if (!name || seen.has(name) || name === needle) {
      continue;
    }
    seen.add(name);
    const distance = normalizeName(candidate) === normalizedNeedle ? 1 : editDistance(needle, name);
    const maxDistance = needle.length <= 4 ? 1 : 2;
    if (distance > 0 && distance <= maxDistance) {
      scored.push({ name: candidate, distance });
    }
  }

  scored.sort(
    (left, right) => left.distance - right.distance || left.name.localeCompare(right.name),
  );
  return scored.slice(0, limit).map((entry) => entry.name);
}
