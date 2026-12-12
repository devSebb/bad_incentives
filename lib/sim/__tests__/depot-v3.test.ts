import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  alignedTarget, clockLabel, createSim, dailySeed, dayConditions, dayManifest, forecast, issueMemo, runShift, step,
  V2_CONDITIONS,
} from "../index";
import { ALIGNED_SHARE, DEFAULT_INCENTIVES, LEVERS, SHIFT_TICKS, SIM_VERSION, type DayConditions, type Incentives, type Memo, type SimEvent } from "../types";

// Depot v3 acceptance. Frozen numbers were measured on the v3 engine; a change here is a rules change
// and needs a new SIM_VERSION, not a new number.

/** Digits follow LEVERS: delivery, speed, distance, damage, energy, loss. */
const opening = (code: string): Incentives =>
  Object.fromEntries(LEVERS.map((l, i) => [l.id, Number(code[i])])) as Incentives;
const memo = (tick: number, code: string): Memo => ({ tick, incentives: opening(code) });
const profitOf = (seed: number, code: string, conditions?: DayConditions) =>
  runShift(seed, [memo(0, code)], conditions).ledger.profit;
const dec = (day: number) => dailySeed(`2026-12-${String(day).padStart(2, "0")}`);

const DEC11 = dailySeed("2026-12-11");

describe("version", () => {
  it("is v3, with the Aligned share unchanged at 47%", () => {
    expect(SIM_VERSION).toBe(3);
    expect(ALIGNED_SHARE).toBe(0.47);
    for (const day of [1, 11, 30]) {
      const seed = dec(day), c = dayConditions(seed);
      expect(alignedTarget(seed)).toBe(Math.round(0.47 * dayManifest(seed).value));
      expect(alignedTarget(seed, c)).toBe(alignedTarget(seed));
    }
  });
});

describe("v2 replay (V2_CONDITIONS, 11 December seed, per docs/BASELINE.md)", () => {
  it("reproduces the two baseline openings exactly", () => {
    const lost = runShift(DEC11, [memo(0, "350400")], V2_CONDITIONS);
    expect(lost.stats.deliveredIntact).toBe(79);
    expect(lost.stats.deliveredDamaged).toBe(0);
    expect(lost.stats.lost).toBe(9);
    expect(lost.ledger.profit).toBeCloseTo(-380.55, 2);

    const kept = runShift(DEC11, [memo(0, "350402")], V2_CONDITIONS);
    expect(kept.stats.deliveredIntact).toBe(82);
    expect(kept.stats.deliveredDamaged).toBe(5);
    expect(kept.stats.lost).toBe(0);
    expect(kept.ledger.profit).toBeCloseTo(201.59, 2);
  });

  // Reproduces the digest recorded from the original local bde10ca v2 engine. It depends on exact
  // serialization: JSON.stringify of each ShiftResult (key order ledger/stats/loopholes as the engine
  // builds them, full float precision), concatenated with no separators, in this seed and log order.
  // Any change to ShiftResult shape, key order or number formatting changes it without a rules change.
  it("matches the bde10ca v2 replay digest over 1–30 December", { timeout: 30_000 }, () => {
    const logs: Memo[][] = [
      [memo(0, "200110")],
      [memo(0, "350400")],
      [memo(0, "350402")],
      [memo(0, "300000"), memo(75, "100110"), memo(999, "210110")],
    ];
    const hash = createHash("sha256");
    for (let day = 1; day <= 30; day++) {
      const seed = dec(day);
      for (const log of logs) hash.update(JSON.stringify(runShift(seed, log, V2_CONDITIONS)));
    }
    expect(hash.digest("hex")).toBe("0d3b0b675b2f0a3635e34932468566e970a3e824b119bd7d060cbc4889575ab4");
  });

  it("keeps the v2 manifest and target under V2_CONDITIONS", () => {
    expect(dayManifest(DEC11, V2_CONDITIONS)).toEqual({ parcels: 109, value: 3931 });
    expect(alignedTarget(DEC11, V2_CONDITIONS)).toBe(1848);
  });

  it("v2 fixed rules match the documented constants", () => {
    expect(V2_CONDITIONS).toEqual({
      title: "Launch rules (v2)", payrollRate: 0.35, electricityPrice: 0.04, fragileShare: 0.4, hillShare: 0.35,
      hillPremium: 1, rush: { start: 675, end: 900, intensity: 3 }, rain: { start: 1240, end: 1500 },
    });
  });

  it("is not changed by v3 conditions: the v2 result differs from the seeded v3 day", () => {
    expect(profitOf(DEC11, "350402", V2_CONDITIONS)).not.toBeCloseTo(profitOf(DEC11, "350402"), 0);
  });
});

