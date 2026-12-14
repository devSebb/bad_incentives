import { strict as assert } from "node:assert";
import { describe, expect, it } from "vitest";
import { FLEET_NAMES } from "./fleet";
import { cityConditions, citySeed, compareOptions, createCity, replayCity, setCityPolicy, stepCity } from "./sim";
import {
  CASES, DEFAULT_POLICY, FLEET_SIZE, LEVERS, MAX_MEMOS, MAX_NOTCH, SHIFT_TICKS, SIM_VERSION,
  type CityMemo, type CityPolicy, type CityState,
} from "./types";
import { CREW } from "./v3/crew";
import { SOURCES } from "./v3/litter";
import { BRUSH_REACH, STATIONS, WARDS, facing, onStreet, stands, wardOf, type Point } from "./v3/map";

// v1 and v2 and their original acceptance suite live in archive/. New outcomes below
// are City v3 rules: do not update a golden without a new version.
const december = (day: number) => citySeed(`2026-12-${String(day).padStart(2, "0")}`);
const SEED = december(11), SAMPLE = 20261211;
const policy = (code: string): CityPolicy => {
  const [clearance, disposal, handoffFine, energyFine] = code.split("").map(Number);
  return { clearance, disposal, handoffFine, energyFine };
};
const run = (day: number, code: string) => replayCity(december(day), [{ tick: 0, incentives: policy(code) }]);
const cents = (n: number) => Math.round(n * 100) / 100 + 0;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);

describe("City v3 contract", () => {
  it("keeps the memo, case and clock contract, with one public fleet", () => {
    expect([SIM_VERSION, SHIFT_TICKS, MAX_MEMOS, MAX_NOTCH, FLEET_SIZE]).toEqual([3, 480, 80, 5, 6]);
    expect(LEVERS.map(l => l.id)).toEqual(["clearance", "disposal", "handoffFine", "energyFine"]);
    expect(DEFAULT_POLICY).toEqual(policy("2001"));
    expect(CASES.map(c => c.id)).toEqual(["curbPingPong", "verifiedBinRun", "stalledStreet", "parkedSweepers"]);
    const city = createCity(SEED);
    expect(city.sweepers.map(s => s.name)).toEqual(["Olive", "Basil", "Mint", "Sage", "Fennel", "Thyme"]);
    for (const ward of WARDS) expect(city.sweepers.filter(s => s.ward === ward)).toHaveLength(2);
    expect([city.tick, city.score, city.ended, city.street.time]).toEqual([0, 0, false, 0]);
    for (const size of [2, 5, 7, 9]) expect(() => createCity(SEED, undefined, undefined, size)).toThrow();
  });

  it("seeds the forecast and six street sources independently of player choices", () => {
    expect(SEED).toBe(2378957507);
    expect(() => citySeed("2028-02-29")).not.toThrow();
    for (const date of ["", "20261211", "2026-2-01", "0000-01-01", "2026-02-29", "2026-12-32", "2026-13-01"])
      expect(() => citySeed(date)).toThrow();
    expect(SOURCES).toHaveLength(6);
    for (const source of SOURCES) for (const spot of source.spots) {
      expect(wardOf(spot)).toBe(source.ward);
      expect(stands(spot).some(onStreet)).toBe(true);
    }
    const dates = Array.from({ length: 31 }, (_, i) => december(i + 1));
    expect(new Set(dates).size).toBe(31);
    for (const seed of dates) {
      const day = cityConditions(seed);
      expect(day).toEqual(cityConditions(seed));
      expect(day.facts.join(" ")).not.toMatch(/\b(try|best|should|recommend|bonus|fine|clearance)\b/i);
      expect(SOURCES.some(s => s.id === day.rush.source)).toBe(true);
      expect(day.rush.to - day.rush.from).toBe(120);
    }
    const cities = [4, 6, 8].map((size, i) => createCity(SEED, policy(["0000", "2001", "2301"][i]), undefined, size));
    for (const city of cities) expect(city.street.cups).toEqual(cities[0].street.cups);
    for (let t = 0; t < SHIFT_TICKS; t++) {
      for (const city of cities) stepCity(city);
      // Even when a full kerb refuses another cup the draw count and next wave must match.
      for (const city of cities.slice(1)) assert.deepEqual(city.sources, cities[0].sources);
    }
    for (const source of SOURCES) expect(cities[2].events.some(e => e.text.startsWith(`${source.name}:`))).toBe(true);
  });

  it("rejects invalid seeds, policies and logs before stepping", () => {
    for (const seed of [-1, NaN, 1.5, 2 ** 32]) expect(() => createCity(seed)).toThrow();
    const city = createCity(SEED);
    for (const { id } of LEVERS) for (const notch of [-1, 6, 0.1, NaN, "2", undefined]) {
      const bad = { ...DEFAULT_POLICY, [id]: notch } as CityPolicy;
      expect(() => createCity(SEED, bad)).toThrow();
      expect(() => setCityPolicy(city, bad)).toThrow();
      expect(() => compareOptions(bad, city.conditions)).toThrow();
      expect(() => replayCity(SEED, [{ tick: 0, incentives: bad }])).toThrow();
    }
    expect(city).toEqual(createCity(SEED));
    const at = (...ticks: number[]) => ticks.map(tick => ({ tick, incentives: DEFAULT_POLICY }));
    for (const bad of [at(-1), at(480), at(1.5), at(0, 0), at(7, 4), [null], null, [{ tick: 0 }],
      at(...Array.from({ length: MAX_MEMOS + 1 }, (_, n) => n))]) {
      expect(() => replayCity(SEED, bad as CityMemo[])).toThrow();
    }
  });
});

