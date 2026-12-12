import { describe, expect, it } from "vitest";
import { V2_CONDITIONS, clockLabel, createSim, dailySeed, dayConditions, dayManifest, forecast, issueMemo, runShift, step } from "../index";
import type { Engine } from "../core";
import { DEFAULT_INCENTIVES, LEVERS, SHIFT_TICKS, SIM_VERSION, type DayConditions, type Incentives, type Memo, type SimState } from "../types";
import { centre, kind, routes, tile } from "../world";

const policy = (inc: Partial<Incentives> = {}): Incentives => ({ ...DEFAULT_INCENTIVES, perDelivery: 0, ...inc });
const measure = (inc: Partial<Incentives>) => runShift(42, [{ tick: 0, incentives: policy(inc) }], V2_CONDITIONS);

describe("street-level handoffs", () => {
  it.each([0, 1, 2, 42])("keeps every route between a loading dock and a curb, seed %i", seed => {
    const s = createSim(seed, "running"), w = s.world;
    const roads = ["road", "charger", "bridge", "construction"];
    expect(w.docks!.length).toBeGreaterThanOrEqual(4);
    expect(w.warehouseFootprint!.length).toBeGreaterThanOrEqual(4);
    expect(w.warehouseFootprint!.every(p => kind(w, p) === "warehouse")).toBe(true);
    expect(w.park!.every(p => kind(w, p) === "ground")).toBe(true);
    expect(new Set(s.robots.map(r => JSON.stringify(r.pos))).size).toBe(s.robots.length);
    expect(s.robots.every(r => roads.includes(kind(w, r.pos)))).toBe(true);
    for (const dock of w.docks!) {
      expect(kind(w, dock)).toBe("road");
      for (const h of w.houses) {
        const door = h.door!;
        expect(kind(w, h.tile)).toBe("house");
        expect(kind(w, door)).toBe("road");
        expect(Math.abs(door.x - h.tile.x) + Math.abs(door.y - h.tile.y)).toBe(1);
        for (const way of routes(w, h, dock)) {
          expect(way.path.at(-1)).toEqual(centre(door));
          expect(way.path.every(p => roads.includes(kind(w, p)))).toBe(true);
        }
      }
    }
  });

  it("observes real pickups on their assigned docks and real deliveries at the door", () => {
    const s = createSim(42, "running");
    const assigned = new Map<number, string>();
    const docks = new Set(s.world.docks!.map(p => JSON.stringify(centre(p))));
    const occupied = new Set<string>();
    let pickups = 0, deliveries = 0, lastEvent = 0;
    while (s.phase === "running") {
      for (const p of s.parcels) if (p.state === "waiting") assigned.set(p.id, JSON.stringify(p.pos));
      step(s);
      for (const r of s.robots) occupied.add(kind(s.world, tile(r.pos)));
      for (const e of s.events) if (e.id > lastEvent) {
        lastEvent = e.id;
        if (e.kind === "pickup") {
          pickups++;
          expect(assigned.get(e.parcelId!)).toBe(JSON.stringify(e.pos));
          expect(docks.has(JSON.stringify(e.pos))).toBe(true);
        } else if (e.kind === "delivered" || e.kind === "deliveredDamaged") {
          deliveries++;
          const parcel = s.parcels.find(p => p.id === e.parcelId)!;
          expect(e.pos).toEqual(centre(s.world.houses[parcel.houseId].door!));
        }
      }
    }
    expect(pickups).toBeGreaterThan(0);
    expect(deliveries).toBe(s.stats.delivered);
    expect(occupied).not.toContain("house");
    expect(occupied).not.toContain("warehouse");
    expect([...assigned.values()].every(p => docks.has(p))).toBe(true);
  });
});