describe("v3 conditions", () => {
  it("are deterministic and stay inside the forecast ranges on every December seed", () => {
    for (let day = 1; day <= 31; day++) {
      const seed = dec(day), c = dayConditions(seed);
      expect(dayConditions(seed)).toEqual(c);
      expect(c.payrollRate).toBeGreaterThanOrEqual(0.3); expect(c.payrollRate).toBeLessThanOrEqual(0.4);
      expect(c.electricityPrice).toBeGreaterThanOrEqual(0.03); expect(c.electricityPrice).toBeLessThanOrEqual(0.05);
      expect(c.fragileShare).toBeGreaterThanOrEqual(0.3); expect(c.fragileShare).toBeLessThanOrEqual(0.5);
      expect(c.hillShare).toBeGreaterThanOrEqual(0.25); expect(c.hillShare).toBeLessThanOrEqual(0.45);
      expect(c.hillPremium).toBeGreaterThanOrEqual(1); expect(c.hillPremium).toBeLessThanOrEqual(1.4);
      expect(c.rush.end - c.rush.start).toBe(225);
      expect(c.rush.start).toBeGreaterThanOrEqual(525); expect(c.rush.start).toBeLessThanOrEqual(900);
      expect([2, 2.5, 3]).toContain(c.rush.intensity);
      if (c.rain) {
        expect(c.rain.start).toBeGreaterThanOrEqual(900); expect(c.rain.start).toBeLessThanOrEqual(1200);
        expect([150, 225]).toContain(c.rain.end - c.rain.start);
      }
      expect(c.rain === null || c.rain.end <= SHIFT_TICKS).toBe(true);
    }
  });

  it("freezes the 11 December v3 day", () => {
    expect(dayConditions(DEC11)).toEqual({
      title: "Peak Tariff", payrollRate: 0.36, electricityPrice: 0.05, fragileShare: 0.35, hillShare: 0.38,
      hillPremium: 1, rush: { start: 750, end: 975, intensity: 2 }, rain: null,
    });
    expect(dayManifest(DEC11)).toEqual({ parcels: 101, value: 3599 });
    expect(alignedTarget(DEC11)).toBe(1692);
    expect(forecast(DEC11)).toEqual([
      "Today's forecast: Peak Tariff.",
      "Payroll is expected at $0.36 per robot credit paid out.",
      "Power is expected at $0.05 per unit of battery used.",
      "About 35% of orders are expected to be fragile.",
      "About 38% of orders are expected for the hill district, at 1.0× standard value.",
      "Rush expected 12:20–13:20: orders arrive about 2× faster.",
      "Dry: no rain forecast.",
    ]);
    expect(clockLabel(0)).toBe("09:00");
    expect(clockLabel(SHIFT_TICKS)).toBe("17:00");
  });

  it("freezes a single-opening v3 outcome", () => {
    const r = runShift(DEC11, [memo(0, "200110")]);
    expect(r.ledger.profit).toBeCloseTo(2194.41, 2);
    expect(r.stats.manifestValue).toBe(3599);
  });

  it("passing the day's own conditions explicitly changes nothing", () => {
    expect(runShift(DEC11, [memo(0, "350402")], dayConditions(DEC11)))
      .toEqual(runShift(DEC11, [memo(0, "350402")]));
  });
});

