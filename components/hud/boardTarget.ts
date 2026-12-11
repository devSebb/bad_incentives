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

/** Use the delivered counter at each boundary. Undo deliveries in that tick
 * or later so a poll just after the hour still measures [10,11) and [12,13). */
export function updateTarget(s: SimState, previousTick: number, previous: BoardTarget = {}): BoardTarget {
  if (previous.hit !== undefined || s.phase === "attract") return previous;
  const next = { ...previous };
  const edges = [[225, "morningStart"], [450, "morningEnd"], [675, "lunchStart"], [900, "lunchEnd"]] as const;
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
