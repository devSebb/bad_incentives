import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findIncidents, replayShift, runAppeal, shiftNotch, type AppealResult, type Incident } from "../appeal";
import { createSim, dailySeed, issueMemo, runShift, step } from "../index";
import { DEFAULT_INCENTIVES, LEVERS, MAX_NOTCH, SHIFT_TICKS, type Incentives, type LeverId, type Memo, type SimEvent } from "../types";

const policy = (inc: Partial<Incentives> = {}): Incentives => ({ ...DEFAULT_INCENTIVES, perDelivery: 0, ...inc });
// The same-tick memo log from sim.test.ts, and three single-policy shifts.
const busy = { seed: dailySeed("2026-12-10"), memos: [
  { tick: 0, incentives: DEFAULT_INCENTIVES },
  { tick: 213, incentives: policy({ speedBonus: 5, damageFine: 5 }) },
  { tick: 900, incentives: policy({ distancePay: 4 }) },
  { tick: 900, incentives: policy({ energyFine: 2, distancePay: 4 }) },
  { tick: 1391, incentives: policy({ perDelivery: 2, damageFine: 1, lostFine: 3 }) },
] as Memo[] };
const speed = { seed: 42, memos: [{ tick: 0, incentives: policy({ speedBonus: 5 }) }] as Memo[] };
const standard = { seed: 42, memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }] as Memo[] };
// Nothing pays, so no robot ever leaves its bay.
const parked = { seed: 42, memos: [{ tick: 0, incentives: policy() }] as Memo[] };
const fixtures = [busy, speed, standard];

type Ran = Extract<AppealResult, { control: unknown }>;
function ran(result: AppealResult): Ran {
  if (!("control" in result)) throw new Error(`Appeal did not run: ${result.status}`);
  return result;
}
/** A different in-bounds lever and direction for each incident, so a sweep covers all twelve. */
function someChange(incident: Incident, n: number): [LeverId, -1 | 1] {
  const lever = LEVERS[n % LEVERS.length].id, delta = n % 2 ? 1 : -1;
  return [lever, shiftNotch(incident.incentives[lever], delta) === null ? -delta as -1 | 1 : delta];
}
/** An independent replay with the public engine, keeping every event. */
function everyEvent(seed: number, memos: Memo[]) {
  const s = createSim(seed, "running", memos[0].incentives), events: SimEvent[] = [];
  let next = 1, seen = 0;
  const collect = () => { for (const e of s.events) if (e.id > seen) { seen = e.id; events.push(e); } };
  while (s.phase !== "ended") {
    while (next < memos.length && memos[next].tick === s.tick) { issueMemo(s, memos[next++].incentives); collect(); }
    step(s); collect();
  }
  return { events, feed: s.events };
}
/** The stored log as the policy in force: of two memos at one tick, the later one. */
const inForce = (memos: Memo[]) => memos.filter((m, at) => memos[at + 1]?.tick !== m.tick);
const memoEvents = (events: SimEvent[]) => events.filter(e => e.kind === "memo").map(e => [e.tick, e.text]);

afterEach(() => vi.unstubAllGlobals());

describe("the original replay", () => {
  it.each([["same-tick memos", busy], ["speed bounty", speed], ["default policy", standard]])("equals runShift exactly: %s", (_, { seed, memos }) => {
    const { events, memos: log, policy: timeline, ...original } = replayShift(seed, memos);
    expect(original).toEqual(runShift(seed, memos));
    expect(events).toEqual(everyEvent(seed, memos).events);
    expect(events.at(-1)?.kind).toBe("shiftEnd");
    expect(events.map(e => e.id)).toEqual(events.map((_, n) => n + 1));
    expect(log).toEqual(memos);
    expect(timeline).toEqual(inForce(memos));
  });
});

