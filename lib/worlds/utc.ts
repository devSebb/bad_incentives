export type UtcWindow = { today: string; yesterday: string };

/** Today and yesterday (UTC) from one clock reading, so a request never straddles midnight. */
export function utcWindow(now: Date): UtcWindow {
  return {
    today: now.toISOString().slice(0, 10),
    yesterday: new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10),
  };
}

/** A real YYYY-MM-DD calendar date in years 0001 to 9999; 2026-02-30 and 2026-13-01 are not. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  // PostgreSQL has no year 0.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000-")) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Submissions are still open for yesterday and today. Future dates count as open so they cannot leak. */
export function isOpenBoardDate(date: string, window: UtcWindow) {
  return date >= window.yesterday;
}
