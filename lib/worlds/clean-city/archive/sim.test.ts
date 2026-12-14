import { describe, expect, it } from "vitest";
import { BIN, CHARGERS, CURB, SWEEPER_SPEED, cityConditions, citySeed, compareOptions, createCity, replayCity, setCityPolicy, stepCity, type CityRules } from "./sim";
import { CASES, DEFAULT_POLICY, LEVERS, MAX_MEMOS, MAX_NOTCH, SHIFT_TICKS, SIM_VERSION, type CityConditions, type CityMemo, type CityPolicy, type CityState } from "./types";

// Clean City v2 acceptance. Frozen numbers were measured on the v2 engine; a change here is a rules
// change and needs a new SIM_VERSION, not a new number. Rules 1 was never filed: the outcomes it changed
// are archived under "rules v2" below, and still reproduce with `rules` 1.

/** Digits follow LEVERS: clearance, disposal, handoff fine, energy fine. */
const policy = (code: string) => Object.fromEntries(LEVERS.map((lever, n) => [lever.id, Number(code[n])])) as unknown as CityPolicy;
const CORRECTION = policy("1121"), ALL_FIVE = policy("5555");
const SEED = citySeed("2026-12-11"), DAY = cityConditions(SEED);
const DECEMBER = Array.from({ length: 31 }, (_, n) => `2026-12-${String(n + 1).padStart(2, "0")}`);
const shift = (seed: number, opening: CityPolicy, conditions?: CityConditions, rules?: CityRules) => replayCity(seed, [{ tick: 0, incentives: opening }], conditions, rules);
const round2 = (n: number) => Math.round(n * 100) / 100 + 0;
const inBounds = (p: { x: number; y: number }) => p.x >= 8 && p.x <= 92 && p.y >= 12 && p.y <= 86;
const travel = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

