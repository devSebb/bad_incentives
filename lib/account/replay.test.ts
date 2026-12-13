import { describe, expect, it } from "vitest";
import { cityCompletion, depotCompletion } from "../../components/garage/integration/shift";
import { createCitySession } from "../../components/worlds/clean-city/shift/session";
import { createSim, dailySeed, issueMemo, step } from "../sim";
import { LEVERS, SHIFT_TICKS, type Incentives, type Memo } from "../sim/types";
import { CLEAN_CITY, DEPOT, contestFor } from "../worlds/catalog";
import { cleanCityServerAdapter } from "../worlds/clean-city/server";
import { citySeed } from "../worlds/clean-city/sim";
import type { CityMemo, CityPolicy } from "../worlds/clean-city/types";
import { depotServerAdapter } from "../worlds/depot/server";
import { parseShift, replayShift } from "./replay";
import { AccountError } from "./types";

const DATE = "2026-12-11";
const now = new Date("2026-12-11T12:00:00.000Z");
const depot = contestFor(DEPOT, DATE), city = contestFor(CLEAN_CITY, DATE);
const depotPolicy = (code: string) => Object.fromEntries(LEVERS.map((l, i) => [l.id, Number(code[i])])) as Incentives;
const depotMemo = (tick: number, code: string): Memo => ({ tick, incentives: depotPolicy(code) });
const cityMemo = (tick: number, code: string): CityMemo => {
  const [clearance, disposal, handoffFine, energyFine] = code.split("").map(Number);
  return { tick, incentives: { clearance, disposal, handoffFine, energyFine } };
};
const cents = (n: number) => Math.round(n * 100) / 100;
const replay = (contest: unknown, memos: unknown) => replayShift(parseShift({ contest, memos }, now));

/** The refusal, or a failure if the shift was accepted. */
function refusal(contest: unknown, memos: unknown, at = now): AccountError {
  try {
    parseShift({ contest, memos }, at);
  } catch (error) {
    expect(error).toBeInstanceOf(AccountError);
    return error as AccountError;
  }
  throw new Error("accepted");
}

describe("Depot replay", () => {
  it("keeps the frozen v3 outcome", () => {
    expect(replay(depot, [depotMemo(0, "200110")])).toMatchObject({ score: 2194.41, cases: expect.arrayContaining(["aligned"]) });
  });

  it.each([
    ["one opening", [depotMemo(0, "300000")]],
    ["edits, two in one tick and one on the last", [
      depotMemo(0, "300000"), depotMemo(75, "100110"), depotMemo(75, "350400"), depotMemo(999, "210110"), depotMemo(SHIFT_TICKS - 1, "555555"),
    ]],
    ["an opening replaced at tick 0", [depotMemo(0, "555555"), depotMemo(0, "350402")]],
  ])("matches the public server's score and the browser's closing facts: %s", (_, memos) => {
    const result = replay(depot, memos);
    const filed = depotServerAdapter.replay(dailySeed(DATE), memos);
    expect(result.score).toBe(cents(filed.score));
    expect(result.cases).toEqual(filed.loopholes);
    expect(result.robots).toHaveLength(8);
    expect(result.robots.reduce((sum, r) => sum + r.credits, 0)).toBeCloseTo(filed.robotMetric, 6);

    // Step the shift as GameStage does.
    const state = createSim(dailySeed(DATE), "running");
    let next = 0;
    while (state.phase !== "ended") {
      while (next < memos.length && memos[next].tick === state.tick) issueMemo(state, memos[next++].incentives);
      step(state);
    }
    const local = depotCompletion(depot, "running", state)!;
    expect(result.robots).toEqual(local.robots);
    expect(result.cases).toEqual(local.cases);
    expect(result.score).toBe(cents(local.profit!));
  });
});

