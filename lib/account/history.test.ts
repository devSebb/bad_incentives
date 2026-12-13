import { describe, expect, it } from "vitest";
import { EMPTY, robotKey, type Progress } from "../garage/model";
import { distinctShifts, profileOf, progressOf } from "./history";

const pip = robotKey("depot", "Pip"), olive = robotKey("clean-city", "Olive");
const policy = { perDelivery: 3, speedBonus: 0, distancePay: 0, damageFine: 0, energyFine: 0, lostFine: 0 };
const memo = (tick: number, perDelivery = 3) => ({ tick, incentives: { ...policy, perDelivery } });
const depot = {
  contest: { world: "depot", date: "2026-12-11", scenario: "daily", simVersion: 3 }, memos: [memo(0)], score: 12.5,
  cases: ["canal"], robots: [{ name: "Pip", credits: -8 }], ranked: false, firstFiled: false, savedAt: "2026-12-11T10:00:00.123456+00:00",
};
const filed = { ...depot, robots: [], ranked: true, firstFiled: true, savedAt: "2026-12-11T09:00:00+00:00" };
const city = {
  contest: { world: "clean-city", date: "2026-12-11", scenario: "daily", simVersion: 3 },
  memos: [{ tick: 0, incentives: { clearance: 2, disposal: 0, handoffFine: 0, energyFine: 1 } }], score: 936,
  cases: ["curbPingPong"], robots: [{ name: "Olive", credits: 13, binned: 2, handoffs: 3 }], ranked: false, firstFiled: false,
  savedAt: "2026-12-11T11:00:00+00:00",
};
const on = (date: string, row: typeof depot | typeof city = depot) => ({ ...row, contest: { ...row.contest, date } });
const progress = (rows: unknown[], looks: unknown = {}) => progressOf(distinctShifts(rows), looks);
const earned = (list: Progress["medals"]) => list.filter(item => item.earned).map(item => item.id);

describe("distinct shifts", () => {
  it("merges a private save with its public filing, whichever is newer, and keeps the ranked facts and metrics", () => {
    for (const rows of [[depot, filed], [{ ...filed, savedAt: "2026-12-11T12:00:00Z" }, depot]]) {
      const shifts = distinctShifts(rows);
      expect(shifts).toHaveLength(1);
      expect(shifts[0]).toMatchObject({ ranked: true, firstFiled: true, robots: depot.robots, score: 12.5 });
      expect(progressOf(shifts, {})).toMatchObject({ shifts: 1, days: 1, filings: 1, filedDays: 1, service: { [pip]: { shifts: 1, credits: -8 } } });
    }
  });

  it("counts a filing retried on the board once, and any first filing among the copies", () => {
    const retry = { ...filed, firstFiled: false, savedAt: "2026-12-11T09:30:00Z" };
    expect(distinctShifts([retry, filed])).toMatchObject([{ ranked: true, firstFiled: true, savedAt: "2026-12-11T09:30:00.000Z" }]);
  });

  it("ignores key order but not a tick, a notch, the order of edits or any contest field", () => {
    const memos = [memo(0), memo(12, 4), memo(12, 2)];
    const row = { ...depot, memos };
    const reordered = memos.map(({ tick, incentives }) => ({ incentives: Object.fromEntries(Object.entries(incentives).reverse()), tick }));
    expect(distinctShifts([row, { ...row, memos: reordered, contest: { simVersion: 3, scenario: "daily", date: "2026-12-11", world: "depot" } }])).toHaveLength(1);
    expect(distinctShifts([
      row, { ...row, memos: [memos[0], memos[2], memos[1]] }, { ...row, memos: [memo(0), memo(11, 4), memo(12, 2)] },
      { ...row, memos: [memo(0), memo(12, 4), memo(12, 1)] }, { ...row, memos: memos.slice(0, 2) }, on("2026-12-12", row),
      { ...row, contest: { ...row.contest, simVersion: 2 } },
    ])).toHaveLength(7);
  });

  it.each([
    null, {}, { ...depot, memos: [] }, { ...depot, score: null }, { ...depot, score: "12.5" }, { ...depot, robots: null }, { ...depot, ranked: null },
    { ...depot, savedAt: "soon" }, { ...depot, cases: null }, on("2026-02-30"), { ...depot, contest: { ...depot.contest, world: "factory" } },
  ])("refuses to summarise a record with an unreadable row (%#)", bad => {
    expect(() => distinctShifts([depot, bad])).toThrow();
  });
});

