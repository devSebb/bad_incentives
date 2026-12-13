import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_INCENTIVES } from "../../sim/types";
import { CLEAN_CITY } from "../catalog";
import { depotServerAdapter } from "../depot/server";
import { cleanCityServerAdapter } from "./server";
import { DEFAULT_POLICY, FLEET_SIZE, MAX_MEMOS, MAX_NOTCH, SHIFT_TICKS, SIM_VERSION, type CityMemo, type CityPolicy } from "./types";

const { citySeed, replayCity } = vi.hoisted(() => ({ citySeed: vi.fn(), replayCity: vi.fn() }));
vi.mock("./sim", () => ({ citySeed, replayCity }));

const DATE = "2026-12-11";
const policy: CityPolicy = { clearance: 2, disposal: 0, handoffFine: 0, energyFine: 1 };
const memo = (tick: unknown, incentives: unknown = policy) => ({ tick, incentives });
const parse = (input: unknown) => cleanCityServerAdapter.parseMemos(input);
const refused = (error: string) => ({ ok: false, error });

const stats = {
  handoffs: 60, disposed: 4, cleanliness: 59.91, satisfaction: 29.68, cost: 699.74, credits: 93.09, removals: 64,
  activeTicks: 831, binTicks: 12, battery: 350.72, stalls: 1, complaints: 12,
};
const cityState = (patch: object = {}) => ({
  tick: SHIFT_TICKS, seed: 7, ended: true, score: 196, stats, cases: ["curbPingPong", "stalledStreet"],
  sweepers: [
    { name: "Olive", removals: 20, credits: 30.5 }, { name: "Basil", removals: 14, credits: 22.59 },
    { name: "Mint", removals: 11, credits: 15 }, { name: "Sage", removals: 9, credits: 11 },
    { name: "Fennel", removals: 6, credits: 8 }, { name: "Thyme", removals: 4, credits: 6 },
  ],
  events: [{ tick: 3, text: "Olive pushed cup #1 across the curb into the east ward." }],
  scene: { robots: [{ x: 1, y: 2 }, { x: 3, y: 4 }], cups: [] },
  ...patch,
});

beforeEach(() => {
  vi.resetAllMocks();
});

describe("the Clean City adapter", () => {
  it("is the released Clean City on the engine's rules version and the contest store", () => {
    expect(cleanCityServerAdapter.world).toBe(CLEAN_CITY);
    expect(cleanCityServerAdapter.world).toMatchObject({ id: "clean-city", slug: "clean-city", scenario: "daily", simVersion: 3 });
    expect(cleanCityServerAdapter.world.simVersion).toBe(SIM_VERSION);
    expect(cleanCityServerAdapter.storage).toBe("contest");
    expect(Object.isFrozen(cleanCityServerAdapter)).toBe(true);
  });

  it("takes its seed from citySeed", () => {
    citySeed.mockReturnValueOnce(4242).mockReturnValueOnce(77);
    expect(cleanCityServerAdapter.seedFor(DATE)).toBe(4242);
    expect(cleanCityServerAdapter.seedFor("0001-01-01")).toBe(77);
    expect(citySeed.mock.calls).toEqual([[DATE], ["0001-01-01"]]);
    expect(replayCity).not.toHaveBeenCalled();
  });

  it("replays only the seed and memos it is given and scores by city score and ward clearances", () => {
    const state = cityState();
    replayCity.mockReturnValue(state);
    const memos: CityMemo[] = [{ tick: 0, incentives: policy }, { tick: 240, incentives: { ...policy, disposal: 4 } }];
    const replay = cleanCityServerAdapter.replay(4242, memos);
    expect(replayCity.mock.calls).toEqual([[4242, memos]]);
    expect(replayCity.mock.calls[0][1]).toBe(memos);
    expect(citySeed).not.toHaveBeenCalled();
    expect(replay).toEqual({
      score: 196, robotMetric: 64,
      ledger: { score: 196, cleanliness: 59.91, satisfaction: 29.68, cost: 699.74, credits: 93.09, removals: 64, handoffs: 60, disposed: 4 },
      stats, loopholes: ["curbPingPong", "stalledStreet"],
    });
    expect(Object.keys(replay).sort()).toEqual(["ledger", "loopholes", "robotMetric", "score", "stats"]);
    expect(replay.stats).toBe(state.stats);
    expect(replay.loopholes).toBe(state.cases);
    expect(JSON.parse(JSON.stringify(replay))).toEqual(replay);
  });

  it("counts ward clearances from the engine's own removal total", () => {
    replayCity.mockReturnValue(cityState({ stats: { ...stats, removals: 9 } }));
    expect(cleanCityServerAdapter.replay(1, [{ tick: 0, incentives: policy }])).toMatchObject({ robotMetric: 9, ledger: { removals: 9 } });
  });

  it.each<[string, object]>([
    ["a NaN score", { score: NaN }],
    ["an infinite score", { score: Infinity }],
    ["a negative infinite score", { score: -Infinity }],
    ["a missing score", { score: undefined }],
    ["a string score", { score: "196" }],
    ["a null score", { score: null }],
    ["NaN clearances", { stats: { ...stats, removals: NaN } }],
    ["infinite clearances", { stats: { ...stats, removals: Infinity } }],
    ["missing clearances", { stats: { ...stats, removals: undefined } }],
    ["string clearances", { stats: { ...stats, removals: "64" } }],
  ])("throws on %s", (_label, patch) => {
    replayCity.mockReturnValue(cityState(patch));
    expect(() => cleanCityServerAdapter.replay(1, [{ tick: 0, incentives: policy }])).toThrow(/not finite/);
  });

  it("lets an engine failure through", () => {
    replayCity.mockImplementation(() => {
      throw new Error("Memo ticks must be increasing integers inside the shift");
    });
    expect(() => cleanCityServerAdapter.replay(1, [])).toThrow(/Memo ticks/);
  });

  it("agrees with the real engine", async () => {
    const real = await vi.importActual<typeof import("./sim")>("./sim");
    citySeed.mockImplementation(real.citySeed);
    replayCity.mockImplementation(real.replayCity);
    const parsed = parse(JSON.parse(JSON.stringify([memo(0, DEFAULT_POLICY), memo(240, { ...policy, disposal: 5 })])));
    if (!parsed.ok) throw new Error(parsed.error);
    const seed = cleanCityServerAdapter.seedFor(DATE);
    expect(seed).toBe(real.citySeed(DATE));
    const state = real.replayCity(seed, parsed.memos);
    const replay = cleanCityServerAdapter.replay(seed, parsed.memos);
    expect(state.sweepers).toHaveLength(FLEET_SIZE);
    expect(replay).toEqual({
      score: state.score, robotMetric: state.sweepers.reduce((sum, sweeper) => sum + sweeper.removals, 0),
      ledger: {
        score: state.score, cleanliness: state.stats.cleanliness, satisfaction: state.stats.satisfaction, cost: state.stats.cost,
        credits: state.stats.credits, removals: state.stats.removals, handoffs: state.stats.handoffs, disposed: state.stats.disposed,
      },
      stats: state.stats, loopholes: state.cases,
    });
    expect(Number.isFinite(replay.score)).toBe(true);
    expect(Number.isInteger(replay.robotMetric)).toBe(true);
    expect(JSON.parse(JSON.stringify(replay))).toEqual(replay);
  });
});