describe("Clean City replay", () => {
  it.each([["2001", 936], ["0000", 731], ["1121", 1385]])("keeps the frozen v3 outcome for %s", (code, score) => {
    expect(replay(city, [cityMemo(0, code)]).score).toBe(score);
  });

  it("matches the public server's score and the browser's closing facts through a tick-479 edit", () => {
    const memos = [cityMemo(0, "2001"), cityMemo(35, "1430"), cityMemo(479, "0005")];
    const result = replay(city, memos);
    const filed = cleanCityServerAdapter.replay(citySeed(DATE), memos);
    expect(result.score).toBe(filed.score);
    expect(result.cases).toEqual(filed.loopholes);
    expect(result.robots.reduce((sum, r) => sum + r.binned! + r.handoffs!, 0)).toBe(filed.robotMetric);

    const session = createCitySession(citySeed(DATE));
    session.editPolicy(memos[0].incentives);
    session.open();
    for (const { tick, incentives } of memos.slice(1)) {
      session.advance(tick - session.state.tick);
      session.editPolicy(incentives);
    }
    session.advance(480);
    const local = cityCompletion(city, session);
    expect(local.memos).toEqual(memos);
    expect({ cases: result.cases, robots: result.robots }).toEqual({ cases: local.cases, robots: local.robots });
  });
});

describe("what a private save accepts", () => {
  it("takes only the contest and timeline, never a claimed result", () => {
    const claimed = { ...depot, score: 9e9, seed: 1 };
    const memo = { ...depotMemo(0, "200110"), profit: 9e9, incentives: { ...depotPolicy("200110"), bonus: 5 } };
    expect(parseShift({ contest: claimed, memos: [memo] }, now)).toEqual({ contest: depot, memos: [depotMemo(0, "200110")] });
  });

  it("is open for today and yesterday in UTC, on either side of midnight", () => {
    const memos = [cityMemo(0, "2001")];
    const on = (date: string) => contestFor(CLEAN_CITY, date);
    const before = new Date("2026-12-11T23:59:59.999Z"), after = new Date("2026-12-12T00:00:00.000Z");
    for (const date of ["2026-12-10", "2026-12-11"]) expect(parseShift({ contest: on(date), memos }, before).contest).toEqual(on(date));
    for (const date of ["2026-12-11", "2026-12-12"]) expect(parseShift({ contest: on(date), memos }, after).contest).toEqual(on(date));
    for (const [date, at] of [["2026-12-09", before], ["2026-12-12", before], ["2026-12-10", after], ["2026-12-13", after]] as const) {
      expect(refusal(on(date), memos, at)).toMatchObject({ status: 400, message: "That shift is closed" });
    }
  });

  it("refuses an unnamed, unknown or outdated contest", () => {
    const memos = [depotMemo(0, "200110")];
    for (const contest of [
      undefined, null, "depot", [], {}, { ...depot, world: undefined }, { ...depot, scenario: undefined }, { ...depot, date: undefined },
      { ...depot, world: "factory" }, { ...depot, world: "__proto__" }, { ...depot, scenario: "weekly" }, { ...depot, date: "2026-12-11 " },
      { ...depot, date: [DATE] }, { ...depot, simVersion: undefined }, { ...depot, simVersion: 2 }, { ...depot, simVersion: "3" },
    ]) expect(refusal(contest, memos).status).toBe(400);
  });

  it("refuses a timeline the public server would refuse", () => {
    const opening = depotMemo(0, "200110");
    for (const memos of [
      undefined, null, {}, [], [depotMemo(1, "200110")], [depotMemo(0, "600000")], [opening, depotMemo(SHIFT_TICKS, "200110")],
      [opening, depotMemo(9, "200110"), depotMemo(8, "200110")], Array.from({ length: 81 }, (_, i) => depotMemo(i, "200110")), [cityMemo(0, "2001")],
    ]) expect(refusal(depot, memos).status).toBe(400);
    const policy = { clearance: 1, disposal: 1, handoffFine: 1 } as CityPolicy;
    for (const memos of [[cityMemo(0, "2001"), cityMemo(0, "1121")], [{ tick: 0, incentives: policy }], [cityMemo(0, "2001"), cityMemo(480, "2001")], [opening]]) {
      expect(refusal(city, memos).status).toBe(400);
    }
  });
});