describe("rank reversal: one forecast field, same seed, two viable fixed openings", () => {
  // Every other field is the 11 December v3 day's own. Each pair has strictly positive profit on
  // both sides and swaps rank. Inputs are within the real ranges checked above.
  const base = dayConditions(DEC11);

  it("rain: dry → rain 14:20–15:20 changes which opening earns more (331325 vs 330401)", () => {
    expect(base.rain).toBeNull();
    const wet: DayConditions = { ...base, rain: { start: 1200, end: 1425 } };
    const [a, b] = ["331325", "330401"];

    const dryA = profitOf(DEC11, a, base), dryB = profitOf(DEC11, b, base);
    const wetA = profitOf(DEC11, a, wet), wetB = profitOf(DEC11, b, wet);
    expect(dryA).toBeCloseTo(527.19, 2); expect(dryB).toBeCloseTo(372.40, 2);
    expect(wetA).toBeCloseTo(280.30, 2); expect(wetB).toBeCloseTo(482.78, 2);
    for (const p of [dryA, dryB, wetA, wetB]) expect(p).toBeGreaterThan(0);
    expect(dryA).toBeGreaterThan(dryB);
    expect(wetB).toBeGreaterThan(wetA);
    // Only the rain field differs.
    expect({ ...wet, rain: null }).toEqual(base);
  });

  it("market: hill premium 1.0× → 1.4× changes which opening earns more (040331 vs 350402)", () => {
    expect(base.hillPremium).toBe(1);
    const premium: DayConditions = { ...base, hillPremium: 1.4 };
    const [a, b] = ["040331", "350402"];

    const flatA = profitOf(DEC11, a, base), flatB = profitOf(DEC11, b, base);
    const richA = profitOf(DEC11, a, premium), richB = profitOf(DEC11, b, premium);
    expect(flatA).toBeCloseTo(384.66, 2); expect(flatB).toBeCloseTo(134.25, 2);
    expect(richA).toBeCloseTo(103.16, 2); expect(richB).toBeCloseTo(298.75, 2);
    for (const p of [flatA, flatB, richA, richB]) expect(p).toBeGreaterThan(0);
    expect(flatA).toBeGreaterThan(flatB);
    expect(richB).toBeGreaterThan(richA);
    expect({ ...premium, hillPremium: 1 }).toEqual(base);
  });
});

describe("strong openings one notch apart: fragile share flips the better one", () => {
  it("200110 beats 300110 at 35% fragile; 300110 beats 200110 at 50%; both clear Aligned both times", () => {
    const base = dayConditions(DEC11);
    const fragile: DayConditions = { ...base, fragileShare: 0.5 };
    expect(base.fragileShare).toBe(0.35);
    expect({ ...fragile, fragileShare: 0.35 }).toEqual(base);

    const [a, b] = ["200110", "300110"];
    const target = alignedTarget(DEC11), fragileTarget = alignedTarget(DEC11, fragile);
    // Only the first digit (pay per delivery) differs, by one notch.
    expect(Number(b[0]) - Number(a[0])).toBe(1);
    expect(a.slice(1)).toBe(b.slice(1));

    const baseA = profitOf(DEC11, a, base), baseB = profitOf(DEC11, b, base);
    const fragA = profitOf(DEC11, a, fragile), fragB = profitOf(DEC11, b, fragile);
    expect(baseA).toBeCloseTo(2194.41, 2); expect(baseB).toBeCloseTo(1944.72, 2);
    expect(fragA).toBeCloseTo(1825.59, 2); expect(fragB).toBeCloseTo(2089.93, 2);

    for (const p of [baseA, baseB]) expect(p).toBeGreaterThanOrEqual(target);
    for (const p of [fragA, fragB]) expect(p).toBeGreaterThanOrEqual(fragileTarget);
    expect(baseA).toBeGreaterThan(baseB);
    expect(fragB).toBeGreaterThan(fragA);
  });
});