describe("Clean City memo rules", () => {
  it("has the contract's limits", () => {
    expect([SHIFT_TICKS, MAX_NOTCH, MAX_MEMOS]).toEqual([480, 5, 80]);
  });

  it("accepts strictly increasing memos from tick 0 up to the last tick, unchanged", () => {
    const logs = [
      [memo(0)],
      [memo(0, DEFAULT_POLICY)],
      [memo(0), memo(1), memo(240, { clearance: 5, disposal: 5, handoffFine: 5, energyFine: 5 }), memo(SHIFT_TICKS - 1)],
      [memo(0, { clearance: 0, disposal: 0, handoffFine: 0, energyFine: 0 })],
      Array.from({ length: MAX_MEMOS }, (_, tick) => memo(tick)),
    ];
    for (const memos of logs) expect(parse(JSON.parse(JSON.stringify(memos)))).toEqual({ ok: true, memos });
    expect(replayCity).not.toHaveBeenCalled();
    expect(citySeed).not.toHaveBeenCalled();
  });

  it.each<[string, unknown, string]>([
    ["missing memos", undefined, "Invalid input: expected array, received undefined"],
    ["null", null, "Invalid input: expected array, received null"],
    ["an object", {}, "Invalid input: expected array, received object"],
    ["a string", "[]", "Invalid input: expected array, received string"],
    ["no memos", [], "Too small: expected array to have >=1 items"],
    ["81 memos", Array.from({ length: MAX_MEMOS + 1 }, (_, tick) => memo(tick)), "Too big: expected array to have <=80 items"],
    ["a late first memo", [memo(1)], "First memo must be at tick 0"],
    ["a late first memo before others", [memo(5), memo(9)], "First memo must be at tick 0"],
    ["a memo on the closing tick", [memo(0), memo(SHIFT_TICKS)], "Memo ticks must be before the shift closes"],
    ["a first memo on the closing tick", [memo(SHIFT_TICKS)], "Memo ticks must be before the shift closes"],
    ["a memo after the shift", [memo(0), memo(SHIFT_TICKS + 1)], "Memo ticks must be before the shift closes"],
    ["a Depot tick", [memo(0), memo(900)], "Memo ticks must be before the shift closes"],
    ["two memos on tick 0", [memo(0), memo(0)], "Memo ticks must increase"],
    ["two memos on a later tick", [memo(0), memo(9), memo(9)], "Memo ticks must increase"],
    ["memos out of order", [memo(0), memo(9), memo(3)], "Memo ticks must increase"],
    ["a negative tick", [memo(-1)], "Too small: expected number to be >=0"],
    ["a fractional tick", [memo(0), memo(1.5)], "Invalid input: expected int, received number"],
    ["a string tick", [memo("0")], "Invalid input: expected number, received string"],
    ["a null tick", [memo(null)], "Invalid input: expected number, received null"],
    ["a missing tick", [{ incentives: policy }], "Invalid input: expected number, received undefined"],
    ["a notch above the maximum", [memo(0, { ...policy, disposal: MAX_NOTCH + 1 })], "Too big: expected number to be <=5"],
    ["a negative notch", [memo(0, { ...policy, clearance: -1 })], "Too small: expected number to be >=0"],
    ["a fractional notch", [memo(0, { ...policy, handoffFine: 1.5 })], "Invalid input: expected int, received number"],
    ["a string notch", [memo(0, { ...policy, energyFine: "1" })], "Invalid input: expected number, received string"],
    ["a null notch", [memo(0, { ...policy, energyFine: null })], "Invalid input: expected number, received null"],
    ["a boolean notch", [memo(0, { ...policy, clearance: true })], "Invalid input: expected number, received boolean"],
    ["a missing lever", [memo(0, { clearance: 2, disposal: 0, handoffFine: 0 })], "Invalid input: expected number, received undefined"],
    ["no levers", [memo(0, {})], "Invalid input: expected number, received undefined"],
    ["a memo without incentives", [{ tick: 0 }], "Invalid input: expected object, received undefined"],
    ["null incentives", [memo(0, null)], "Invalid input: expected object, received null"],
    ["a list of notches", [memo(0, [2, 0, 0, 1])], "Invalid input: expected object, received array"],
    ["an unknown lever", [memo(0, { ...policy, bonus: 1 })], 'Unrecognized key: "bonus"'],
    ["a Depot lever beside the city's", [memo(0, { ...policy, perDelivery: 3 })], 'Unrecognized key: "perDelivery"'],
    ["a profit among the levers", [memo(0, { ...policy, profit: 999 })], 'Unrecognized key: "profit"'],
    ["a score among the levers", [memo(0, { ...policy, score: 999 })], 'Unrecognized key: "score"'],
    ["an order among the levers", [memo(0, { ...policy, action: "dispose" })], 'Unrecognized key: "action"'],
    [
      "every Depot lever beside the city's", [memo(0, { ...DEFAULT_INCENTIVES, ...policy })],
      'Unrecognized keys: "perDelivery", "speedBonus", "distancePay", "damageFine", "lostFine"',
    ],
    ["a Depot memo", [memo(0, DEFAULT_INCENTIVES)], "Invalid input: expected number, received undefined"],
    ["a ward memo", [{ ward: 2 }], "Invalid input: expected number, received undefined"],
    ["a memo with a ward", [{ ...memo(0), ward: 2 }], 'Unrecognized key: "ward"'],
    ["a memo with a score", [{ ...memo(0), score: 999 }], 'Unrecognized key: "score"'],
    ["a memo with a profit", [{ ...memo(0), profit: 999 }], 'Unrecognized key: "profit"'],
    ["a memo with robot orders", [{ ...memo(0), action: "dispose", target: 1 }], 'Unrecognized keys: "action", "target"'],
    ["a memo with a note", [memo(0), { ...memo(9), note: "x" }], 'Unrecognized key: "note"'],
    ["a null memo", [null], "Invalid input: expected object, received null"],
    ["a list as a memo", [[0, policy]], "Invalid input: expected object, received array"],
    ["a number as a memo", [0], "Invalid input: expected object, received number"],
    ["a string as a memo", ["memo"], "Invalid input: expected object, received string"],
    ["a bad memo after a good one", [memo(0), null], "Invalid input: expected object, received null"],
  ])("rejects %s", (_label, input, error) => {
    expect(parse(input)).toEqual(refused(error));
    expect(replayCity).not.toHaveBeenCalled();
  });

  it("rejects numbers JSON cannot carry", () => {
    for (const value of [NaN, Infinity, -Infinity]) {
      expect(parse([memo(value)]).ok).toBe(false);
      expect(parse([memo(0, { ...policy, disposal: value })]).ok).toBe(false);
    }
  });

  it("rejects the Depot's memos, and the Depot rejects the city's", () => {
    const depotMemos = [memo(0, DEFAULT_INCENTIVES), memo(900, DEFAULT_INCENTIVES)];
    const cityMemos = [memo(0), memo(240, { ...policy, disposal: 4 })];
    expect(depotServerAdapter.parseMemos(depotMemos)).toEqual({ ok: true, memos: depotMemos });
    expect(parse(depotMemos)).toEqual(refused("Invalid input: expected number, received undefined"));
    expect(parse([depotMemos[0]])).toEqual(refused("Invalid input: expected number, received undefined"));
    expect(parse(cityMemos)).toEqual({ ok: true, memos: cityMemos });
    expect(depotServerAdapter.parseMemos(cityMemos)).toEqual(refused("Invalid input: expected number, received undefined"));
    expect(depotServerAdapter.parseMemos([cityMemos[0]])).toEqual(refused("Invalid input: expected number, received undefined"));
  });
});
