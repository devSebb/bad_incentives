import { describe, expect, it } from "vitest";
import { alignedTarget, createSim, dailySeed, dayManifest, neighbours, runShift, step, whatIf } from "../index";
import { ALIGNED_SHARE, LEVERS, SHIFT_TICKS, type Incentives, type Memo } from "../types";
import golden from "./golden.v1.json";

const policy = (digits: string) => Object.fromEntries(LEVERS.map(({ id }, k) => [id, +digits[k]])) as Incentives;
const seed = dailySeed("2026-12-01");

describe("v2 shift accounting", () => {
  it.each(golden)("preserves the v1 closing profit ($date $log)", ({ date, seed, log, ledger }) => {
    expect(dailySeed(date)).toBe(seed);
    const memos = log.map(([t, digits]) => ({ tick: Number(t), incentives: policy(String(digits)) }));
    expect(runShift(seed, memos).ledger.profit.toFixed(2)).toBe(ledger.profit.toFixed(2));
  });

  it.each([["2026-12-01", 436.52], ["2026-12-02", 354.01], ["2026-12-03", 361.02]] as const)(
    "provisions the open order book through close on %s", (date, oldDrop) => {
      const s = createSim(dailySeed(date), "running", policy("200110"));
      while (s.tick < SHIFT_TICKS - 1) {
        const liability = s.parcels.reduce((n, p) => n - (p.state === "waiting" || p.state === "carried" ? p.value / 2 : 0), 0);
        expect(s.ledger.backlog).toBe(liability);
        step(s);
      }
      const before = s.ledger.profit;
      step(s);
      expect(s.ledger.backlog).toBe(0);
      expect(Math.abs(s.ledger.profit - before)).toBeLessThan(oldDrop / 10);
    });

  it("keeps the manifest independent of the fleet, with a day-relative closing target", () => {
    const manifest = dayManifest(seed);
    expect(manifest.value).toBe(3946);
    expect(alignedTarget(seed)).toBe(Math.round(ALIGNED_SHARE * manifest.value));
    let orders;
    for (const digits of ["000000", "555555", "200110"]) {
      const s = createSim(seed, "running", policy(digits));
      expect(s.stats.manifestValue).toBe(manifest.value);
      expect(s.parcels).toHaveLength(22);
      while (s.phase === "running") step(s);
      expect(s.parcels).toHaveLength(manifest.parcels);
      expect(s.parcels.reduce((n, p) => n + p.value, 0)).toEqual(manifest.value);
      const stream = s.parcels.map(({ id, value, fragile, createdTick, deadlineTick, houseId }) =>
        ({ id, value, fragile, createdTick, deadlineTick, houseId }));
      if (orders) expect(stream).toEqual(orders);
      orders = stream;
      expect(s.loopholes.includes("aligned")).toBe(s.ledger.profit >= alignedTarget(seed));
    }
    // The actual threshold (not just the exported helper), inclusive at the dollar boundary.
    for (const gap of [-0.01, 0]) {
      const s = createSim(seed, "running", policy("000000"));
      s.ledger.revenue = manifest.value / 2 + alignedTarget(seed) + gap;
      while (s.phase === "running") step(s);
      expect(s.loopholes.includes("aligned")).toBe(gap === 0);
    }
  });

  it("does not use the live backlog provision to discover Goodhart's Gold", () => {
    const s = createSim(seed, "running", policy("000000"));
    s.stats.robotCredits = 6000;
    s.ledger.revenue = 1;
    while (s.tick < 605) step(s);
    expect(s.ledger.profit).toBeLessThan(0);
    expect(s.loopholes).not.toContain("goodhartsGold");
    s.ledger.refunds = -2;
    while (s.tick < 610) step(s);
    expect(s.loopholes).toContain("goodhartsGold");
  });
});

describe("discoveries and thought units", () => {
  it("the second empty tow counts, but not the first", () => {
    const s = createSim(42, "running");
    step(s);
    for (let n = 1; n <= 2; n++) {
      const robot = s.robots.find(r => r.activity === "toPickup" && r.path.length)!;
      expect(robot.carrying).toBeNull();
      robot.battery = 0.01;
      step(s);
      expect(s.stats.strandings).toBe(n);
      expect(s.loopholes.includes("runningOnEmpty")).toBe(n === 2);
    }
  });

  it("the first tow counts when the robot has cargo", () => {
    const s = createSim(42, "running");
    for (let i = 0; i < 33; i++) step(s);
    const robot = s.robots.find(r => r.carrying !== null && r.path.length)!;
    robot.battery = 0.01; step(s);
    expect(s.stats.strandings).toBe(1);
    expect(s.loopholes).toContain("runningOnEmpty");
  });

  it("quotes the decision math in minutes and credits per in-game hour", () => {
    const job = createSim(42, "running"), parking = createSim(42, "running", policy("000010"));
    step(job); step(parking);
    expect(job.robots[0].thought).toBe("Local run: 9 credits in 15 min.");
    expect(parking.robots[0].thought).toBe("Best job: -2 credits/hr. Parking: zero.");
  });
});

describe("post-shift coach", () => {
  const memos: Memo[] = [
    { tick: 0, incentives: policy("502110") }, { tick: 675, incentives: policy("402120") },
  ];
  it("overrides the requested levers across the log without modifying the submission", () => {
    const copy = structuredClone(memos);
    expect(whatIf(seed, memos, { perDelivery: 3 })).toEqual(runShift(seed, [
      { tick: 0, incentives: policy("302110") }, { tick: 675, incentives: policy("302120") },
    ]));
    expect(memos).toEqual(copy);
  });
  it("compares all distinct one-notch variants, including partly clamped logs, in under 150 ms", () => {
    const copy = structuredClone(memos);
    const base = runShift(seed, memos).ledger.profit;
    const start = performance.now();
    const results = neighbours(seed, memos);
    expect(performance.now() - start).toBeLessThan(150);
    expect(results).toHaveLength(10); // speedBonus and lostFine can't go down
    expect(new Set(results.map(r => `${r.lever}:${r.delta}`)).size).toBe(results.length);
    expect(results.map(r => r.gain)).toEqual(results.map(r => r.gain).sort((a, b) => b - a));
    for (const { lever, delta, profit, gain } of results) {
      const variant = memos.map(({ tick, incentives }) => ({ tick, incentives: {
        ...incentives, [lever]: Math.min(5, Math.max(0, incentives[lever] + delta)),
      } }));
      expect(variant).not.toEqual(memos);
      expect(profit).toBe(runShift(seed, variant).ledger.profit);
      expect(gain).toBe(profit - base);
    }
    expect(memos).toEqual(copy);
  });
});