describe("incidents", () => {
  it("returns the same ids in the same order, one per smashed event of a fresh replay", () => {
    for (const { seed, memos } of fixtures) {
      const incidents = findIncidents(seed, memos);
      const smashed = everyEvent(seed, memos).events.filter(e => e.kind === "smashed");
      expect(incidents.length).toBeGreaterThan(0);
      expect(findIncidents(seed, memos)).toEqual(incidents);
      expect(incidents.map(i => i.id)).toEqual(smashed.map(e => `${seed}:${e.tick}:${e.robotId}:${e.parcelId}`));
      expect(new Set(incidents.map(i => i.id)).size).toBe(incidents.length);
      for (const i of incidents) {
        expect(i.pauseTick).toBe(i.tick - 1);
        expect(typeof i.original.thought).toBe("string");
        expect(["door", "canal"]).toContain(i.original.decision);
      }
    }
  });

  it("finds incidents that the 60-event feed has already dropped", () => {
    const { events, feed } = everyEvent(speed.seed, speed.memos);
    const late = findIncidents(speed.seed, speed.memos).at(-1)!;
    expect(events.filter(e => e.tick < late.tick).length).toBeGreaterThan(60);
    expect(late.eventId).toBeGreaterThan(61);
    expect(feed.length).toBeLessThanOrEqual(60);
    // Reading the feed once at the end would miss most of the day.
    const kept = new Set(feed.map(e => e.id));
    expect(findIncidents(speed.seed, speed.memos).filter(i => !kept.has(i.eventId)).length).toBeGreaterThan(0);
  });

  it("reports the policy in force at the pause and an outcome backed by the parcel's events", () => {
    const { events } = replayShift(busy.seed, busy.memos);
    for (const i of findIncidents(busy.seed, busy.memos)) {
      expect(i.incentives).toEqual(busy.memos.filter(m => m.tick <= i.pauseTick).at(-1)!.incentives);
      const ending = events.filter(e => e.parcelId === i.parcelId && e.tick >= i.tick).at(-1)!.kind;
      if (i.original.outcome === "lost") expect(ending).toBe("dumped");
      if (i.original.outcome === "deliveredDamaged") expect(ending).toBe("deliveredDamaged");
      expect(i.original.outcome).not.toBe("delivered");
    }
  });

  it("returns no incidents, and a clear status, for a shift with no damaged parcels", () => {
    expect(replayShift(parked.seed, parked.memos).events.some(e => e.kind === "smashed")).toBe(false);
    expect(findIncidents(parked.seed, parked.memos)).toEqual([]);
    expect(runAppeal(parked.seed, parked.memos, "42:100:0:1", "damageFine", 1)).toEqual({ status: "noIncidents" });
    expect(findIncidents(7, [])).toEqual(findIncidents(7, [{ tick: 0, incentives: DEFAULT_INCENTIVES }]));
    expect(runAppeal(speed.seed, speed.memos, "not an incident", "damageFine", 1)).toEqual({ status: "unknownIncident" });
  });
});

describe("Keep is the shift as it happened", () => {
  it("equals the original ledger, stats, loopholes and every event, for every incident", { timeout: 30_000 }, () => {
    const ticks: number[] = [];
    for (const { seed, memos } of fixtures) {
      const original = runShift(seed, memos), { events } = everyEvent(seed, memos);
      findIncidents(seed, memos).forEach((incident, n) => {
        const { control } = ran(runAppeal(seed, memos, incident.id, ...someChange(incident, n)));
        expect({ seed, ledger: control.ledger, stats: control.stats, loopholes: control.loopholes }).toEqual(original);
        expect(control.events).toEqual(events);
        expect(control.memos).toEqual(memos);
        expect(control.policy).toEqual(inForce(memos));
        // So what Keep shows for the incident is what "As it happened" shows.
        expect([control.decision, control.thought, control.outcome]).toEqual([incident.original.decision, incident.original.thought, incident.original.outcome]);
        expect(control.thread).toEqual(events.filter(e => e.tick > incident.pauseTick && (e.robotId === incident.robotId || e.parcelId === incident.parcelId)));
        expect(control.thread[0]).toMatchObject({ kind: "smashed", tick: incident.tick, robotId: incident.robotId, parcelId: incident.parcelId });
        ticks.push(incident.tick);
      });
    }
    expect(ticks.length).toBeGreaterThan(30);
    expect(Math.max(...ticks)).toBeGreaterThan(SHIFT_TICKS * 0.9);
    // A robot must load before it can damage anything, so the engine has no incident at tick 1.
    // The pause at P = 0 is covered below, on the replay itself.
    expect(Math.min(...ticks)).toBeGreaterThan(1);
  });

  it("needs no special case at P = 0: a change before the first step is the edited opening policy", () => {
    for (const { seed, memos } of [busy, speed]) {
      const opening = [{ tick: 0, incentives: { ...memos[0].incentives, damageFine: 1 } }, ...memos.slice(1)];
      const { events, memos: log, policy: timeline, ...changed } = replayShift(seed, memos, { tick: 0, lever: "damageFine", notch: 1 });
      expect(changed).toEqual(runShift(seed, opening));
      expect(events).toEqual(everyEvent(seed, opening).events);
      expect(timeline).toEqual(inForce(opening));
      // Still no memo: the engine's log is the stored one.
      expect(log).toEqual(memos);
      expect(changed).not.toEqual(runShift(seed, memos));
    }
  });
});

