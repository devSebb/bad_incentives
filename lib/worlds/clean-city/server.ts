import { z } from "zod";
import { CLEAN_CITY } from "../catalog";
import type { ServerWorldAdapter } from "../server";
import { citySeed, replayCity } from "./sim";
import { MAX_MEMOS, MAX_NOTCH, SHIFT_TICKS, type CityMemo } from "./types";

const notch = z.number().int().min(0).max(MAX_NOTCH);
const policySchema = z.object({ clearance: notch, disposal: notch, handoffFine: notch, energyFine: notch }).strict();
const memoSchema = z.object({
  tick: z.number().int().min(0).max(SHIFT_TICKS - 1, "Memo ticks must be before the shift closes"),
  incentives: policySchema,
}).strict();
const memosSchema = z
  .array(memoSchema)
  .min(1)
  .max(MAX_MEMOS)
  .refine((m) => m[0]?.tick === 0, "First memo must be at tick 0")
  .refine((m) => m.every((x, i) => i === 0 || x.tick > m[i - 1].tick), "Memo ticks must increase");

export const cleanCityServerAdapter: ServerWorldAdapter<CityMemo> = Object.freeze({
  world: CLEAN_CITY,
  storage: "contest",
  parseMemos(input: unknown) {
    const parsed = memosSchema.safeParse(input);
    return parsed.success
      ? { ok: true as const, memos: parsed.data }
      : { ok: false as const, error: parsed.error.issues[0]?.message ?? "Invalid run" };
  },
  seedFor: (date: string) => citySeed(date),
  replay(seed: number, memos: CityMemo[]) {
    const { score, stats, cases } = replayCity(seed, memos);
    const robotMetric = stats.removals;
    if (!Number.isFinite(score) || !Number.isFinite(robotMetric)) throw new Error("Clean City replay gave a score that is not finite");
    const { cleanliness, satisfaction, cost, credits, handoffs, disposed } = stats;
    return {
      score, robotMetric,
      ledger: { score, cleanliness, satisfaction, cost, credits, removals: robotMetric, handoffs, disposed },
      stats, loopholes: cases,
    };
  },
});