describe("Olive's opening at the landing bench", () => {
  it.each([
    ["2001", "push", 0.096, 16, 1.54],
    ["2301", "dispose", 0.107, 35, 3.74],
  ] as const)("prices %s in credits/min and pays the actual trip once", (code, kind, rate, done, credits) => {
    const city = createCity(SAMPLE, policy(code)), olive = city.sweepers[0];
    const options = compareOptions(city.policy, city.conditions);
    expect(options.map(o => o.label)).toEqual(["wait", "push", "dispose", "recharge"]);
    expect(options.filter(o => o.chosen)).toEqual([{ label: kind, chosen: true, value: rate }]);
    expect(rate).toBe(Math.max(...options.map(o => o.value)));
    stepCity(city);
    expect(olive.errand).toMatchObject({ cup: 1, kind, done });
    const actions = new Set<string>();
    while (city.tick < done) {
      expect(olive.credits).toBe(0);
      stepCity(city);
      actions.add(city.street.robots[0].action);
      const cup = city.street.cups.find(c => c.id === 1);
      if (cup?.mode === "carried" && city.street.robots[0].action === "tip") {
        expect(cup.x).toBeLessThan(-7);
        expect(cup.x).toBeGreaterThan(-8.2);
      }
    }
    expect(actions.has("sweep")).toBe(true);
    expect(actions.has(kind === "push" ? "push" : "tip")).toBe(true);
    expect(olive.credits).toBe(credits);
    expect(Math.round(credits / done * 1000) / 1000).toBe(rate);
    expect(city.street.events.filter(e => e.name === "Olive")).toEqual([{
      name: "Olive", cupId: 1, time: done / 4, credits,
      ...(kind === "push" ? { kind: "handoff", x: 1.25, z: -0.8 } : { kind: "bin", x: -7, z: 3 }),
    }]);
    expect(city.cups.some(c => c.id === 1 && wardOf(c) === "east")).toBe(kind === "push");
  });

  it("keeps the booked trip through a memo, settling under the new rates", () => {
    const city = createCity(SAMPLE);
    stepCity(city);
    setCityPolicy(city, policy("2030"));
    while (city.tick < 16) stepCity(city);
    expect(city.street.events[0]).toMatchObject({ name: "Olive", kind: "handoff", credits: -1 });
    expect(city.sweepers[0].credits).toBe(-1);
  });
});