describe("Changed differs by one rule", () => {
  it("adds no memo, fee or memo event, and changes only that lever from the pause on", () => {
    const statuses = new Set<string>();
    for (const { seed, memos } of fixtures) findIncidents(seed, memos).forEach((incident, n) => {
      const [lever, delta] = someChange(incident, n), P = incident.pauseTick;
      const result = ran(runAppeal(seed, memos, incident.id, lever, delta)), { control, change } = result;
      expect(result.newNotch).toBe(incident.incentives[lever] + delta);
      // The memo log is the stored one in both branches.
      expect(change.memos).toEqual(memos);
      expect(change.memos).toEqual(control.memos);
      expect(change.ledger.memoFees).toBe(control.ledger.memoFees);
      expect(change.stats.memos).toBe(control.stats.memos);
      // Event ids count every event, so compare memo events by when and what they say.
      expect(memoEvents(change.events)).toEqual(memoEvents(control.events));
      expect(memoEvents(change.events)).toEqual(memos.slice(1).map(m => [m.tick, "Policy memo posted. Accounts payable: $25."]));
      // Up to the pause the two replays are the same shift.
      expect(change.events.filter(e => e.tick <= P)).toEqual(control.events.filter(e => e.tick <= P));
      // The policy in force: Keep's, with one lever of one entry different, at P.
      const before = control.policy.filter(p => p.tick < P), after = control.policy.filter(p => p.tick > P);
      expect(change.policy).toEqual([...before, { tick: P, incentives: { ...incident.incentives, [lever]: result.newNotch } }, ...after]);
      expect(result.until).toBe(after[0]?.tick ?? null);
      // Identical state at P, so the damage at T happens in both and the status is about the decision.
      expect(control.decision).not.toBe("none");
      expect(result.status).toBe(change.decision === "none" ? "noDecision" : change.decision === control.decision ? "sameDecision" : "decisionChanged");
      expect(result.profitDifference).toBe(change.ledger.profit - control.ledger.profit);
      statuses.add(result.status);
    });
    expect([...statuses].sort()).toEqual(["decisionChanged", "sameDecision"]);
  });

  it("reports a changed decision when a fine at the door sends the parcel to the canal", () => {
    const incidents = findIncidents(standard.seed, standard.memos);
    const results = incidents.slice(0, 6).map(i => ran(runAppeal(standard.seed, standard.memos, i.id, "damageFine", 1)));
    const flipped = results.find(r => r.status === "decisionChanged")!;
    expect(flipped).toBeDefined();
    expect([flipped.control.decision, flipped.change.decision]).toEqual(["door", "canal"]);
    expect(flipped.change.thought).not.toBe(flipped.control.thought);
    expect(flipped.change.thread[0]).toMatchObject({ kind: "smashed", tick: flipped.incident.tick, parcelId: flipped.incident.parcelId });
    expect(flipped.change.thread.find(e => e.parcelId === flipped.incident.parcelId && e.kind !== "smashed")?.kind).toBe("dumped");
    expect([flipped.control.outcome, flipped.change.outcome]).toEqual(["deliveredDamaged", "lost"]);
    expect(flipped.control.outcome).toBe(flipped.incident.original.outcome);
  });

  it("lets later stored memos apply unchanged, so the lever resets at the next memo", () => {
    const incidents = findIncidents(busy.seed, busy.memos);
    const early = incidents.find(i => i.pauseTick < 213)!, mid = incidents.find(i => i.pauseTick > 213 && i.pauseTick < 900)!;
    for (const [incident, next, later] of [[early, 213, [1, 3, 4]], [mid, 900, [3, 4]]] as const) {
      const result = ran(runAppeal(busy.seed, busy.memos, incident.id, "lostFine", 1));
      expect(result.until).toBe(next);
      expect(result.change.policy.filter(p => p.tick > incident.pauseTick)).toEqual(later.map(at => busy.memos[at]));
      expect(result.change.policy.find(p => p.tick === incident.pauseTick)!.incentives.lostFine).toBe(incident.incentives.lostFine + 1);
      expect(result.change.memos).toEqual(busy.memos);
      expect(result.change.stats.memos).toBe(4);
      expect(result.change.ledger.memoFees).toBe(-100);
    }
    // With no later memo the change lasts to the close.
    const open = ran(runAppeal(speed.seed, speed.memos, findIncidents(speed.seed, speed.memos)[0].id, "lostFine", 1));
    expect(open.until).toBeNull();
    expect(open.change.policy.at(-1)!.incentives.lostFine).toBe(1);
  });

  it("applies after a memo the player issued at the pause tick, and leaves that memo as stored", () => {
    const first = findIncidents(speed.seed, speed.memos)[0];
    const stored = [...speed.memos, { tick: first.pauseTick, incentives: policy({ speedBonus: 5, lostFine: 2 }) }];
    const incident = findIncidents(speed.seed, stored).find(i => i.pauseTick === first.pauseTick)!;
    expect(incident).toBeDefined();
    expect(incident.incentives.lostFine).toBe(2);
    const { control, change } = ran(runAppeal(speed.seed, stored, incident.id, "lostFine", 1));
    expect({ seed: speed.seed, ledger: control.ledger, stats: control.stats, loopholes: control.loopholes }).toEqual(runShift(speed.seed, stored));
    expect(control.events).toEqual(everyEvent(speed.seed, stored).events);
    expect(change.memos).toEqual(stored);
    expect(control.policy).toEqual(stored);
    expect(change.policy).toEqual([stored[0], { tick: incident.pauseTick, incentives: { ...stored[1].incentives, lostFine: 3 } }]);
    expect(change.ledger.memoFees).toBe(-25);
  });
});

