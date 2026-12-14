import { describe, expect, it } from "vitest";
import { worldCasebookKey, type CaseStorage } from "../../../../lib/worlds/casebook";
import { CLEAN_CITY } from "../../../../lib/worlds/catalog";
import { cityConditions, compareOptions } from "../../../../lib/worlds/clean-city/sim";
import { CASES, DEFAULT_POLICY, LEVERS, MAX_NOTCH, type CityPolicy } from "../../../../lib/worlds/clean-city/types";
import { ATTRACT_SEED } from "./attract";
import {
  BENCH_POLICIES, CASE_HINTS, barShare, benchOutcome, closedCases, formatCredits, moveText, optionText, presetFor,
  readBenchCases, withNotch,
} from "./bench";

const fakeStorage = (data: Record<string, string>): CaseStorage & { writes: number } => {
  const storage = {
    writes: 0,
    getItem: (key: string) => (key in data ? data[key] : null),
    setItem: (key: string, value: string) => { storage.writes++; data[key] = value; },
  };
  return storage;
};

/** Every setting of the four levers. */
const ALL_POLICIES: CityPolicy[] = LEVERS.reduce<CityPolicy[]>(
  (policies, lever) => policies.flatMap(policy => Array.from({ length: MAX_NOTCH + 1 }, (_, notch) => ({ ...policy, [lever.id]: notch }))),
  [DEFAULT_POLICY],
);

describe("benchOutcome", () => {
  it("shows the engine's own options, values and pick, unchanged", () => {
    for (const policy of [...BENCH_POLICIES.map(entry => entry.policy), { clearance: 5, disposal: 1, handoffFine: 4, energyFine: 2 }]) {
      const expected = compareOptions(policy, cityConditions(ATTRACT_SEED));
      const outcome = benchOutcome(policy);
      expect(outcome.options).toEqual(expected);
      expect(expected.filter(option => option.chosen)).toHaveLength(1);
      expect(outcome.chosen).toEqual(expected.find(option => option.chosen));
    }
  });

  it("only says the highest wins because it does, at every setting of the levers", () => {
    expect(ALL_POLICIES).toHaveLength((MAX_NOTCH + 1) ** LEVERS.length);
    for (const policy of ALL_POLICIES) {
      const { options, chosen } = benchOutcome(policy);
      expect(chosen?.value, JSON.stringify(policy)).toBe(Math.max(...options.map(option => option.value)));
    }
  });

  it("teaches the trap and its ways out: the posted pay pushes, the other examples change the move", () => {
    const move = (id: string) => benchOutcome(BENCH_POLICIES.find(entry => entry.id === id)!.policy).chosen?.label;
    expect(move("posted")).toBe("push");
    expect(move("handoff-fine")).not.toBe("push");
    expect(move("bin-bonus")).toBe("dispose");
    expect(move("quiet")).toBe("wait");
  });

  it("has words for every option the engine can offer", () => {
    for (const option of benchOutcome(DEFAULT_POLICY).options) {
      expect(optionText(option), option.label).not.toBe(option.label);
      expect(moveText(option), option.label).toMatch(/^Olive (?!picks)/);
    }
  });
});

describe("bench levers", () => {
  it("starts from the posted pay, the same policy the example plays", () => {
    expect(BENCH_POLICIES[0].policy).toEqual(DEFAULT_POLICY);
    expect(presetFor({ ...DEFAULT_POLICY })).toBe(BENCH_POLICIES[0]);
  });

  it("moves one lever at a time, to whole notches in range only", () => {
    for (const { id } of LEVERS) {
      expect(withNotch(DEFAULT_POLICY, id, MAX_NOTCH)).toEqual({ ...DEFAULT_POLICY, [id]: MAX_NOTCH });
      for (const bad of [-1, MAX_NOTCH + 1, 1.5, NaN]) expect(withNotch(DEFAULT_POLICY, id, bad)).toBe(DEFAULT_POLICY);
    }
  });

  it("names an example only while the levers match it", () => {
    for (const entry of BENCH_POLICIES) expect(presetFor(entry.policy)).toBe(entry);
    expect(presetFor({ clearance: 5, disposal: 1, handoffFine: 4, energyFine: 2 })).toBeUndefined();
  });
});