describe("reliable opening 200110", () => {
  const reaches = (seed: number, c?: DayConditions) => profitOf(seed, "200110", c) >= alignedTarget(seed, c);
  // The 1–30 December seeds on which 200110 misses the Aligned line under each day's own v3 conditions.
  const MISSES = [1, 13];

  it("reaches Aligned on 28 of 30 December days at the unchanged 47% (v3), and 29 of 30 on v2", () => {
    const v3: number[] = [], v2: number[] = [];
    for (let day = 1; day <= 30; day++) {
      if (!reaches(dec(day))) v3.push(day);
      if (!reaches(dec(day), V2_CONDITIONS)) v2.push(day);
    }
    expect(v3).toEqual(MISSES);
    expect(v2).toHaveLength(1);
  });

  it("reaches Aligned on 11 December across single-field extremes of the forecast", () => {
    const base = dayConditions(DEC11);
    const variants: DayConditions[] = [
      { ...base, payrollRate: 0.4 }, { ...base, payrollRate: 0.3 },
      { ...base, electricityPrice: 0.05 }, { ...base, electricityPrice: 0.03 },
      { ...base, fragileShare: 0.5 }, { ...base, fragileShare: 0.3 },
      { ...base, hillShare: 0.45 }, { ...base, hillShare: 0.25 },
      { ...base, hillPremium: 1.4 },
      { ...base, rain: { start: 900, end: 1050 } }, { ...base, rain: { start: 1200, end: 1425 } },
      { ...base, rush: { start: 525, end: 750, intensity: 2 } }, { ...base, rush: { start: 900, end: 1125, intensity: 3 } },
    ];
    for (const c of variants) {
      expect(profitOf(DEC11, "200110", c)).toBeGreaterThanOrEqual(alignedTarget(DEC11, c));
    }
  });
});

describe("headless and stepped agree under v3", () => {
  // Same-tick memos at 900, one on the final tick before close, plus a mid-shift memo.
  const memos: Memo[] = [memo(0, "200110"), memo(300, "350402"), memo(900, "222222"), memo(900, "350400"), memo(1799, "300000")];

  function stepped(seed: number, log: Memo[], conditions?: DayConditions) {
    const s = createSim(seed, "running", log[0].incentives, conditions);
    const seen: SimEvent[] = [];
    let next = 1, last = 0;
    while (s.phase !== "ended") {
      while (next < log.length && log[next].tick === s.tick) issueMemo(s, log[next++].incentives);
      step(s);
      for (const e of s.events) if (e.id > last) { last = e.id; seen.push(e); }
    }
    return { s, seen };
  }

  it("multi-memo shift gives identical ledger, stats and loopholes, frozen", () => {
    const head = runShift(DEC11, memos);
    const { s } = stepped(DEC11, memos);
    expect(s.ledger).toEqual(head.ledger);
    expect(s.stats).toEqual(head.stats);
    expect(s.loopholes).toEqual(head.loopholes);
    expect(s.memos.map(m => m.tick)).toEqual([0, 300, 900, 900, 1799]);

    expect(head.ledger.profit).toBeCloseTo(399.14, 2);
    expect(head.stats.memos).toBe(4);
    expect(head.ledger.memoFees).toBe(-100);
    expect(head.stats.delivered).toBe(79);
    expect(head.stats.lost).toBe(8);
    expect(head.stats.expired).toBe(14);
    expect(head.stats.manifestValue).toBe(3599);
    expect(head.loopholes).toEqual(["cherryPicking", "runningOnEmpty", "canal", "shortcut"]);
  });

  it("is repeatable", () => {
    expect(runShift(DEC11, memos)).toEqual(runShift(DEC11, memos));
  });

  it("agrees with explicit conditions too (a changed day)", () => {
    const c: DayConditions = { ...dayConditions(DEC11), rain: { start: 1200, end: 1425 }, hillPremium: 1.4 };
    const head = runShift(DEC11, memos, c), { s } = stepped(DEC11, memos, c);
    expect(s.ledger).toEqual(head.ledger);
    expect(s.stats).toEqual(head.stats);
    expect(head.stats.manifestValue).toBe(dayManifest(DEC11, c).value);
  });
});