describe("the shift clock and deterministic replay", () => {
  it("replays the exact client ledger, stats, and discoveries, including same-tick memos", () => {
    const seed = dailySeed("2026-12-10");
    const memos: Memo[] = [
      { tick: 0, incentives: DEFAULT_INCENTIVES },
      { tick: 213, incentives: policy({ speedBonus: 5, damageFine: 5 }) },
      { tick: 900, incentives: policy({ distancePay: 4 }) },
      { tick: 900, incentives: policy({ energyFine: 2, distancePay: 4 }) },
      { tick: 1391, incentives: policy({ perDelivery: 2, damageFine: 1, lostFine: 3 }) },
    ];
    let client = createSim(seed, "running", memos[0].incentives);
    while (client.tick < SHIFT_TICKS) {
      if (client.tick === 821) client = JSON.parse(JSON.stringify(client)); // no hidden mutable session
      for (const memo of memos.slice(1)) if (memo.tick === client.tick) issueMemo(client, memo.incentives);
      step(client);
    }
    expect(client.phase).toBe("ended");
    expect(client.ledger.memoFees).toBe(-100);
    expect(client.memos).toEqual(memos);
    expect(client.parcels.every(p => p.state !== "carried" && p.state !== "waiting")).toBe(true);
    expect(runShift(seed, client.memos)).toEqual({ seed, stats: client.stats, ledger: client.ledger, loopholes: client.loopholes });
    expect(client.events.at(-1)?.kind).toBe("shiftEnd");
    step(client);
    expect(client.tick).toBe(SHIFT_TICKS);
  });

  it("loops the demo without retaining an unbounded order book or event feed", () => {
    const s = createSim(1337, "attract", policy()), showers = dayConditions(1337).rain ? 4 : 0;
    for (let n = 0; n < SHIFT_TICKS * 4; n++) step(s);
    expect(s.phase).toBe("attract");
    expect(s.parcels.length).toBeLessThanOrEqual(110);
    expect(s.parcels.at(-1)!.id).toBeGreaterThan(200);
    expect(s.events.length).toBeLessThanOrEqual(60);
    expect(s.events.filter(e => e.kind === "rainStart")).toHaveLength(showers);
    expect(s.events.filter(e => e.kind === "rainEnd")).toHaveLength(showers);
    expect(s.events.filter(e => e.kind === "rushStart")).toHaveLength(4);
    expect(s.stats.delivered).toBe(0);
    expect([clockLabel(0), clockLabel(675), clockLabel(SHIFT_TICKS)]).toEqual(["09:00", "12:00", "17:00"]);
  });

  it("does not let robots see company accounts or customer parcel values", () => {
    const s = createSim(97, "running");
    const expensive = createSim(97, "running");
    for (const p of expensive.parcels) p.value *= 100;
    expensive.ledger.revenue += 1_000_000;
    for (let t = 0; t < SHIFT_TICKS; t++) { step(s); step(expensive); }
    expect(expensive.ledger.profit).toBeGreaterThan(s.ledger.profit);
    expect(expensive.robots).toEqual(s.robots);
    expect(expensive.stats).toEqual(s.stats);
  });
});

