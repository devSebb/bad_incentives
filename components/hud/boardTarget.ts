import type { SimState } from "../../lib/sim/types";

export interface BoardTarget {
  morningStart?: number;
  morningEnd?: number;
  lunchStart?: number;
  lunchEnd?: number;
  required?: number;
  actual?: number;
  hit?: boolean;
}

/** The two hours the board measures, in shift ticks: 10:00–11:00 and 12:00–13:00. */
export const BOARD_WINDOWS = {
  morning: { start: 225, end: 450 },
  lunch: { start: 675, end: 900 },
} as const;

/** Use the delivered counter at each boundary. Undo deliveries in that tick
 * or later so a poll just after the hour still measures [10,11) and [12,13). */
export function updateTarget(s: SimState, previousTick: number, previous: BoardTarget = {}): BoardTarget {
  if (previous.hit !== undefined || s.phase === "attract") return previous;
  const next = { ...previous };
  const { morning, lunch } = BOARD_WINDOWS;
  const edges = [[morning.start, "morningStart"], [morning.end, "morningEnd"], [lunch.start, "lunchStart"], [lunch.end, "lunchEnd"]] as const;
  for (const [tick, key] of edges) {
    if (previousTick >= tick || s.tick < tick) continue;
    const since = s.events.filter(e => e.tick >= tick && (e.kind === "delivered" || e.kind === "deliveredDamaged")).length;
    next[key] = s.stats.delivered - since;
  }
  if (next.lunchStart !== undefined && next.morningStart !== undefined && next.morningEnd !== undefined) {
    next.required = Math.ceil((next.morningEnd - next.morningStart) * 6 / 5);
    next.actual = (next.lunchEnd ?? s.stats.delivered) - next.lunchStart;
    if (next.lunchEnd !== undefined) next.hit = next.actual >= next.required;
  }
  return next;
}