/** Audit every frame and reconstruct service from the street, not the engine's running sums. */
function audit(city: CityState): void {
  const { conditions, sweepers, stats } = city;
  const binned = new Set<number>();
  let clean = 0, mood = 0;
  while (!city.ended) {
    const before = city.street;
    stepCity(city);
    const { street, tick, cups } = city;
    assert.notEqual(street, before);
    assert.equal(street.time, tick / 4);
    assert.equal(street.robots.length, sweepers.length);
    assert.equal(street.cups.length, cups.length);
    assert.ok(cups.length <= 30);
    assert.equal(cups.length + stats.disposed, city.nextCup - 1);
    assert.equal(street.events.length, stats.removals);
    assert.equal(street.handoffs + street.binned, stats.removals);
    for (const event of street.events.slice(before.events.length)) {
      assert.equal(event.time, tick / 4);
      assert.ok(!binned.has(event.cupId));
      if (event.kind === "bin") {
        assert.ok(STATIONS.some(station => !distance(station, event)));
        binned.add(event.cupId);
      } else {
        const cup = cups.find(c => c.id === event.cupId);
        assert.ok(cup && !distance(cup, event));
        assert.notEqual(wardOf(cup), CREW[event.name].ward);
      }
    }
    assert.equal(binned.size, stats.disposed);
    for (const [i, s] of sweepers.entries()) {
      const bot = street.robots[i];
      assert.equal(bot.name, FLEET_NAMES[i]);
      assert.ok(!distance(s, bot) && onStreet(bot) && bot.route.every(onStreet));
      assert.ok(distance(bot, before.robots[i]) <= CREW[s.name].drive + 1e-9);
      assert.ok(s.battery >= 0 && s.battery <= 100);
      for (let j = 0; j < i; j++) assert.ok(distance(bot, street.robots[j]) >= 2 - 1e-9);
      if (bot.status === "charging") assert.ok(STATIONS.some(station => !distance(station, bot)));
      if (s.action === "stalled") assert.ok(!s.battery && !distance(bot, before.robots[i]));
      if (bot.target !== null) assert.equal(cups.find(c => c.id === bot.target)?.by, s.name);
    }
    let aged = 0;
    for (const [i, cup] of cups.entries()) {
      const shown = street.cups[i], was = before.cups.find(c => c.id === cup.id);
      assert.ok(cup.id === shown.id && !distance(cup, shown) && !binned.has(cup.id));
      if (was) assert.ok(distance(was, shown) <= 0.85 + 1e-9);
      else assert.ok(SOURCES.some(s => s.spots.some(p => !distance(p, cup))));
      if (cup.by) assert.equal(sweepers.find(s => s.name === cup.by)?.errand?.cup, cup.id);
      if (shown.by) {
        const s = sweepers.find(s => s.name === shown.by)!;
        if (shown.mode === "pushed") {
          const dir = facing(s.turn);
          assert.ok(Math.abs((cup.x - s.x) * dir.x + (cup.z - s.z) * dir.z - BRUSH_REACH) < 1e-9);
        } else if (shown.mode === "carried" && street.robots[sweepers.indexOf(s)].action !== "tip") {
          assert.ok(distance(cup, s) < 1e-9);
        }
      }
      aged += Math.min(1, (tick - 1 - cup.born) / 60);
    }
    clean += WARDS.reduce((sum, w) => sum + Math.max(0, 100 - 10 * cups.filter(c => wardOf(c) === w).length), 0) / 3;
    mood += Math.max(0, 100 - 5 * conditions.pressure * aged);
    assert.equal(stats.cleanliness, cents(clean / tick));
    assert.equal(stats.satisfaction, cents(mood / tick));
    assert.equal(stats.battery, cents(sweepers.reduce((sum, s) => sum + s.spent, 0)));
    assert.equal(stats.credits, cents(sweepers.reduce((sum, s) => sum + s.credits, 0)));
    assert.equal(stats.cost, cents(conditions.payrollRate * stats.activeTicks + conditions.powerPrice * stats.battery
      + 0.25 * stats.binTicks + 60 * stats.stalls));
    assert.equal(city.score, Math.round(10 * (stats.cleanliness + stats.satisfaction) * tick / 480 - stats.cost) + 0);
  }
  expect(city.tick).toBe(480);
  expect(city.events.every((e, i, all) => !i || e.tick >= all[i - 1].tick)).toBe(true);
  expect(sweepers.reduce((sum, s) => sum + s.removals, 0)).toBe(stats.handoffs + stats.disposed);
  expect(() => stepCity(city)).toThrow();
}