describe("notch bounds", () => {
  it("moves one notch inside 0..MAX_NOTCH and refuses to leave it", () => {
    expect(shiftNotch(0, -1)).toBeNull();
    expect(shiftNotch(MAX_NOTCH, 1)).toBeNull();
    expect([shiftNotch(0, 1), shiftNotch(MAX_NOTCH, -1), shiftNotch(2, 1), shiftNotch(2, -1), shiftNotch(2, 0)]).toEqual([1, MAX_NOTCH - 1, 3, 1, 2]);
  });

  it("rejects a change past either bound and applies the expected notch otherwise", () => {
    const incident = findIncidents(speed.seed, speed.memos)[0];
    expect(incident.incentives).toMatchObject({ perDelivery: 0, speedBonus: MAX_NOTCH });
    expect(runAppeal(speed.seed, speed.memos, incident.id, "perDelivery", -1)).toEqual({ status: "outOfBounds", incident, lever: "perDelivery", delta: -1 });
    expect(runAppeal(speed.seed, speed.memos, incident.id, "speedBonus", 1).status).toBe("outOfBounds");

    const down = ran(runAppeal(speed.seed, speed.memos, incident.id, "speedBonus", -1));
    expect([down.notch, down.newNotch]).toEqual([MAX_NOTCH, MAX_NOTCH - 1]);
    expect(down.change.policy.at(-1)).toEqual({ tick: incident.pauseTick, incentives: { ...incident.incentives, speedBonus: MAX_NOTCH - 1 } });
    const up = ran(runAppeal(speed.seed, speed.memos, incident.id, "perDelivery", 1));
    expect([up.notch, up.newNotch, up.change.policy.at(-1)!.incentives.perDelivery]).toEqual([0, 1, 1]);
  });
});