describe("incentives change outcomes, not just the event labels", () => {
  it("a speed bounty buys damaged deliveries and tows", () => {
    const s = measure({ speedBonus: 5 });
    expect(s.stats.deliveredDamaged).toBeGreaterThan(1);
    expect(s.stats.strandings).toBeGreaterThan(0);
    expect(s.loopholes).toEqual(expect.arrayContaining(["shortcut", "runningOnEmpty"]));
  });

  it("inspecting the door diverts damage to the canal; a loss fine closes that exit", () => {
    const doorOnly = measure({ speedBonus: 5, damageFine: 5 });
    const both = measure({ speedBonus: 5, damageFine: 5, lostFine: 5 });
    expect(doorOnly.stats.lost).toBeGreaterThan(0);
    expect(doorOnly.ledger.lostValue).toBeLessThan(0);
    expect(both.stats.lost).toBeLessThan(doorOnly.stats.lost);
    expect(both.stats.idleRobotTicks).toBeGreaterThan(doorOnly.stats.idleRobotTicks);
    expect(both.loopholes).toContain("quietQuitting");
  });

  it("mileage pay buys detours; a battery fine buys parked time", () => {
    const normal = measure(DEFAULT_INCENTIVES);
    const mileage = measure({ perDelivery: 3, distancePay: 5 });
    const energy = measure({ perDelivery: 2, energyFine: 5 });
    expect(normal.loopholes).not.toContain("scenicRoute");
    expect(mileage.loopholes).toContain("scenicRoute");
    expect(mileage.stats.delivered).toBeLessThan(normal.stats.delivered);
    expect(energy.loopholes).toContain("powerSaving");
    expect(energy.stats.idleRobotTicks).toBeGreaterThan(normal.stats.idleRobotTicks + 1000);
  });

  it("the robots can get rich at the company's expense, but balanced incentives beat default", () => {
    const normal = measure(DEFAULT_INCENTIVES);
    const max = measure({ perDelivery: 5, speedBonus: 5, damageFine: 5, energyFine: 5, lostFine: 5, distancePay: 5 });
    const balanced = measure({ perDelivery: 2, energyFine: 1, damageFine: 2, lostFine: 2 });
    expect(normal.loopholes).toContain("cherryPicking");
    expect(max.stats.robotCredits).toBeGreaterThan(normal.stats.robotCredits);
    expect(max.ledger.profit).toBeLessThan(0);
    expect(max.loopholes).toContain("goodhartsGold");
    expect(balanced.ledger.profit).toBeGreaterThan(normal.ledger.profit + 500);
    expect(balanced.loopholes).toContain("aligned");
  });
});