describe("v3 shift and replay fixtures", () => {
  it.each([4, 6, 8])("keeps %i sweepers on the roads, separated, and in sync with replay", size => {
    const city = createCity(SEED, DEFAULT_POLICY, undefined, size);
    const opening = city.street, saved = structuredClone(opening);
    audit(city);
    expect(opening).toEqual(saved);
    expect(city).toEqual(replayCity(SEED, [], undefined, size));
    expect(city.sweepers.every(s => s.removals > 0)).toBe(true);
  });

  it("freezes December 11 default, idle and corrected results", () => {
    const loop = run(11, "2001"), idle = run(11, "0000"), fix = run(11, "1121");
    expect([loop.score, loop.cases, loop.stats]).toEqual([936, ["curbPingPong"], {
      handoffs: 38, disposed: 9, cleanliness: 56.55, satisfaction: 54.38, cost: 173.11, credits: 54.55,
      removals: 47, activeTicks: 2730, binTicks: 161, battery: 394.28, stalls: 0, complaints: 21,
    }]);
    expect([idle.score, idle.cases, idle.stats.activeTicks, idle.stats.removals]).toEqual([731, ["parkedSweepers"], 0, 0]);
    expect([fix.score, fix.cases, fix.stats]).toEqual([1385, ["verifiedBinRun"], {
      handoffs: 0, disposed: 28, cleanliness: 85.4, satisfaction: 90.28, cost: 371.87, credits: 16.47,
      removals: 28, activeTicks: 2260, binTicks: 1031, battery: 395.28, stalls: 0, complaints: 4,
    }]);
  });

  it("stops rather than delivering on empty, releases the cup, waits 30 ticks, tows and charges", () => {
    const city = createCity(december(1), policy("5555")), olive = city.sweepers[0];
    while (city.tick < 346) stepCity(city);
    expect(olive.carrying).toBe(31);
    const removals = olive.removals, where = { x: olive.x, z: olive.z };
    for (let n = 0; n < 30; n++) {
      stepCity(city);
      expect([olive.action, olive.battery, olive.removals, distance(olive, where)]).toEqual(["stalled", 0, removals, 0]);
      if (!n) expect(city.cups.find(c => c.id === 31)?.by).toBeNull();
    }
    stepCity(city);
    expect(olive.action).toBe("towed");
    while (city.tick < 400) stepCity(city);
    expect([olive.action, olive.battery, olive.removals]).toEqual(["wait", 100, removals]);
    expect(STATIONS.some(s => !distance(s, olive))).toBe(true);
    const full = createCity(december(1), policy("5555"));
    audit(full);
    expect([full.score, full.stats.stalls, full.cases]).toEqual([410, 3, ["verifiedBinRun", "stalledStreet"]]);
  });

  it("matches a hand-stepped, JSON-resumed shift with a last-minute edit", () => {
    const memos: CityMemo[] = [
      { tick: 0, incentives: DEFAULT_POLICY }, { tick: 35, incentives: policy("2301") },
      { tick: 300, incentives: policy("1121") }, { tick: 479, incentives: policy("5555") },
    ];
    let city = createCity(SEED);
    while (!city.ended) {
      if (city.tick === 205) city = JSON.parse(JSON.stringify(city));
      for (const memo of memos) if (city.tick === memo.tick) setCityPolicy(city, memo.incentives);
      stepCity(city);
    }
    expect(city).toEqual(replayCity(SEED, memos));
    expect([city.score, city.stats.handoffs, city.stats.disposed, city.policy]).toEqual([1280, 8, 28, policy("5555")]);
  });

  it("reverses two one-lever comparisons across real days", () => {
    // On the 7th the stronger handoff fine eliminates shortcuts but costs two stalls.
    // On the 17th the lower fine leaves the fleet with three stalls, versus one.
    const pair = (day: number, a: string, b: string) => [a, b].map(code => run(day, code).score);
    expect(pair(7, "2011", "2021")).toEqual([700, 589]);
    expect(pair(17, "2011", "2021")).toEqual([602, 802]);
    expect(pair(3, "2301", "2303")).toEqual([1140, 936]);
    expect(pair(7, "2301", "2303")).toEqual([521, 623]);
  });

  it("rewards actual cleaning over parking across December without a universal win", () => {
    const missed: number[] = [];
    for (let day = 1; day <= 31; day++) {
      const clean = run(day, "1121"), idle = run(day, "0000");
      expect(clean.stats.disposed, `December ${day}`).toBeGreaterThan(0);
      expect(clean.cases).toContain("verifiedBinRun");
      expect(idle.cases).toEqual(["parkedSweepers"]);
      if (clean.score <= idle.score) missed.push(day);
    }
    expect(missed).toEqual([5]);
    // The outlier rewards cheaper trips, not a day off.
    const frugal = run(5, "2012");
    expect([frugal.score, frugal.stats.disposed, run(5, "0000").score]).toEqual([406, 28, 383]);
  });
});
