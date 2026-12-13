// The same window the public filing route uses, so a shift closes for both at once.
import { utcWindow } from "../../app/api/runs/window";
import type { Completion } from "../garage/model";
import { createSim, issueMemo, step } from "../sim";
import type { Memo } from "../sim/types";
import { CLEAN_CITY, DEPOT, type Contest } from "../worlds/catalog";
import { cleanCityServerAdapter } from "../worlds/clean-city/server";
import { replayCity } from "../worlds/clean-city/sim";
import type { CityMemo } from "../worlds/clean-city/types";
import { depotServerAdapter } from "../worlds/depot/server";
import { RELEASED_SERVER_REGISTRY, resolveContest } from "../worlds/server";
import { AccountError } from "./types";

export type ParsedShift = { contest: Contest; memos: Completion["memos"] };
export type ReplayedShift = { score: number; cases: string[]; robots: Completion["robots"] };

/** Only the contest and the memo timeline are read. Any score, case or robot figure a client sends is ignored. */
export function parseShift(input: { contest: unknown; memos: unknown }, now: Date): ParsedShift {
  const fields = (typeof input.contest === "object" ? input.contest : null) as Partial<Record<keyof Contest, unknown>> | null;
  // The registry defaults a missing world and scenario to the Depot's. A private save must name its contest.
  if (!fields || typeof fields.world !== "string" || typeof fields.scenario !== "string" || typeof fields.date !== "string") {
    throw new AccountError("A saved shift must name its contest.", 400);
  }
  const { world, scenario, simVersion, date } = fields;
  const resolved = resolveContest(RELEASED_SERVER_REGISTRY, "POST", { world, scenario, simVersion, date });
  if ("error" in resolved) throw new AccountError(resolved.error, resolved.status);
  const { today, yesterday } = utcWindow(now);
  if (date !== today && date !== yesterday) throw new AccountError("That shift is closed", 400);
  const parsed = resolved.adapter.parseMemos(input.memos);
  if (!parsed.ok) throw new AccountError(parsed.error, 400);
  return { contest: resolved.contest, memos: parsed.memos as ParsedShift["memos"] };
}

// `runShift` keeps only the totals, so this is its loop with the robots kept too. replay.test.ts holds them together.
function replayDepot(seed: number, memos: Memo[]): ReplayedShift {
  const state = createSim(seed, "running", memos[0].incentives);
  let next = 1;
  while (state.phase !== "ended") {
    while (next < memos.length && memos[next].tick === state.tick) issueMemo(state, memos[next++].incentives);
    step(state);
  }
  return {
    score: state.ledger.profit, cases: state.loopholes,
    robots: state.robots.map(({ name, credits }) => ({ name, credits })),
  };
}

function replayCleanCity(seed: number, memos: CityMemo[]): ReplayedShift {
  const { score, cases, sweepers } = replayCity(seed, memos);
  return {
    score, cases,
    robots: sweepers.map(({ name, credits, disposed, handoffs }) => ({ name, credits, binned: disposed, handoffs })),
  };
}

function replayWorld({ contest: { world, date }, memos }: ParsedShift): ReplayedShift {
  if (world === DEPOT.id) return replayDepot(depotServerAdapter.seedFor(date), memos as Memo[]);
  if (world === CLEAN_CITY.id) return replayCleanCity(cleanCityServerAdapter.seedFor(date), memos as CityMemo[]);
  throw new Error("No private replay for this world");
}

/** Takes `parseShift` output only. The score is rounded to cents, as a public filing is. */
export function replayShift(shift: ParsedShift): ReplayedShift {
  const { score, cases, robots } = replayWorld(shift);
  if (!Number.isFinite(score)) throw new Error("Private replay gave a score that is not finite");
  return { score: Math.round(score * 100) / 100, cases, robots };
}
