import { expect, it } from "vitest";
import { dailySeed, runShift } from "../../sim";
import { DEFAULT_INCENTIVES, SIM_VERSION, type Memo } from "../../sim/types";
import { DEPOT } from "../catalog";
import { depotServerAdapter } from "./server";

const DATE = "2026-12-11";
const memos: Memo[] = [
  { tick: 0, incentives: { ...DEFAULT_INCENTIVES, perDelivery: 2, damageFine: 1, energyFine: 1 } },
  { tick: 900, incentives: { ...DEFAULT_INCENTIVES, perDelivery: 3, damageFine: 2 } },
];

it("is the released Depot on the engine's rules version and the legacy store", () => {
  expect(depotServerAdapter.world).toBe(DEPOT);
  expect(depotServerAdapter.world.simVersion).toBe(SIM_VERSION);
  expect(depotServerAdapter.storage).toBe("depot-legacy");
  expect(Object.isFrozen(depotServerAdapter)).toBe(true);
});

it("keeps the date-derived seed", () => {
  for (const date of [DATE, "2026-12-12", "0001-01-01"]) expect(depotServerAdapter.seedFor(date)).toBe(dailySeed(date));
  expect(depotServerAdapter.seedFor(DATE)).not.toBe(depotServerAdapter.seedFor("2026-12-12"));
});

it("replays the shift unchanged and scores it by profit and robot credits", () => {
  const parsed = depotServerAdapter.parseMemos(JSON.parse(JSON.stringify(memos)));
  if (!parsed.ok) throw new Error(parsed.error);
  expect(parsed.memos).toEqual(memos);
  const seed = depotServerAdapter.seedFor(DATE);
  const shift = runShift(dailySeed(DATE), memos);
  const replay = depotServerAdapter.replay(seed, parsed.memos);
  expect(replay).toEqual({
    score: shift.ledger.profit, robotMetric: shift.stats.robotCredits,
    ledger: shift.ledger, stats: shift.stats, loopholes: shift.loopholes,
  });
  expect(Object.keys(replay).sort()).toEqual(["ledger", "loopholes", "robotMetric", "score", "stats"]);
});