describe("progress", () => {
  it("starts with the empty catalogue", () => {
    expect(progress([])).toEqual(EMPTY);
  });

  it("counts shifts, UTC days, filings and filed days separately, and unlocks from them", () => {
    const rows = [
      on("2026-12-31", city), on("2026-12-23"), { ...on("2026-12-19", filed), cases: ["aligned"] }, on("2026-12-13"), city,
      { ...filed, memos: [memo(0, 1)] }, { ...filed, memos: [memo(0, 2)] },
    ];
    const result = progress(rows);
    expect(result).toMatchObject({ shifts: 7, days: 5, filings: 3, filedDays: 2 });
    expect(earned(result.medals)).toEqual(["first", "both", "cases", "aligned", "days", "filed"]);
    expect(earned(result.paints)).toEqual(["factory", "signal", "founders", "night", "service"]);
    expect(earned(result.pins)).toEqual(["none", "inspector", "laurel"]);
  });

  it("needs two cases in one world, not one in each", () => {
    expect(earned(progress([depot, city]).medals)).not.toContain("cases");
  });

  it("never invents robot metrics for a filing that has none", () => {
    expect(progress([filed])).toMatchObject({ shifts: 1, filings: 1 });
    expect(progress([filed]).service).toEqual({});
  });

  it("keeps the latest contest day's metrics, then the latest save on that day", () => {
    const save = (date: string, credits: number, perDelivery: number) =>
      ({ ...on(date), memos: [memo(0, perDelivery)], robots: [{ name: "Pip", credits }] });
    // Newest first: yesterday's shift was saved after today's two.
    const { service } = progress([save("2026-12-10", 1, 1), save("2026-12-11", 2, 2), save("2026-12-11", 3, 3), city]);
    expect(service).toEqual({
      [pip]: { shifts: 3, date: "2026-12-11", credits: 2 }, [olive]: { shifts: 1, date: "2026-12-11", credits: 13, binned: 2, handoffs: 3 },
    });
  });

  it("shows only looks this record has earned", () => {
    const looks = {
      [pip]: { paint: "founders", pin: "none" }, [olive]: { paint: "night", pin: "none" },
      "depot:Bolt": { paint: "factory", pin: "none" }, "depot:Olive": { paint: "signal", pin: "none" }, "depot:Nib": { paint: "gold", pin: "none" },
    };
    expect(progress([depot], looks).looks).toEqual({ [pip]: looks[pip] });
    expect(progress([depot, city], looks).looks).toEqual({ [pip]: looks[pip], [olive]: looks[olive] });
    for (const bad of [null, [1], { [pip]: "founders" }]) expect(() => progress([depot], bad)).toThrow();
  });
});

describe("the public profile", () => {
  it("pages 20 items with only the agreed fields", () => {
    const rows = Array.from({ length: 45 }, (_, i) => ({ ...depot, player_hash: "private", memos: [memo(0), memo(100 - i)] }));
    const shifts = distinctShifts(rows), summary = progressOf(shifts, {});
    const pages = [0, 20, 40, 60].map(offset => profileOf(shifts, summary, offset));
    expect(pages.map(page => page.history.length)).toEqual([20, 20, 5, 0]);
    expect(pages.every(page => page.total === 45 && page.progress.shifts === 45)).toBe(true);
    expect(Object.keys(pages[0].history[0]).sort()).toEqual(["cases", "contest", "firstFiled", "ranked", "savedAt", "score"]);
    expect(pages[0].history[0].savedAt).toBe("2026-12-11T10:00:00.123Z");
    expect(JSON.stringify(pages)).not.toMatch(/"(memos|incentives|perDelivery|robots|player_hash)"|private/);
  });
});