describe("bench text", () => {
  it("formats credits with a sign and a real minus, and never signs a zero", () => {
    expect(formatCredits(1.64)).toBe("+1.64");
    expect(formatCredits(-6.32)).toBe("−6.32");
    for (const zero of [0, -0, 0.004, -0.004]) expect(formatCredits(zero)).toBe("0.00");
  });

  it("falls back to the engine's label for an option it has no words for", () => {
    expect(optionText({ label: "detour", value: 1, chosen: true })).toBe("detour");
    expect(moveText({ label: "detour", value: 1, chosen: true })).toBe("Olive picks detour.");
  });

  it("draws bars against the best-paying option, and none for an option that pays nothing", () => {
    const options = [0, 2, 1, -3].map((value, i) => ({ label: "", value, chosen: i === 1 }));
    expect(options.map(option => barShare(option, options))).toEqual([0, 1, 0.5, 0]);
    expect(barShare(options[3], [options[3]])).toBe(0);
  });
});

describe("readBenchCases", () => {
  it("lists every case file with this browser's opened dates", () => {
    const key = worldCasebookKey(CLEAN_CITY.id);
    const storage = fakeStorage({ [key]: JSON.stringify({
      "v3-curbPingPong": "2026-12-10", "v3-stalledStreet": "2026-12-11", verifiedBinRun: "2026-12-01",
    }) });
    const result = readBenchCases(() => storage);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.cases).toHaveLength(CASES.length);
    const byId = new Map(result.cases.map(c => [c.id, c]));
    for (const known of CASES) {
      const entry = byId.get(known.id);
      expect(entry?.title, known.id).toBe(known.title);
      expect(entry?.description, known.id).toBe(known.description);
    }
    expect(byId.get("curbPingPong")?.opened).toBe("2026-12-10");
    expect(byId.get("stalledStreet")?.opened).toBe("2026-12-11");
    expect(byId.get("verifiedBinRun")?.opened).toBeNull();
    expect(byId.get("verifiedBinRun")?.plazaOpened).toBe("2026-12-01");
    expect(byId.get("parkedSweepers")?.opened).toBeNull();
  });

  it("only reads: the casebook is never rewritten", () => {
    const key = worldCasebookKey(CLEAN_CITY.id);
    const raw = JSON.stringify({ curbPingPong: "2026-12-10", unknownCase: "2026-12-01" });
    const storage = fakeStorage({ [key]: raw });
    readBenchCases(() => storage);
    expect(storage.writes).toBe(0);
    expect(storage.getItem(key)).toBe(raw);
  });

  it("reads only the Clean City casebook, with no legacy fallback", () => {
    const storage = fakeStorage({ "gd.casebook": JSON.stringify({ curbPingPong: "2020-01-01" }) });
    const result = readBenchCases(() => storage);
    if (result.status !== "ready") throw new Error("expected ready");
    expect(result.cases.every(c => c.opened === null)).toBe(true);
  });

  it("falls back calmly when storage access throws", () => {
    expect(readBenchCases(() => { throw new Error("blocked"); })).toEqual({ status: "unavailable" });
    expect(readBenchCases(() => undefined)).toEqual({ status: "ready", cases: closedCases() });
  });

  it("tells a failed read from an empty casebook, reading once and never writing", () => {
    const calls = { get: 0, set: 0 };
    const blocked: CaseStorage = {
      getItem: () => { calls.get++; throw new DOMException("The operation is insecure.", "SecurityError"); },
      setItem: () => { calls.set++; },
    };
    expect(readBenchCases(() => blocked)).toEqual({ status: "unavailable" });
    expect(calls).toEqual({ get: 1, set: 0 });

    const empty = fakeStorage({});
    expect(readBenchCases(() => empty)).toEqual({ status: "ready", cases: closedCases() });
    expect(empty.writes).toBe(0);
  });

  it("has a hint for every case, which never repeats the case's own text", () => {
    for (const c of CASES) {
      expect(CASE_HINTS[c.id], c.id).toMatch(/^Opens when /);
      expect(CASE_HINTS[c.id], c.id).not.toBe(c.description);
    }
    expect(closedCases().map(c => c.hint)).toEqual(CASES.map(c => CASE_HINTS[c.id]));
  });
});
