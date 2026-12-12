import { z } from "zod";
import { dailySeed, runShift } from "../../sim";
import { MAX_NOTCH, SHIFT_TICKS, type Memo } from "../../sim/types";
import { DEPOT } from "../catalog";
import type { ServerWorldAdapter } from "../server";

const notch = z.number().int().min(0).max(MAX_NOTCH);
const incentivesSchema = z.object({
  perDelivery: notch,
  speedBonus: notch,
  distancePay: notch,
  damageFine: notch,
  energyFine: notch,
  lostFine: notch,
});
const memoSchema = z.object({
  tick: z.number().int().min(0).max(SHIFT_TICKS - 1, "Memo ticks must be before the shift closes"),
  incentives: incentivesSchema,
});
const memosSchema = z
  .array(memoSchema)
  .min(1)
  .max(80)
  .refine((m) => m[0]?.tick === 0, "First memo must be at tick 0")
  .refine((m) => m.every((x, i) => i === 0 || x.tick >= m[i - 1].tick), "Memos must be in tick order");

export const depotServerAdapter: ServerWorldAdapter<Memo> = Object.freeze({
  world: DEPOT,
  storage: "depot-legacy",
  parseMemos(input: unknown) {
    const parsed = memosSchema.safeParse(input);
    return parsed.success
      ? { ok: true as const, memos: parsed.data }
      : { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid run" };
  },
  seedFor: (date: string) => dailySeed(date),
  replay(seed: number, memos: Memo[]) {
    const { ledger, stats, loopholes } = runShift(seed, memos);
    return { score: ledger.profit, robotMetric: stats.robotCredits, ledger, stats, loopholes };
  },
});
