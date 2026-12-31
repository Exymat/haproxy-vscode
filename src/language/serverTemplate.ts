/** Parse a server-template count or inclusive numeric range without expanding it. */
export function templateRange(raw: string): { first: number; last: number } | undefined {
  const match = /^(?:(\d+)-)?(\d+)$/.exec(raw);
  if (!match) return undefined;
  const first = Number(match[1] ?? 1);
  const last = Number(match[2]);
  return first <= last && last <= 2147483647 ? { first, last } : undefined;
}
