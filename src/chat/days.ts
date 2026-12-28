const dayStart = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** Calendar days between two times on this device. Rounding absorbs clock changes. */
export const daysAgo = (at: number, now: number) =>
  Math.round((dayStart(now) - dayStart(at)) / 86_400_000);

export function dayLabel(
  at: number,
  now: number,
  language: string,
  copy: { today: string; yesterday: string },
) {
  const days = daysAgo(at, now);
  if (days <= 0) return copy.today;
  if (days === 1) return copy.yesterday;
  return new Date(at).toLocaleDateString(language, {
    day: "numeric",
    month: "long",
  });
}

export function groupByDay<T extends { lastActiveAt: number }>(
  rows: T[],
  now: number,
) {
  const groups = { today: [] as T[], yesterday: [] as T[], older: [] as T[] };
  for (const row of rows) {
    const days = daysAgo(row.lastActiveAt, now);
    groups[days <= 0 ? "today" : days === 1 ? "yesterday" : "older"].push(row);
  }
  return groups;
}
