import { utcDate } from "../../../../lib/worlds/board";

/**
 * The UTC calendar date a shift is played under, as "YYYY-MM-DD". Called once per run —
 * on Begin and again on each restart — so the date is frozen for the life of a shift and
 * recomputed for the next one.
 */
export function shiftDate(now: Date = new Date()): string {
  return utcDate(now);
}