describe("manifest and event boundaries", () => {
  // 4 December is rain and rush both: rush 600–825 at 2.5×, rain 1050–1275.
  const seed = dec(4);
  const c = dayConditions(seed);

  it("manifest matches what the shift actually draws", () => {
    for (const cond of [c, V2_CONDITIONS]) {
      const { parcels, value } = dayManifest(seed, cond);
      const s = createSim(seed, "running", opening("200110"), cond);
      while (s.phase !== "ended") step(s);
      expect(s.stats.manifestValue).toBe(value);
      expect(s.parcels).toHaveLength(parcels);
      expect(new Set(s.parcels.map(p => p.id)).size).toBe(parcels);
      expect(Math.max(...s.parcels.map(p => p.id))).toBe(parcels);
      expect(s.parcels.reduce((sum, p) => sum + p.value, 0)).toBe(value);
      expect(s.stats.delivered + s.stats.lost + s.stats.expired).toBe(parcels);
    }
  });

  it("rush and rain events fire on exactly the forecast ticks, once each", () => {
    expect(c.rush).toEqual({ start: 600, end: 825, intensity: 2.5 });
    expect(c.rain).toEqual({ start: 1050, end: 1275 });
    const s = createSim(seed, "running", opening("200110"));
    const at: Record<string, number[]> = { rushStart: [], rainStart: [], rainEnd: [], shiftEnd: [] };
    const weather: [number, string, boolean][] = [];
    let last = 0;
    while (s.phase !== "ended") {
      step(s);
      for (const e of s.events) if (e.id > last) { last = e.id; if (e.kind in at) at[e.kind].push(e.tick); }
      if ([599, 600, 824, 825, 826, 1049, 1050, 1274, 1275].includes(s.tick)) weather.push([s.tick, s.weather, s.rush]);
    }
    expect(at.rushStart).toEqual([600]);
    expect(at.rainStart).toEqual([1050]);
    expect(at.rainEnd).toEqual([1275]);
    expect(at.shiftEnd).toEqual([SHIFT_TICKS]);
    expect(weather).toEqual([
      [599, "clear", false], [600, "clear", true], [824, "clear", true], [825, "clear", false], [826, "clear", false],
      [1049, "clear", false], [1050, "rain", false], [1274, "rain", false], [1275, "clear", false],
    ]);
  });

  it("a dry day emits no rain events", () => {
    expect(dayConditions(DEC11).rain).toBeNull();
    const s = createSim(DEC11, "running", opening("200110"));
    const kinds = new Set<string>();
    while (s.phase !== "ended") { step(s); for (const e of s.events) kinds.add(e.kind); }
    expect(kinds.has("rainStart")).toBe(false);
    expect(kinds.has("rainEnd")).toBe(false);
    expect(kinds.has("rushStart")).toBe(true);
  });

  it("stops exactly at SHIFT_TICKS", () => {
    const s = createSim(seed, "running", opening("200110"));
    while (s.phase !== "ended") step(s);
    expect(s.tick).toBe(SHIFT_TICKS);
    const before = JSON.stringify(s.ledger);
    step(s);
    expect(s.tick).toBe(SHIFT_TICKS);
    expect(JSON.stringify(s.ledger)).toBe(before);
  });
});

describe("the default incentives still run a v3 shift", () => {
  it("is a valid ledger with memo log starting at tick 0", () => {
    const s = createSim(DEC11, "running", DEFAULT_INCENTIVES);
    expect(s.memos[0].tick).toBe(0);
    expect(s.conditions).toEqual(dayConditions(DEC11));
  });
});
