import { describe, expect, it } from "vitest";
import { clockLabel, createSim, dailySeed, issueMemo, runShift, step } from "../index";
import { DEFAULT_INCENTIVES, SHIFT_TICKS, type Incentives, type Memo } from "../types";
import { centre, kind, routes, tile } from "../world";

const policy = (inc: Partial<Incentives> = {}): Incentives => ({ ...DEFAULT_INCENTIVES, perDelivery: 0, ...inc });
const measure = (inc: Partial<Incentives>) => runShift(42, [{ tick: 0, incentives: policy(inc) }]);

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
    const s = createSim(1337, "attract", policy());
    for (let n = 0; n < SHIFT_TICKS * 4; n++) step(s);
    expect(s.phase).toBe("attract");
    expect(s.parcels.length).toBeLessThanOrEqual(110);
    expect(s.parcels.at(-1)!.id).toBeGreaterThan(200);
    expect(s.events.length).toBeLessThanOrEqual(60);
    expect(s.events.filter(e => e.kind === "rainStart")).toHaveLength(4);
    expect(s.events.filter(e => e.kind === "rainEnd")).toHaveLength(4);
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