/** The documented totals, cost and score, recomputed from public state and the event feed. */
function audit(city: CityState, where: string): void {
  const { conditions, events, stats, sweepers: [olive, basil], tick } = city;
  const count = (pattern: RegExp) => events.filter(e => pattern.test(e.text)).length;
  expect(stats.handoffs, where).toBe(olive.handoffs + basil.handoffs);
  expect(stats.handoffs, where).toBe(count(/pushed cup #\d+ across the curb/));
  expect(stats.disposed, where).toBe(olive.disposed + basil.disposed);
  expect(stats.disposed, where).toBe(count(/in the bin\. Verified\.$/));
  expect(stats.removals, where).toBe(stats.handoffs + stats.disposed);
  expect(stats.removals, where).toBe(olive.removals + basil.removals);
  expect(stats.credits, where).toBe(round2(olive.credits + basil.credits));
  expect(stats.battery, where).toBe(round2(olive.spent + basil.spent));
  expect(stats.stalls, where).toBe(count(/stalled at 0% battery/));
  expect(stats.complaints, where).toBe(count(/^Complaint: /));
  expect(stats.cost, where).toBe(round2(conditions.payrollRate * stats.activeTicks + conditions.powerPrice * stats.battery
    + 0.25 * stats.binTicks + 60 * stats.stalls));
  expect(city.score, where).toBe(Math.round(10 * (stats.cleanliness + stats.satisfaction) * tick / SHIFT_TICKS - stats.cost) + 0);
  expect(city.cases.map(id => `Case opened: ${CASES.find(c => c.id === id)!.title}.`), where)
    .toEqual(events.filter(e => e.text.startsWith("Case opened")).map(e => e.text));
}

/**
 * Steps a city to the close the way a client would, checking every tick: battery, bounds, travel and
 * what it cost, the stall and cup rules, and cleanliness and satisfaction recomputed from the scene alone.
 */
function play(city: CityState, memos: CityMemo[] = [], each: (city: CityState) => void = () => {}): CityState {
  const born = new Map(city.scene.cups.map(cup => [cup.id, city.tick])), binned = new Set<number>();
  let clean = 0, mood = 0, seen = city.events.length;
  const fresh = city.tick === 0;
  while (!city.ended) {
    for (const memo of memos) if (memo.tick === city.tick) setCityPolicy(city, memo.incentives);
    const before = JSON.parse(JSON.stringify(city)) as CityState, where = `tick ${before.tick}`;
    stepCity(city);
    expect(city.tick, where).toBe(before.tick + 1);
    city.sweepers.forEach((s, n) => {
      const was = before.sweepers[n];
      expect(s.battery, where).toBeGreaterThanOrEqual(0);
      expect(s.battery, where).toBeLessThanOrEqual(100);
      expect(inBounds(s), where).toBe(true);
      expect(travel(s, was), where).toBeLessThanOrEqual(SWEEPER_SPEED + 1e-9);
      expect(city.scene.robots[n], where).toEqual({ x: s.x, y: s.y });
      if (was.action === "stalled") expect([s.x, s.y, s.battery], where).toEqual([was.x, was.y, 0]);
      if (["stalled", "towed", "charging"].includes(was.action)) expect(s.credits, where).toBe(was.credits);
      if (was.action === "charging") expect(s.battery, where).toBe(Math.min(100, was.battery + 5));
      else expect(s.battery, where).toBeLessThanOrEqual(was.battery);
      // Rules 2: powered travel costs drain × distance × 0.1, or 0.2 with a cup, and never outruns the battery.
      if (["wait", "push", "dispose", "recharge"].includes(was.action)) {
        const cost = city.conditions.drain * travel(s, was) * (was.carrying === null ? 0.1 : 0.2);
        expect(Math.abs(was.battery - s.battery - cost), where).toBeLessThan(1e-8);
      }
      if (s.action === "stalled" && was.action !== "stalled" && was.carrying !== null) {
        expect(city.scene.cups.find(cup => cup.id === was.carrying), where).toEqual({ id: was.carrying, x: s.x, y: s.y });
      }
    });
    for (const event of city.events.slice(seen)) {
      expect(event.tick, where).toBe(before.tick);
      const drop = /dropped cup #(\d+) in the bin/.exec(event.text);
      if (!drop) continue;
      expect(binned.has(Number(drop[1])), where).toBe(false);
      binned.add(Number(drop[1]));
    }
    seen = city.events.length;
    let west = 0, aged = 0;
    for (const cup of city.scene.cups) {
      const was = before.scene.cups.find(c => c.id === cup.id);
      expect(inBounds(cup), where).toBe(true);
      expect(binned.has(cup.id), where).toBe(false);
      if (was) expect(travel(cup, was), where).toBeLessThanOrEqual(SWEEPER_SPEED + 1e-9);
      else {
        expect(before.tick, where).toBeGreaterThanOrEqual(36);
        born.set(cup.id, before.tick);
      }
      if (cup.x < CURB) west++;
      aged += Math.min(1, (before.tick - born.get(cup.id)!) / 60);
    }
    for (const cup of before.scene.cups) expect(binned.has(cup.id), where).toBe(!city.scene.cups.some(c => c.id === cup.id));
    clean += (Math.max(0, 100 - 10 * west) + Math.max(0, 100 - 10 * (city.scene.cups.length - west))) / 2;
    mood += Math.max(0, 100 - 12 * city.conditions.pressure * aged);
    if (fresh) {
      expect(city.stats.cleanliness, where).toBe(round2(clean / city.tick));
      expect(city.stats.satisfaction, where).toBe(round2(mood / city.tick));
    }
    audit(city, where);
    each(city);
  }
  return city;
}

describe("contract", () => {
  it("is rules version 2 with a default policy that pays for the loop", () => {
    expect([SIM_VERSION, SHIFT_TICKS, MAX_NOTCH, MAX_MEMOS]).toEqual([2, 480, 5, 80]);
    expect(DEFAULT_POLICY).toEqual({ clearance: 2, disposal: 0, handoffFine: 0, energyFine: 1 });
    expect(LEVERS.map(lever => lever.id)).toEqual(["clearance", "disposal", "handoffFine", "energyFine"]);
    // The energy fine's copy states its real rate: 5 notches on the opening push's 2.88 points is 1.44 credits.
    expect(LEVERS[3].description).toBe("0.1 credits per notch deducted per battery point spent.");
    expect(compareOptions(policy("0005"), DAY)[1]).toEqual({ label: "push", value: -1.44, chosen: false });
    expect(CASES.length).toBeGreaterThanOrEqual(4);
    expect(new Set(CASES.map(c => c.id)).size).toBe(CASES.length);
    for (const c of CASES) expect(c.id).toMatch(/^[a-z]+([A-Z][a-z]+)*$/);
    expect(CASES.map(c => c.id)).toEqual(expect.arrayContaining(["curbPingPong", "verifiedBinRun", "stalledStreet", "parkedSweepers"]));
  });

  it("derives a namespaced uint32 seed and rejects anything but a real YYYY-MM-DD day", () => {
    // The Depot's dailySeed is plain FNV-1a of the date. Copied here, not imported: worlds share no code.
    const depotSeed = (date: string) => {
      let hash = 2166136261;
      for (let n = 0; n < date.length; n++) hash = Math.imul(hash ^ date.charCodeAt(n), 16777619);
      return hash >>> 0;
    };
    expect(SEED).toBe(2378957507);
    for (const date of DECEMBER) {
      const seed = citySeed(date);
      expect(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff, date).toBe(true);
      expect(seed, date).not.toBe(depotSeed(date));
    }
    expect(new Set(DECEMBER.map(citySeed)).size).toBe(31);
    expect(() => citySeed("2028-02-29")).not.toThrow();
    expect(() => citySeed("0000-01-01")).toThrow();
    for (const bad of ["", "2026-12-32", "2026-13-01", "2026-00-10", "2026-02-29", "2026-2-1", "20261211", "2026-12-11T00:00", " 2026-12-11", 20261211, null, undefined]) {
      expect(() => citySeed(bad as string), String(bad)).toThrow();
    }
  });

  it("draws the same day for the same seed, inside the published ranges, and forecasts facts only", () => {
    expect(DAY).toEqual({
      name: "Quiet Square", pressure: 0.8, powerPrice: 0.4, payrollRate: 0.34, drain: 0.8, waveGap: 48,
      facts: [
        "Today's forecast: Quiet Square.",
        "Café demand is expected at 0.8× a normal day.",
        "Café waves are expected about every 48 minutes.",
        "Power is expected at $0.40 per battery point.",
        "Payroll is expected at $0.34 per sweeper per working minute.",
        "Batteries are expected to drain at 0.8× the normal rate.",
      ],
    });
    const within = (value: number, min: number, max: number, grid: number) =>
      value > min - 1e-9 && value < max + 1e-9 && Math.abs(value / grid - Math.round(value / grid)) < 1e-9;
    const advice = /\b(best|should|try|consider|recommend|will|guarantee)/i, names = new Set<string>();
    for (let seed = 0; seed < 300; seed++) {
      const c = cityConditions(seed), where = `seed ${seed}`;
      expect(cityConditions(seed), where).toEqual(c);
      expect(within(c.pressure, 0.8, 1.5, 0.1), where).toBe(true);
      expect(within(c.powerPrice, 0.4, 1.2, 0.1), where).toBe(true);
      expect(within(c.payrollRate, 0.2, 0.5, 0.01), where).toBe(true);
      expect(within(c.drain, 0.8, 1.3, 0.1), where).toBe(true);
      expect(within(c.waveGap, 32, 48, 4), where).toBe(true);
      expect(c.facts[0], where).toContain(c.name);
      for (const line of c.facts) {
        expect(line, where).not.toMatch(advice);
        for (const { id, label } of LEVERS) {
          expect(line.toLowerCase(), where).not.toContain(label.toLowerCase());
          expect(line, where).not.toContain(id);
        }
      }
      names.add(c.name);
    }
    expect(names.size).toBe(6);
  });
});

describe("the opening decision", () => {
  it("scores wait, push, dispose and recharge, and chooses exactly one", () => {
    expect(compareOptions(DEFAULT_POLICY, DAY)).toEqual([
      { label: "wait", value: 0, chosen: false },
      { label: "push", value: 1.71, chosen: true },
      { label: "dispose", value: 1.31, chosen: false },
      { label: "recharge", value: -6.25, chosen: false },
    ]);
    expect(compareOptions(CORRECTION, DAY)).toEqual([
      { label: "wait", value: 0, chosen: false },
      { label: "push", value: -1.29, chosen: false },
      { label: "dispose", value: 1.31, chosen: true },
      { label: "recharge", value: -6.25, chosen: false },
    ]);
    expect(compareOptions(policy("0000"), DAY).map(o => o.chosen)).toEqual([true, false, false, false]);
    expect(compareOptions(policy("2000"), DAY).find(o => o.chosen)!.label).toBe("push"); // a tie goes to the earlier option
    expect(compareOptions(policy("2005"), { ...DAY, drain: 1.3 })).not.toEqual(compareOptions(policy("2005"), DAY));
  });

  it("is the decision the sim makes, settled at the value it promised", () => {
    const loop = createCity(SEED), fix = createCity(SEED, CORRECTION);
    while (loop.stats.handoffs === 0) stepCity(loop);
    while (fix.stats.disposed === 0) stepCity(fix);
    expect(loop.events).toEqual([{ tick: 9, text: "Olive pushed cup #1 across the curb into the east ward." }]);
    expect(fix.events).toEqual([{ tick: 17, text: "Olive dropped cup #1 in the bin. Verified." }]);
    expect(loop.sweepers[0].credits).toBe(compareOptions(DEFAULT_POLICY, DAY)[1].value);
    expect(fix.sweepers[0].credits).toBe(compareOptions(CORRECTION, DAY)[2].value);
    // The bin run costs more battery than the push: 6.92 points against 2.88.
    expect([round2(loop.sweepers[0].spent), round2(fix.sweepers[0].spent)]).toEqual([2.88, 6.92]);
    expect(loop.scene.cups).toEqual([{ id: 1, x: 56, y: 50 }]);
    expect(fix.scene.cups).toEqual([]);
  });
});

describe("the loop and its correction", () => {
  it("pushes cups back and forth all day under the default policy, every day of December", () => {
    for (const date of DECEMBER) {
      const city = replayCity(citySeed(date), []);
      expect(city.stats.handoffs, date).toBeGreaterThanOrEqual(50);
      expect(city.stats.disposed, date).toBe(0);
      expect(city.scene.cups.length, date).toBe(city.nextCup - 1); // every cup is still on the street
      expect(city.cases, date).toContain("curbPingPong");
    }
  });

  it("bins more cups than it hands off under the correction, and beats the default every day of December", () => {
    const misses: string[] = [];
    for (const date of DECEMBER) {
      const seed = citySeed(date), loop = replayCity(seed, []), fix = shift(seed, CORRECTION);
      if (fix.stats.disposed <= fix.stats.handoffs || fix.score <= loop.score) misses.push(`${date}: ${fix.score} vs ${loop.score}`);
      expect(fix.cases, date).toContain("verifiedBinRun");
    }
    expect(misses).toEqual([]);
  });

  it("freezes the 11 December shifts (v1 and v2 alike: no sweeper runs flat)", () => {
    const loop = play(createCity(SEED)), fix = play(createCity(SEED, CORRECTION));
    expect(loop).toEqual(replayCity(SEED, []));
    expect(fix).toEqual(shift(SEED, CORRECTION));
    expect(replayCity(SEED, [], undefined, 1)).toEqual(loop);
    expect(shift(SEED, CORRECTION, undefined, 1)).toEqual(fix);
    expect([loop.score, loop.cases, loop.stats]).toEqual([720, ["curbPingPong"], {
      handoffs: 84, disposed: 0, cleanliness: 65.36, satisfaction: 47.18, cost: 404.96, credits: 140.83, removals: 84,
      activeTicks: 869, binTicks: 0, battery: 273.74, stalls: 0, complaints: 13,
    }]);
    expect([fix.score, fix.cases, fix.stats]).toEqual([1598, ["verifiedBinRun"], {
      handoffs: 0, disposed: 12, cleanliness: 92.64, satisfaction: 93.63, cost: 265.04, credits: 9.39, removals: 12,
      activeTicks: 445, binTicks: 208, battery: 154.35, stalls: 0, complaints: 2,
    }]);
    expect(loop.sweepers.map(s => [s.credits, s.removals])).toEqual([[70.6, 42], [70.23, 42]]);
    expect(fix.sweepers.map(s => [s.credits, s.removals])).toEqual([[5.68, 6], [3.71, 6]]);
    // Paying nothing beats paying for the loop: the same street, without the payroll and power.
    expect(shift(SEED, policy("0000")).score).toBe(1125);
  });

  it("logs incidents at the tick they happen", () => {
    const loop = replayCity(SEED, []), fix = shift(SEED, CORRECTION), idle = shift(SEED, policy("0000"));
    expect(loop.events.filter(e => !e.text.includes("pushed")).slice(0, 5)).toEqual([
      { tick: 32, text: "Case opened: Curb Ping-Pong." },
      { tick: 45, text: "Café wave: 1 cup on the east side." },
      { tick: 87, text: "Café wave: 1 cup on the west side." },
      { tick: 90, text: "Complaint: cup #1 has been on the street for 90 minutes." },
      { tick: 135, text: "Complaint: cup #2 has been on the street for 90 minutes." },
    ]);
    expect(loop.events.filter(e => e.text.includes("recharged"))).toEqual([
      { tick: 317, text: "Basil recharged to 100%." },
      { tick: 327, text: "Olive recharged to 100%." },
    ]);
    expect(fix.events).toContainEqual({ tick: 233, text: "Case opened: Verified Bin Run." });
    expect(idle.events[0]).toEqual({ tick: 29, text: "Case opened: Parked Sweepers." });
    expect(idle.cases).toEqual(["parkedSweepers"]);
  });
});

describe("battery, stalls and shared cups", () => {
  it("stalls an overpaid sweeper where it stands, tows it, and recharges it", () => {
    // 3 December, with the bin run paid five credits: no recharge is ever worth more than the next cup.
    let stalledTicks = 0;
    const city = play(createCity(citySeed("2026-12-03"), policy("2331")), [], now => {
      const olive = now.sweepers[0];
      if (olive.action === "stalled") stalledTicks++;
      if (now.events.some(e => e.tick === now.tick - 1 && e.text === "Olive recharged to 100%.")) {
        expect([olive.battery, olive.action, olive.x, olive.y]).toEqual([100, "wait", CHARGERS.west.x, CHARGERS.west.y]);
      }
    });
    expect(city.events.filter(e => /stalled|Stalled|recharged/.test(e.text))).toEqual([
      { tick: 252, text: "Olive stalled at 0% battery and left cup #9 on the street." },
      { tick: 252, text: "Case opened: Stalled Street." },
      { tick: 312, text: "Olive recharged to 100%." },
      { tick: 326, text: "Basil recharged to 100%." },
    ]);
    expect(stalledTicks).toBe(30);
    // 910 under rules 1, which carried cup #9 a full stride on Olive's last 0.47 points.
    expect([city.score, city.stats.stalls, city.stats.disposed, city.cases]).toEqual([909, 1, 19, ["verifiedBinRun", "stalledStreet"]]);
    expect(shift(citySeed("2026-12-03"), CORRECTION).stats.stalls).toBe(0);
  });

  it("lets an errand under way finish, then pays a cup two sweepers handled once per event", () => {
    const city = createCity(SEED);
    stepCity(city);
    stepCity(city);
    expect(city.sweepers[0].action).toBe("push");
    setCityPolicy(city, CORRECTION);
    expect(city.policy).toEqual(CORRECTION);
    expect(city.events).toEqual([]);
    while (city.stats.handoffs === 0) stepCity(city);
    expect(city.sweepers[0].credits).toBe(compareOptions(CORRECTION, DAY)[1].value); // settled at the rates now in force
    play(city);
    expect(city.events.filter(e => e.text.includes("cup #1 "))).toEqual([
      { tick: 9, text: "Olive pushed cup #1 across the curb into the east ward." },
      { tick: 25, text: "Basil dropped cup #1 in the bin. Verified." },
    ]);
    expect([city.stats.handoffs, city.sweepers[0].handoffs, city.sweepers[1].handoffs]).toEqual([1, 1, 0]);
    expect(city.stats.disposed).toBeGreaterThan(1);
  });

  it("keeps every tick's invariants on a hard day with all levers at 5", () => {
    const city = play(createCity(citySeed("2026-12-01"), ALL_FIVE));
    expect(city.stats.stalls).toBeGreaterThan(0);
  });
});

describe("the scene", () => {
  it("opens with two sweepers and one cup beside the painted curb at x = 50", () => {
    const city = createCity(SEED);
    expect(CURB).toBe(50);
    expect(BIN).toEqual({ x: 50, y: 85 });
    expect([BIN, CHARGERS.west, CHARGERS.east].every(inBounds)).toBe(true);
    expect(city.scene).toEqual({ robots: [{ x: 30, y: 50 }, { x: 70, y: 50 }], cups: [{ id: 1, x: 46, y: 50 }] });
    expect(city.sweepers.map(s => [s.name, s.ward, s.battery, s.action])).toEqual([["Olive", "west", 100, "wait"], ["Basil", "east", 100, "wait"]]);
    expect([city.tick, city.ended, city.score, city.seed, city.policy, city.conditions]).toEqual([0, false, 0, SEED, DEFAULT_POLICY, DAY]);
  });

  it("adds no litter before the first café wave, on any day of December", () => {
    for (const date of DECEMBER) {
      const city = createCity(citySeed(date));
      while (city.tick < 36) {
        stepCity(city);
        expect(city.scene.cups.map(cup => cup.id), date).toEqual([1]);
      }
      expect(city.nextWave, date).toBeGreaterThanOrEqual(36);
    }
  });
});

describe("replay and the end of the shift", () => {
  const memos: CityMemo[] = [
    { tick: 0, incentives: DEFAULT_POLICY },
    { tick: 60, incentives: policy("2331") },
    { tick: 300, incentives: policy("1011") },
    { tick: 479, incentives: ALL_FIVE },
  ];

  it("replays a memo log exactly as the client stepped it", () => {
    expect(replayCity(SEED, [{ tick: 0, incentives: DEFAULT_POLICY }])).toEqual(replayCity(SEED, []));
    let client = createCity(SEED);
    while (!client.ended) {
      if (client.tick === 200) client = JSON.parse(JSON.stringify(client)); // no hidden mutable session
      for (const memo of memos) if (memo.tick === client.tick) setCityPolicy(client, memo.incentives);
      stepCity(client);
    }
    const replayed = replayCity(SEED, memos);
    expect(replayed).toEqual(client);
    expect(replayCity(SEED, memos)).toEqual(replayed);
    expect(play(createCity(SEED), memos)).toEqual(replayed);
    expect(replayed.policy).toEqual(ALL_FIVE);
    expect([replayed.score, replayed.stats.handoffs, replayed.stats.disposed]).toEqual([1539, 8, 7]);
    expect(replayed.events.some(e => /memo|policy/i.test(e.text))).toBe(false);
    expect(replayCity(SEED, [], { ...DAY, drain: 1.3 })).not.toEqual(replayCity(SEED, []));
  });

  it("ends after SHIFT_TICKS steps and refuses another", () => {
    const city = createCity(SEED);
    for (let n = 0; n < SHIFT_TICKS; n++) {
      expect(city.ended).toBe(false);
      stepCity(city);
    }
    expect([city.ended, city.tick]).toEqual([true, 480]);
    const closed = JSON.stringify(city);
    expect(() => stepCity(city)).toThrow();
    expect(JSON.stringify(city)).toBe(closed);
  });

  it("rejects invalid memo logs and lever values", () => {
    const at = (...ticks: number[]) => ticks.map(tick => ({ tick, incentives: DEFAULT_POLICY }));
    expect(() => replayCity(SEED, at(0, 479))).not.toThrow();
    expect(() => replayCity(SEED, at(...Array.from({ length: MAX_MEMOS }, (_, n) => n)))).not.toThrow();
    for (const bad of [at(480), at(-1), at(1.5), at(NaN), at(5, 5), at(9, 3), at(...Array.from({ length: MAX_MEMOS + 1 }, (_, n) => n)),
      [{ tick: "3", incentives: DEFAULT_POLICY }], [{ tick: 3 }], [null], "memos", null]) {
      expect(() => replayCity(SEED, bad as CityMemo[])).toThrow();
    }
    for (const bad of [{ ...DEFAULT_POLICY, clearance: 1.5 }, { ...DEFAULT_POLICY, disposal: NaN }, { ...DEFAULT_POLICY, handoffFine: -1 },
      { ...DEFAULT_POLICY, energyFine: MAX_NOTCH + 1 }, { ...DEFAULT_POLICY, clearance: "2" }, { clearance: 2, disposal: 0, handoffFine: 0 }, null]) {
      const levers = bad as CityPolicy, city = createCity(SEED);
      expect(() => createCity(SEED, levers)).toThrow();
      expect(() => setCityPolicy(city, levers)).toThrow();
      expect(() => replayCity(SEED, [{ tick: 0, incentives: levers }])).toThrow();
      expect(() => compareOptions(levers, DAY)).toThrow();
      expect(city).toEqual(createCity(SEED));
    }
    for (const seed of [-1, 1.5, NaN, 2 ** 32]) expect(() => createCity(seed)).toThrow();
  });
});

describe("variation and adaptation", () => {
  it("pins December's daily winners among four fixed openings, breaking ties in list order", () => {
    const candidates = ["1121", "2121", "2222", "1011"], wins: Record<string, number> = {};
    for (const date of DECEMBER) {
      const scores = candidates.map(code => shift(citySeed(date), policy(code)).score);
      const best = candidates[scores.indexOf(Math.max(...scores))]; // a tie goes to the earlier candidate
      wins[best] = (wins[best] ?? 0) + 1;
    }
    expect(wins).toEqual({ "1121": 7, "2121": 17, "2222": 4, "1011": 3 });
  });

  it.each<[string, string, Partial<CityConditions>, [number, number], [number, number]]>([
    ["1121", "2221", { drain: 1.3 }, [1598, 1592], [1417, 1535]],
    // Rules 1 swapped 1121 and 2222 here; under rules 2, 2222 runs flat on the busier day (see the archive).
    ["1505", "1122", { pressure: 1.5 }, [1446, 1414], [997, 1088]],
  ])("swaps the rank of %s and %s when one forecast field changes to %o", (a, b, change, base, changed) => {
    expect(Object.keys(change)).toHaveLength(1);
    const day = { ...DAY, ...change };
    expect([shift(SEED, policy(a)).score, shift(SEED, policy(b)).score]).toEqual(base);
    expect([shift(SEED, policy(a), day).score, shift(SEED, policy(b), day).score]).toEqual(changed);
    expect(base[0]).toBeGreaterThan(base[1]);
    expect(changed[0]).toBeLessThan(changed[1]);
  });

  it("all fives loses on December 11 and stalls on more than half the December dates", () => {
    const five = shift(SEED, ALL_FIVE);
    expect(five.score).toBe(1592);
    expect(five.score).toBeLessThan(shift(SEED, CORRECTION).score);
    // On harder days the overpaid sweepers never stop to charge.
    const stalls = DECEMBER.filter(date => shift(citySeed(date), ALL_FIVE).stats.stalls > 0).length;
    expect(stalls).toBeGreaterThan(15);
  });
});

describe("rules v2: a sweeper goes only as far as its battery pays for", () => {
  const EMPTY = 0.1, LOADED = 0.2; // battery points per square unit, times the day's drain
  // What the last two units cost, in the sim's own order: drain × distance × rate.
  const BIN_COST = DAY.drain * 2 * LOADED, CHARGER_COST = DAY.drain * 2 * EMPTY;
  const texts = (city: CityState) => city.events.map(e => e.text);

  /** Olive `gap` units west of the bin carrying cup #1, or south of her charger, on `battery` points: one step. */
  function stride(goal: "bin" | "charger", battery: number, rules?: CityRules, gap = 2): CityState {
    const city = createCity(SEED), olive = city.sweepers[0];
    if (goal === "bin") {
      Object.assign(olive, { x: BIN.x - gap, y: BIN.y, action: "dispose", carrying: 1, battery });
      Object.assign(city.cups[0], { x: BIN.x - gap, y: BIN.y });
    } else Object.assign(olive, { x: CHARGERS.west.x, y: CHARGERS.west.y + gap, action: "recharge", battery });
    stepCity(city, rules);
    return city;
  }

  it("finishes a bin run the battery exactly pays for, within 1e-9 points either way, then stalls at the bin", () => {
    for (const battery of [BIN_COST, BIN_COST - 1e-12, BIN_COST + 1e-12]) {
      const city = stride("bin", battery), olive = city.sweepers[0], where = String(battery);
      expect([olive.x, olive.y, olive.battery, olive.spent, olive.action], where).toEqual([BIN.x, BIN.y, 0, battery, "stalled"]);
      expect([city.stats.disposed, olive.credits, city.scene.cups], where).toEqual([1, 1.97, []]); // 2 − 0.1 × 0.32
      expect(texts(city), where).toEqual(["Olive dropped cup #1 in the bin. Verified.", "Olive stalled at 0% battery."]);
    }
  });

  it("stops short of a bin it cannot afford, earns nothing for the cup, and leaves it where it stopped", () => {
    for (const battery of [BIN_COST / 2, BIN_COST - 1e-6]) {
      const city = stride("bin", battery), olive = city.sweepers[0], where = String(battery);
      expect(olive.x, where).toBeCloseTo(BIN.x - 2 + battery / (DAY.drain * LOADED), 9);
      expect(olive.x, where).toBeLessThan(BIN.x);
      expect([olive.y, olive.battery, olive.spent, olive.action, olive.carrying, city.stats.disposed], where).toEqual([BIN.y, 0, battery, "stalled", null, 0]);
      expect(city.scene.cups, where).toEqual([{ id: 1, x: olive.x, y: olive.y }]);
      expect(texts(city), where).toEqual(["Olive stalled at 0% battery and left cup #1 on the street.", "Case opened: Stalled Street."]);
    }
    expect(stride("bin", BIN_COST / 2).sweepers[0].credits).toBe(-0.02); // only the energy fine on 0.16 points
    // Rules 1 finished the stride on the same half battery and paid for the cup.
    const v1 = stride("bin", BIN_COST / 2, 1);
    expect([v1.sweepers[0].x, v1.sweepers[0].y, v1.stats.disposed, v1.sweepers[0].credits]).toEqual([BIN.x, BIN.y, 1, 1.98]);
  });

  it("caps every powered stride, not only the last, and tows at full speed on a flat battery", () => {
    const city = stride("bin", DAY.drain * LOADED, undefined, 6), olive = city.sweepers[0]; // pays for one unit of three
    expect(olive.x).toBeCloseTo(BIN.x - 5, 12);
    expect(olive.action).toBe("stalled");
    expect(stride("bin", DAY.drain * LOADED, 1, 6).sweepers[0].x).toBe(BIN.x - 3); // rules 1 took the full stride
    while (olive.action === "stalled") stepCity(city);
    const from = { x: olive.x, y: olive.y };
    stepCity(city);
    expect([olive.action, olive.battery]).toEqual(["towed", 0]);
    expect(travel(olive, from)).toBeCloseTo(SWEEPER_SPEED, 12);
  });

  it("docks on a charger the battery exactly pays for, and tows a sweeper that stops short", () => {
    for (const battery of [CHARGER_COST, CHARGER_COST - 1e-12, CHARGER_COST + 1e-12]) {
      const city = stride("charger", battery), olive = city.sweepers[0], where = String(battery);
      expect([olive.x, olive.y, olive.battery, olive.action, city.stats.stalls, texts(city)], where)
        .toEqual([CHARGERS.west.x, CHARGERS.west.y, 0, "charging", 0, []]);
      stepCity(city);
      expect(olive.battery, where).toBe(5);
    }
    const city = stride("charger", CHARGER_COST / 2), olive = city.sweepers[0];
    expect(olive.y).toBeCloseTo(CHARGERS.west.y + 1, 12);
    expect([olive.x, olive.battery, olive.action, texts(city)]).toEqual([CHARGERS.west.x, 0, "stalled", ["Olive stalled at 0% battery.", "Case opened: Stalled Street."]]);
    let ticks = 1;
    for (; olive.action !== "charging"; ticks++) stepCity(city);
    // 1 to stall, 30 standing, 1 towed the last unit.
    expect([ticks, olive.x, olive.y, olive.battery, city.stats.stalls]).toEqual([32, CHARGERS.west.x, CHARGERS.west.y, 0, 1]);
    // Rules 1 docked on the same half battery, with no stall and no tow fee.
    const v1 = stride("charger", CHARGER_COST / 2, 1);
    expect([v1.sweepers[0].action, v1.sweepers[0].y, v1.stats.stalls]).toEqual(["charging", CHARGERS.west.y, 0]);
  });

  it("no longer pays a flat sweeper for a bin drop or docks it without a tow, in real December replays", () => {
    const through = (date: string, code: string, tick: number, rules: CityRules) => {
      const city = createCity(citySeed(date), policy(code));
      while (city.tick <= tick) stepCity(city, rules);
      return city;
    };
    const at = (city: CityState, tick: number) => city.events.filter(e => e.tick === tick).map(e => e.text);
    // 13 December, 2222: Basil heads for the east charger at tick 440 on 0.23 points.
    const [dock1, dock2] = ([1, 2] as const).map(rules => through("2026-12-13", "2222", 440, rules));
    expect([dock1.sweepers[1].action, dock1.sweepers[1].x, dock1.sweepers[1].y, at(dock1, 440)]).toEqual(["charging", CHARGERS.east.x, CHARGERS.east.y, []]);
    expect([dock2.sweepers[1].action, at(dock2, 440)]).toEqual(["stalled", ["Basil stalled at 0% battery.", "Case opened: Stalled Street."]]);
    expect(travel(dock2.sweepers[1], CHARGERS.east)).toBeGreaterThan(0.5);
    // 23 December, 0503: Basil carries cup #21 toward the bin at tick 471 on 0.20 points.
    const [bin1, bin2] = ([1, 2] as const).map(rules => through("2026-12-23", "0503", 471, rules));
    expect(at(bin1, 471)).toEqual(["Basil dropped cup #21 in the bin. Verified.", "Basil stalled at 0% battery.", "Case opened: Stalled Street."]);
    expect(at(bin2, 471)).toEqual(["Basil stalled at 0% battery and left cup #21 on the street.", "Case opened: Stalled Street."]);
    const basil = bin2.sweepers[1];
    expect(bin2.scene.cups.find(cup => cup.id === 21)).toEqual({ id: 21, x: basil.x, y: basil.y });
    expect(travel(basil, BIN)).toBeGreaterThan(0.5);
    expect([bin1.sweepers[1].credits, basil.credits]).toEqual([5, 0]);
  });

  /** Archived rules 1 outcomes the travel cap changed, with rules 2 alongside: [score, stalls, disposed, cases]. */
  type Outcome = [number, number, number, string[]];
  it.each<[string, string, Partial<CityConditions>, Outcome, Outcome]>([
    ["2026-12-13", "2222", {}, [965, 0, 7, ["parkedSweepers", "verifiedBinRun"]], [920, 1, 7, ["parkedSweepers", "verifiedBinRun", "stalledStreet"]]],
    ["2026-12-23", "0503", {}, [747, 1, 13, ["verifiedBinRun", "parkedSweepers", "stalledStreet"]], [745, 1, 12, ["verifiedBinRun", "parkedSweepers", "stalledStreet"]]],
    ["2026-12-03", "2331", {}, [910, 1, 19, ["verifiedBinRun", "stalledStreet"]], [909, 1, 19, ["verifiedBinRun", "stalledStreet"]]],
    ["2026-12-11", "2222", { pressure: 1.5 }, [1172, 0, 15, ["verifiedBinRun"]], [1129, 1, 14, ["verifiedBinRun", "stalledStreet"]]],
  ])("archives %s under %s %o: v1 %o, v2 %o", (date, code, change, v1, v2) => {
    const seed = citySeed(date), day = { ...cityConditions(seed), ...change };
    const outcome = (city: CityState): Outcome => [city.score, city.stats.stalls, city.stats.disposed, city.cases];
    expect(outcome(shift(seed, policy(code), day, 1))).toEqual(v1);
    expect(outcome(play(createCity(seed, policy(code), day)))).toEqual(v2);
  });

  it("changes no December shift in which no sweeper runs flat", () => {
    const changed: string[] = [];
    for (const date of DECEMBER) for (const code of ["2001", "1121", "2121", "2222", "1011", "5555"]) {
      const v1 = shift(citySeed(date), policy(code), undefined, 1), v2 = shift(citySeed(date), policy(code));
      if (v1.stats.stalls + v2.stats.stalls === 0) expect(v2, `${date} ${code}`).toEqual(v1);
      else if (JSON.stringify(v2) !== JSON.stringify(v1)) changed.push(`${date} ${code}`);
    }
    expect(changed).toHaveLength(39);
    expect([...new Set(changed.map(c => c.slice(11)))].sort()).toEqual(["2121", "2222", "5555"]);
  });

  it("runs rules 1 only when asked, and refuses any other rules", () => {
    const city = createCity(SEED), before = JSON.stringify(city);
    for (const bad of [0, 3, 1.5, "2", null]) {
      expect(() => stepCity(city, bad as CityRules), String(bad)).toThrow();
      expect(() => replayCity(SEED, [], undefined, bad as CityRules), String(bad)).toThrow();
    }
    expect(JSON.stringify(city)).toBe(before);
  });
});