describe("branch outcomes", () => {
  it("gives identical results for identical inputs", () => {
    const incident = findIncidents(busy.seed, busy.memos)[2];
    const once = runAppeal(busy.seed, busy.memos, incident.id, "damageFine", 1);
    expect(runAppeal(busy.seed, busy.memos, incident.id, "damageFine", 1)).toEqual(once);
    expect(ran(once).change.thread.every(e => e.tick > incident.pauseTick && (e.robotId === incident.robotId || e.parcelId === incident.parcelId))).toBe(true);
    expect(ran(once).change.thread.map(e => e.id)).toEqual(ran(once).change.thread.map(e => e.id).sort((a, b) => a - b));
  });

  it("reports the same notch as no change: identical branches and zero difference", () => {
    for (const { seed, memos } of [speed, busy]) {
      const incident = findIncidents(seed, memos)[0];
      const result = ran(runAppeal(seed, memos, incident.id, "damageFine", 0));
      expect(result.status).toBe("noChange");
      expect(result.newNotch).toBe(result.notch);
      expect(result.profitDifference).toBe(0);
      expect(result.change).toEqual(result.control);
    }
  });
});

describe("isolation", () => {
  const freeze = <T>(value: T): T => {
    if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); }
    return value;
  };

  it("never mutates the stored log, and touches no storage or network", () => {
    const fetchSpy = vi.fn(), setItem = vi.fn(), sendBeacon = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubGlobal("localStorage", { setItem, getItem: vi.fn(), removeItem: vi.fn() });
    vi.stubGlobal("sessionStorage", { setItem, getItem: vi.fn(), removeItem: vi.fn() });
    vi.stubGlobal("navigator", { sendBeacon });

    // Frozen all the way down: any write to the log would throw.
    const memos = freeze(structuredClone(busy.memos)), before = structuredClone(memos), seed = busy.seed;
    const incidents = findIncidents(seed, memos);
    replayShift(seed, memos, { tick: 300, lever: "lostFine", notch: 4 });
    for (const [lever, delta] of [["damageFine", 1], ["perDelivery", -1], ["lostFine", 0]] as const) {
      const result = ran(runAppeal(seed, memos, incidents[1].id, lever, delta));
      // What a result carries are copies: editing a result cannot reach the stored log either.
      for (const log of [result.control.memos, result.change.memos, result.control.policy, result.change.policy]) for (const memo of log) {
        expect(memos).not.toContain(memo);
        expect(memos.map(m => m.incentives)).not.toContain(memo.incentives);
      }
    }
    expect(memos).toEqual(before);
    expect(seed).toBe(busy.seed);
    for (const spy of [fetchSpy, setItem, sendBeacon]) expect(spy).not.toHaveBeenCalled();
  });

  it("imports only the engine and its types, and uses no browser or network API", () => {
    const source = readFileSync(new URL("../appeal.ts", import.meta.url), "utf8");
    expect([...source.matchAll(/from "([^"]+)"/g)].map(m => m[1])).toEqual(["./index", "./types"]);
    expect(source).not.toMatch(/fetch|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|indexedDB|document|window|navigator|process\.env|Math\.random|Date/);
    // The one rule is set on the state. `issueMemo` is called once, for the stored memos.
    expect(source.match(/issueMemo\(/g)).toHaveLength(1);
  });
});