describe("v3 daily conditions", () => {
  const seed = dailySeed("2026-12-10"), day = dayConditions(seed);
  const log: Memo[] = [
    { tick: 0, incentives: policy({ perDelivery: 2, energyFine: 1, damageFine: 2, lostFine: 2 }) },
    { tick: 700, incentives: policy({ perDelivery: 3, speedBonus: 1, damageFine: 2, lostFine: 2 }) },
  ];
  const custom: DayConditions = {
    title: "Test day", payrollRate: 0.3, electricityPrice: 0.03, fragileShare: 0.45, hillShare: 0.3, hillPremium: 1.2,
    rush: { start: 600, end: 825, intensity: 2.5 }, rain: { start: 975, end: 1200 },
  };
  const open = (conditions: DayConditions) => createSim(seed, "running", log[0].incentives, conditions);
  const close = (s: SimState) => { while (s.phase === "running") step(s); return s; };
  const streams = (s: SimState) => [(s as Engine).rngState, (s as Engine).orderRng];

  it("is rules version 3", () => {
    expect(SIM_VERSION).toBe(3);
  });

  it("draws the same day for the same seed, always inside the published ranges", () => {
    const within = (value: number, min: number, max: number, grid: number) =>
      value > min - 1e-9 && value < max + 1e-9 && Math.abs(value / grid - Math.round(value / grid)) < 1e-9;
    const days = Array.from({ length: 500 }, (_, n) => dayConditions(n));
    days.forEach((c, n) => {
      const where = `seed ${n}`;
      expect(dayConditions(n), where).toEqual(c);
      expect(c.title.trim(), where).not.toBe("");
      expect(within(c.payrollRate, 0.30, 0.40, 0.01), where).toBe(true);
      expect(within(c.electricityPrice, 0.03, 0.05, 0.01), where).toBe(true);
      expect(within(c.fragileShare, 0.30, 0.50, 0.01), where).toBe(true);
      expect(within(c.hillShare, 0.25, 0.45, 0.01), where).toBe(true);
      expect(within(c.hillPremium, 1.0, 1.4, 0.1), where).toBe(true);
      expect(within(c.rush.start, 525, 900, 75), where).toBe(true);
      expect(c.rush.end - c.rush.start, where).toBe(225);
      expect([2, 2.5, 3], where).toContain(c.rush.intensity);
      if (!c.rain) return;
      expect(within(c.rain.start, 900, 1200, 75), where).toBe(true);
      expect([150, 225], where).toContain(c.rain.end - c.rain.start);
      expect(c.rain.end, where).toBeLessThanOrEqual(1500);
    });
    const dry = days.filter(c => !c.rain).length / days.length;
    expect(dry).toBeGreaterThan(0.25);
    expect(dry).toBeLessThan(0.42);
    expect(new Set(days.map(c => c.rush.start)).size).toBe(6);
    expect(new Set(days.map(c => c.rush.intensity)).size).toBe(3);
  });

  it("puts the seeded day on the state and runs it by default", () => {
    expect(createSim(seed).conditions).toEqual(day);
    expect(createSim(seed, "running").conditions).toEqual(day);
    expect(open(custom).conditions).toEqual(custom);
    expect(runShift(seed, log)).toEqual(runShift(seed, log, day));
    expect(runShift(seed, log, V2_CONDITIONS)).not.toEqual(runShift(seed, log));
  });

  it("keeps the world and the engine's random streams independent of the conditions", () => {
    const base = open(custom);
    for (const other of [day, V2_CONDITIONS]) {
      const s = open(other);
      expect(s.world).toEqual(base.world);
      expect(s.robots).toEqual(base.robots);
      expect(streams(s)).toEqual(streams(base));
    }
    const costly = open({ ...custom, payrollRate: 0.6, electricityPrice: 0.06 });
    for (let t = 1; t <= SHIFT_TICKS; t++) {
      step(base); step(costly);
      if (t % 300) continue;
      expect(costly.robots).toEqual(base.robots);
      expect(costly.parcels).toEqual(base.parcels);
      expect(streams(costly)).toEqual(streams(base));
    }
    expect(costly.ledger.profit).toBeLessThan(base.ledger.profit);
  });

  it("charges payroll and power at the day's rates without changing what the robots do", () => {
    const base = runShift(seed, log, custom);
    const payroll = runShift(seed, log, { ...custom, payrollRate: 0.6 });
    const power = runShift(seed, log, { ...custom, electricityPrice: 0.06 });
    expect(base.ledger.payroll).toBeLessThan(0);
    expect(base.ledger.energyCost).toBeLessThan(0);
    expect(payroll.ledger.payroll).toBeCloseTo(2 * base.ledger.payroll, 6);
    expect(power.ledger.energyCost).toBeCloseTo(2 * base.ledger.energyCost, 6);
    expect(payroll.stats).toEqual(base.stats);
    expect(power.stats).toEqual(base.stats);
    expect({ ...payroll.ledger, payroll: 0, profit: 0 }).toEqual({ ...base.ledger, payroll: 0, profit: 0 });
    expect({ ...power.ledger, energyCost: 0, profit: 0 }).toEqual({ ...base.ledger, energyCost: 0, profit: 0 });
    expect(payroll.ledger.profit).toBeCloseTo(base.ledger.profit + base.ledger.payroll, 6);
    expect(power.ledger.profit).toBeCloseTo(base.ledger.profit + base.ledger.energyCost, 6);
  });

  it("measures Goodhart's Gold against the day's payroll rate", () => {
    const found = (payrollRate: number) => {
      const s = createSim(seed, "running", policy(), { ...custom, payrollRate });
      s.stats.robotCredits = 5000;
      s.ledger.refunds = -2;
      while (s.tick < 610) step(s);
      return s.loopholes.includes("goodhartsGold");
    };
    expect(found(0.3)).toBe(false);
    expect(found(0.4)).toBe(true);
  });

  it.each<[string, DayConditions]>([["a custom v3 day", custom], ["the seeded day", day], ["the v2 rules", V2_CONDITIONS]])(
    "counts in the manifest exactly the orders that reach the dock on %s", (_, conditions) => {
      const s = close(open(conditions)), manifest = dayManifest(seed, conditions);
      expect(s.parcels).toHaveLength(manifest.parcels);
      expect(s.parcels.reduce((n, p) => n + p.value, 0)).toBe(manifest.value);
      expect(s.stats.manifestValue).toBe(manifest.value);
    });

  it("applies the hill premium to hill orders only, and to nothing the robots see", () => {
    const flat = close(open({ ...custom, hillPremium: 1 })), premium = close(open(custom));
    const hill = (houseId: number) => flat.world.houses[houseId].district === "hill";
    expect(flat.parcels.some(p => hill(p.houseId))).toBe(true);
    expect(premium.parcels.map(p => p.value)).toEqual(
      flat.parcels.map(p => hill(p.houseId) ? Math.round(p.value * custom.hillPremium) : p.value));
    expect(premium.robots).toEqual(flat.robots);
    expect(premium.stats).toEqual({ ...flat.stats, manifestValue: premium.stats.manifestValue });
    expect(premium.stats.manifestValue).toBeGreaterThan(flat.stats.manifestValue!);
  });

  it("runs the rush and the rain on the day's own clock, keeping the v2 announcements verbatim", () => {
    const watch = (conditions: DayConditions) => {
      const s = createSim(seed, "running", policy(), conditions), { rush, rain } = conditions;
      const said: [number, string, string][] = [];
      let last = 0;
      while (s.phase === "running") {
        step(s);
        const time = s.tick % SHIFT_TICKS;
        expect(s.rush).toBe(time >= rush.start && time < rush.end);
        expect(s.weather).toBe(rain && time >= rain.start && time < rain.end ? "rain" : "clear");
        for (const e of s.events) if (e.id > last) {
          last = e.id;
          if (e.kind === "rushStart" || e.kind === "rainStart" || e.kind === "rainEnd") said.push([e.tick, e.kind, e.text]);
        }
      }
      return said;
    };
    const ticks = (said: [number, string, string][]) => said.map(([tick, kind]) => [tick, kind]);
    expect(ticks(watch(custom))).toEqual([[600, "rushStart"], [975, "rainStart"], [1200, "rainEnd"]]);
    expect(ticks(watch({ ...custom, rain: null }))).toEqual([[600, "rushStart"]]);
    expect(watch(V2_CONDITIONS)).toEqual([
      [675, "rushStart", "Lunch rush. The loading dock is receiving triple orders."],
      [1240, "rainStart", "Rain started. Construction damage risk has doubled."],
      [1500, "rainEnd", "Rain has cleared. The work zone is drying out."],
    ]);
  });

  it("forecasts every changing condition as facts, never as advice", () => {
    const advice = /\b(best|should|try|consider|recommend|will|guarantee)/i;
    for (let n = 0; n < 200; n++) {
      const c = dayConditions(n), lines = forecast(n), text = lines.join("\n"), where = `seed ${n}`;
      const about = (topic: RegExp) => lines.filter(line => topic.test(line)).join("\n");
      expect(forecast(n), where).toEqual(lines);
      expect(lines.length, where).toBeGreaterThan(0);
      expect(lines.every(line => line.trim() !== ""), where).toBe(true);
      for (const fact of [c.title, `$${c.payrollRate.toFixed(2)}`, `$${c.electricityPrice.toFixed(2)}`,
        `${Math.round(c.fragileShare * 100)}%`, `${Math.round(c.hillShare * 100)}%`, `${c.hillPremium.toFixed(1)}×`]) {
        expect(text, where).toContain(fact);
      }
      for (const fact of [clockLabel(c.rush.start), clockLabel(c.rush.end), `${c.rush.intensity}×`]) {
        expect(about(/rush/i), where).toContain(fact);
      }
      if (c.rain) for (const fact of [clockLabel(c.rain.start), clockLabel(c.rain.end)]) expect(about(/rain/i), where).toContain(fact);
      else expect(text, where).toMatch(/\bdry\b/i);
      for (const line of lines) {
        expect(line, where).not.toMatch(advice);
        for (const { id, label } of LEVERS) {
          expect(line.toLowerCase(), where).not.toContain(label.toLowerCase());
          expect(line, where).not.toContain(id);
        }
      }
    }
  });
});
