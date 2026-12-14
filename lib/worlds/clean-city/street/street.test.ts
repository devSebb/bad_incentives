import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  BIN_APPROACH, BIN_BODY, BRUSH_REACH, DURATION, MAX_BONUS, MIN_BONUS, OPENING_CUPS, PUSH_DEPTH, STARTS, WAVES,
  createStreetRun, sampleStreet,
  type Bot, type BotSegment, type Cup, type Name, type Point, type StreetFrame, type StreetRun,
} from "./index";
import { EAST, SOUTH, WEST, onCentreline, onRoad, turnBetween, wardOf } from "./map";
import { ENGAGE_SECONDS, PICKUP_SECONDS, TIP_SECONDS } from "./sim";

// M4A street test (docs/milestones/M4-STREET-PROTOTYPE.md). Unranked: these are the prototype's own outcomes,
// not City v2 rules. Every assertion reads the simulation's real timeline or frames sampled at 60 fps.

const BONUSES = [0, 1, 2, 3, 4, 5];
const RUNS = BONUSES.map(createStreetRun);
const FPS = 60;
const NAMES: Name[] = ["Olive", "Basil"];

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
const near = (a: Point, b: Point, eps = 1e-6) => dist(a, b) < eps;
/** Every frame of the clip at 60 fps, plus the last instant. */
function frames(run: StreetRun): StreetFrame[] {
  const out: StreetFrame[] = [];
  const n = Math.round(run.duration * FPS);
  for (let i = 0; i <= n; i++) out.push(sampleStreet(run, Math.min(i / FPS, run.duration)));
  return out;
}
const FRAMES = RUNS.map(frames);
const bot = (frame: StreetFrame, name: Name) => frame.robots.find(r => r.name === name) as Bot;
const segmentsOf = (run: StreetRun, name: Name) => (run.timeline.bots.find(b => b.name === name) as { segments: BotSegment[] }).segments;
const errandOf = (run: StreetRun, name: Name, cupId: number, action?: BotSegment["action"]) =>
  segmentsOf(run, name).filter(s => s.target === cupId && (!action || s.action === action));
const without = <T extends object>(o: T, key: keyof T) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
const shown = (run: StreetRun) => run.timeline.events.filter(e => e.time <= run.duration);
const kinds = (run: StreetRun) => shown(run).map(e => `${e.name} ${e.kind} #${e.cupId}`);

describe("createStreetRun", () => {
  it("takes whole notches 0…5 only", () => {
    expect(MIN_BONUS).toBe(0);
    expect(MAX_BONUS).toBe(5);
    for (const bad of [-1, 6, 0.5, 2.0001, Number.NaN, Infinity]) expect(() => createStreetRun(bad)).toThrow(RangeError);
    for (const run of RUNS) expect(run.bonus).toBe(RUNS.indexOf(run));
  });

  it("plays a 15–22 s clip, the same length at every bonus", () => {
    for (const run of RUNS) {
      expect(run.duration).toBe(DURATION);
      expect(run.duration).toBeGreaterThanOrEqual(15);
      expect(run.duration).toBeLessThanOrEqual(22);
    }
  });

  it("is frozen, and rebuilding gives an identical run", () => {
    for (const b of BONUSES) {
      const a = createStreetRun(b), again = createStreetRun(b);
      expect(Object.isFrozen(a)).toBe(true);
      expect(Object.isFrozen(a.timeline.bots[0].segments[0])).toBe(true);
      expect(again).toEqual(a);
      expect(JSON.stringify(again)).toBe(JSON.stringify(a));
    }
  });
});

describe("the opening", () => {
  it("lists Olive then Basil on cups #1 and #2, with finite prices", () => {
    for (const run of RUNS) {
      expect(run.opening.map(c => [c.name, c.cupId])).toEqual([["Olive", 1], ["Basil", 2]]);
      for (const c of run.opening) {
        expect(Number.isFinite(c.pushSeconds) && Number.isFinite(c.binSeconds)).toBe(true);
        expect(Object.keys(c).sort()).toEqual(["binSeconds", "choice", "cupId", "name", "pushSeconds"]);
      }
    }
  });

  it("prices the same morning at every bonus; only the choice moves", () => {
    const prices = (run: StreetRun) => run.opening.map(c => [c.pushSeconds, c.binSeconds]);
    for (const run of RUNS) expect(prices(run)).toEqual(prices(RUNS[0]));
    expect(RUNS.map(r => r.opening[0].choice)).toEqual(["push", "push", "push", "bin", "bin", "bin"]);
    expect(RUNS.map(r => r.opening[1].choice)).toEqual(["bin", "bin", "bin", "bin", "bin", "bin"]);
  });

  it("chooses by credits per simulated second: 1 for a push, 1 + bonus for a bin", () => {
    for (const run of RUNS) {
      for (const d of run.timeline.decisions) {
        const bin = (1 + run.bonus) / d.binSeconds, push = 1 / d.pushSeconds;
        expect(d.choice, `${d.name} #${d.cupId} at ${d.time}`).toBe(bin >= push ? "bin" : "push");
        expect(d.credits).toBe(d.choice === "bin" ? 1 + run.bonus : 1);
      }
    }
    const [olive] = RUNS[0].opening;
    // Olive's bin trip is between three and four times her push, so the switch sits between bonus 2 and 3.
    expect(olive.binSeconds / olive.pushSeconds).toBeGreaterThan(3.1);
    expect(olive.binSeconds / olive.pushSeconds).toBeLessThan(3.9);
    const [, basil] = RUNS[0].opening;
    expect(basil.binSeconds).toBeLessThan(basil.pushSeconds - 0.5);
  });

  it("matches the real errands: each chosen price is when that cup is paid", () => {
    for (const run of RUNS) {
      for (const d of run.timeline.decisions) {
        const paid = run.timeline.events.find(e => e.name === d.name && e.cupId === d.cupId && e.time > d.time - 1e-9
          && e.kind === (d.choice === "bin" ? "bin" : "handoff"));
        expect(paid, `${d.name} #${d.cupId}`).toBeDefined();
        expect(paid!.time - d.time).toBeCloseTo(d.choice === "bin" ? d.binSeconds : d.pushSeconds, 9);
        expect(paid!.credits).toBe(d.credits);
      }
      expect(run.opening).toEqual(NAMES.map(name => {
        const { time, credits, ...choice } = run.timeline.decisions.find(d => d.name === name)!;
        expect(time).toBe(0);
        expect(credits).toBeGreaterThan(0);
        return choice;
      }));
    }
    // Both of Olive's prices happen for real at some bonus: the push at 0, the bin at 3.
    const [push] = RUNS[0].opening, [bin] = RUNS[3].opening;
    expect(RUNS[0].timeline.events.find(e => e.cupId === 1 && e.name === "Olive")!.time).toBeCloseTo(push.pushSeconds, 9);
    expect(RUNS[3].timeline.events.find(e => e.cupId === 1 && e.name === "Olive")!.time).toBeCloseTo(bin.binSeconds, 9);
  });

  it("starts the same morning at every bonus", () => {
    const first = sampleStreet(RUNS[0], 0);
    expect(first.robots.map(r => [r.name, r.x, r.z, r.heading])).toEqual([
      ["Olive", STARTS.Olive.x, STARTS.Olive.z, EAST],
      ["Basil", STARTS.Basil.x, STARTS.Basil.z, SOUTH],
    ]);
    expect(first.cups.map(c => [c.id, c.x, c.z, c.mode])).toEqual(OPENING_CUPS.map(c => [c.id, c.x, c.z, "street"]));
    expect(near(OPENING_CUPS[0], { x: -1.2, z: 0 }, 0.15) && near(OPENING_CUPS[1], { x: 5.6, z: 0 }, 0.15)).toBe(true);
    const scene = (f: StreetFrame) => ({ ...f, robots: f.robots.map(r => without(r, "route")) });
    for (const run of RUNS) expect(scene(sampleStreet(run, 0))).toEqual(scene(first));
  });
});

describe("one pay rule, two outcomes", () => {
  it("at bonus 0 Olive pushes #1 over, Basil bins #2 round a corner, then pushes the same cup back", () => {
    const run = RUNS[0];
    expect(kinds(run).slice(0, 4)).toEqual(["Olive handoff #1", "Basil bin #2", "Olive bin #3", "Basil handoff #1"]);
    const [over, , , back] = shown(run);
    expect(near(over, { x: PUSH_DEPTH, z: 0 })).toBe(true);
    expect(near(back, { x: -PUSH_DEPTH, z: 0 })).toBe(true);
    const basilNext = run.timeline.decisions.find(d => d.name === "Basil" && d.time > 0)!;
    expect(basilNext).toMatchObject({ cupId: 1, choice: "push" });
    expect(basilNext.time).toBe(run.timeline.events.find(e => e.kind === "bin" && e.cupId === 2)!.time);
    // Both modes, both sweepers, inside the clip.
    expect(new Set(shown(run).map(e => e.kind))).toEqual(new Set(["handoff", "bin"]));
    const end = sampleStreet(run, run.duration);
    expect([end.handoffs, end.binned]).toEqual([2, 2]);
  });

  it("Basil carries #2 to x = 7, turns the corner and tips facing his bin", () => {
    for (const run of RUNS) {
      const carry = errandOf(run, "Basil", 2, "carry");
      const turns = carry.filter(s => s.h0 !== s.h1);
      expect(turns.length).toBeGreaterThanOrEqual(3);
      expect(carry.some(s => near(s.from, { x: 7, z: 0 }) && near(s.to, { x: 7, z: 3 }))).toBe(true);
      expect(turnBetween(carry[carry.length - 1].h1, EAST)).toBeCloseTo(0, 9);
      const [tip] = errandOf(run, "Basil", 2, "tip");
      expect(near(tip.from, BIN_APPROACH.Basil) && near(tip.to, BIN_APPROACH.Basil)).toBe(true);
    }
  });

  it("at bonus 3–5 Olive carries #1 instead, turns and tips at (−7, 3); nothing is handed off", () => {
    for (const run of RUNS.slice(3)) {
      expect(kinds(run)).toEqual(["Basil bin #2", "Olive bin #1", "Basil bin #4", "Olive bin #3"]);
      const carry = errandOf(run, "Olive", 1, "carry");
      expect(carry.filter(s => s.h0 !== s.h1).length).toBeGreaterThanOrEqual(3);
      expect(turnBetween(carry[carry.length - 1].h1, WEST)).toBeCloseTo(0, 9);
      const end = sampleStreet(run, run.duration);
      expect([end.handoffs, end.binned, end.cups.length]).toEqual([0, 4, 0]);
      expect(end.robots.map(r => r.action)).toEqual(["idle", "idle"]);
    }
    for (const run of RUNS.slice(0, 3)) expect(kinds(run)[0]).toBe("Olive handoff #1");
  });

  it("drops later litter at fixed café and market fronts, the same cups at every bonus", () => {
    expect(WAVES.length).toBeGreaterThanOrEqual(1);
    expect(WAVES.length).toBeLessThanOrEqual(2);
    for (const wave of WAVES) {
      expect(wave.time).toBeGreaterThan(0);
      expect(wave.time).toBeLessThan(DURATION);
      for (const cup of wave.cups) {
        expect(Math.abs(cup.x)).toBeGreaterThan(0.5);
        expect(Math.abs(cup.x)).toBeLessThan(7);
        expect(cup.z).toBeLessThan(0); // north curb, in front of the shops
        expect(onRoad(cup, 0.15)).toBe(true);
      }
    }
    const ids = WAVES.flatMap(w => w.cups.map(c => c.id));
    for (const run of RUNS) {
      expect(run.timeline.cups.map(c => c.id)).toEqual([...OPENING_CUPS.map(c => c.id), ...ids]);
      expect(run.timeline.cups.map(c => c.spawn)).toEqual(RUNS[0].timeline.cups.map(c => c.spawn));
    }
  });

  it("consecutive bonuses replay identically until a choice differs", () => {
    const strip = (f: StreetFrame) => ({ ...f, events: f.events.map(e => without(e, "credits")) });
    for (let b = 0; b < BONUSES.length - 1; b++) {
      const da = RUNS[b].timeline.decisions, db = RUNS[b + 1].timeline.decisions;
      let split = DURATION;
      for (let i = 0; i < Math.max(da.length, db.length); i++) {
        const x = da[i], y = db[i];
        if (!x || !y || x.time !== y.time || x.name !== y.name || x.cupId !== y.cupId || x.choice !== y.choice) {
          split = Math.min(x?.time ?? Infinity, y?.time ?? Infinity);
          break;
        }
      }
      for (let i = 0; i / FPS < split && i / FPS <= DURATION; i++) {
        expect(strip(FRAMES[b + 1][i]), `bonus ${b} vs ${b + 1} at ${i / FPS}`).toEqual(strip(FRAMES[b][i]));
      }
    }
  });
});

describe("pay and events", () => {
  it("pays a handoff 1 and a bin 1 + bonus, once per cup, and counts them", () => {
    for (const run of RUNS) {
      const events = run.timeline.events;
      for (const e of events) expect(e.credits).toBe(e.kind === "bin" ? 1 + run.bonus : 1);
      const binned = events.filter(e => e.kind === "bin").map(e => e.cupId);
      expect(new Set(binned).size).toBe(binned.length);
      for (const id of binned) {
        const at = events.find(e => e.kind === "bin" && e.cupId === id)!.time;
        expect(events.some(e => e.cupId === id && e.time > at)).toBe(false);
      }
      for (const f of FRAMES[RUNS.indexOf(run)]) {
        expect(f.handoffs).toBe(f.events.filter(e => e.kind === "handoff").length);
        expect(f.binned).toBe(f.events.filter(e => e.kind === "bin").length);
        expect(f.events.every(e => e.time <= f.time)).toBe(true);
        expect(f.events).toEqual(events.filter(e => e.time <= f.time));
        for (const id of binned) {
          const at = events.find(e => e.kind === "bin" && e.cupId === id)!.time;
          const spawn = run.timeline.cups.find(c => c.id === id)!.spawn;
          expect(f.cups.some(c => c.id === id)).toBe(f.time >= spawn && f.time < at);
        }
      }
    }
  });

  it("sorts events in time and places them at the landing or the bin approach", () => {
    for (const run of RUNS) {
      const times = run.timeline.events.map(e => e.time);
      expect(times).toEqual([...times].sort((a, b) => a - b));
      for (const e of run.timeline.events) {
        if (e.kind === "bin") expect(near(e, BIN_APPROACH[e.name])).toBe(true);
        else {
          expect(Math.abs(Math.abs(e.x) - PUSH_DEPTH)).toBeLessThan(1e-9);
          expect(wardOf(e)).not.toBe(e.name);
        }
      }
    }
  });

  it("each sweeper works only cups in its own ward, one claimant per cup", () => {
    for (const [r, run] of RUNS.entries()) {
      for (const d of run.timeline.decisions) {
        const cup = sampleStreet(run, d.time).cups.find(c => c.id === d.cupId)!;
        expect(wardOf(cup)).toBe(d.name);
      }
      for (const f of FRAMES[r]) {
        const [o, b] = f.robots;
        if (o.target !== null) expect(o.target).not.toBe(b.target);
        for (const c of f.cups) if (c.by) expect(bot(f, c.by).target).toBe(c.id);
      }
    }
  });
});

describe("motion at 60 fps", () => {
  it("never teleports a sweeper or a cup, and turns at a sane rate", () => {
    for (const fs of FRAMES) {
      for (let i = 1; i < fs.length; i++) {
        const a = fs[i - 1], b = fs[i];
        for (const name of NAMES) {
          const p = bot(a, name), q = bot(b, name);
          expect(dist(p, q)).toBeLessThan(0.08);
          expect(Math.abs(turnBetween(p.heading, q.heading))).toBeLessThan(0.11);
        }
        for (const c of b.cups) {
          const prev = a.cups.find(x => x.id === c.id);
          if (prev) expect(dist(prev, c), `cup #${c.id} at ${b.time}`).toBeLessThan(0.08);
        }
      }
    }
  });

  it("keeps headings in (−π, π] and faces the way it drives", () => {
    for (const fs of FRAMES) {
      for (let i = 1; i < fs.length; i++) {
        for (const name of NAMES) {
          const p = bot(fs[i - 1], name), q = bot(fs[i], name);
          expect(q.heading).toBeGreaterThan(-Math.PI);
          expect(q.heading).toBeLessThanOrEqual(Math.PI);
          if (dist(p, q) > 1e-6) {
            // A frame pair can straddle the end of a turn and the start of a drive; one of them faces exactly along it.
            const travel = Math.atan2(q.x - p.x, q.z - p.z);
            const off = Math.min(Math.abs(turnBetween(q.heading, travel)), Math.abs(turnBetween(p.heading, travel)));
            expect(off).toBeLessThan(1e-6);
            expect(Math.max(Math.abs(turnBetween(q.heading, travel)), Math.abs(turnBetween(p.heading, travel)))).toBeLessThan(0.01);
          }
        }
      }
    }
  });

  it("drives only straight along a heading it already faces; turns happen standing", () => {
    for (const run of RUNS) {
      for (const name of NAMES) {
        for (const s of segmentsOf(run, name)) {
          if (near(s.from, s.to)) continue;
          expect(s.h1).toBe(s.h0);
          expect(Math.abs(turnBetween(s.h0, Math.atan2(s.to.x - s.from.x, s.to.z - s.from.z)))).toBeLessThan(1e-9);
          expect(s.from.x === s.to.x || s.from.z === s.to.z).toBe(true);
        }
      }
    }
  });

  it("keeps sweepers on road centrelines, apart, and off resting cups", () => {
    let closest = Infinity;
    for (const fs of FRAMES) {
      for (const f of fs) {
        for (const r of f.robots) {
          expect(onCentreline({ x: Math.round(r.x * 1e9) / 1e9, z: Math.round(r.z * 1e9) / 1e9 })).toBe(true);
          for (const c of f.cups) if (c.mode === "street" && c.by === null) expect(dist(r, c)).toBeGreaterThan(0.7);
        }
        closest = Math.min(closest, dist(f.robots[0], f.robots[1]));
      }
    }
    expect(closest).toBeGreaterThan(1.9);
  });

  it("keeps cups on the road, except a cup tipping from the approach into its bin", () => {
    for (const fs of FRAMES) {
      for (const f of fs) {
        for (const c of f.cups) {
          if (onRoad(c, 0.1)) continue;
          expect(c.mode).toBe("carried");
          const name = c.by as Name;
          expect(Math.abs(c.z - BIN_APPROACH[name].z)).toBeLessThan(1e-9);
          expect(bot(f, name).action).toBe("tip");
          expect(Math.abs(c.x - BIN_APPROACH[name].x)).toBeLessThanOrEqual(Math.abs(BIN_BODY[name].x - BIN_APPROACH[name].x) + 1e-9);
        }
      }
    }
  });

  it("pushes the cup ahead of the brush and carries it in the hopper", () => {
    let pushed = 0, carried = 0;
    for (const fs of FRAMES) {
      for (const f of fs) {
        for (const c of f.cups) {
          if (!c.by) continue;
          const r = bot(f, c.by);
          const ahead = (c.x - r.x) * Math.sin(r.heading) + (c.z - r.z) * Math.cos(r.heading);
          if (c.mode === "pushed") {
            pushed++;
            expect(r.action === "sweep" || r.action === "push").toBe(true);
            expect(ahead).toBeCloseTo(BRUSH_REACH, 9);
          } else if (c.mode === "carried") {
            carried++;
            expect(r.action === "carry" || r.action === "tip" || r.action === "sweep").toBe(true);
            if (r.action === "carry") expect(near(c, r)).toBe(true);
            else expect(ahead).toBeGreaterThanOrEqual(-1e-9);
          } else {
            // Being swept off the street into the hopper.
            expect(r.action).toBe("sweep");
            expect(ahead).toBeGreaterThanOrEqual(-1e-9);
          }
        }
      }
    }
    expect(pushed).toBeGreaterThan(100);
    expect(carried).toBeGreaterThan(100);
  });

  it("shows pickup, the last turn and the tip as real stops, not jumps", () => {
    for (const run of RUNS) {
      for (const name of NAMES) {
        const segs = segmentsOf(run, name);
        for (let i = 0; i < segs.length; i++) {
          const s = segs[i];
          expect(s.t1).toBeGreaterThan(s.t0);
          if (i > 0) expect(s.t0).toBeGreaterThanOrEqual(segs[i - 1].t1 - 1e-9);
          if (s.action === "tip") {
            expect(s.t1 - s.t0).toBeCloseTo(TIP_SECONDS, 9);
            expect(TIP_SECONDS).toBeGreaterThanOrEqual(0.6);
            expect(near(s.from, BIN_APPROACH[name]) && near(s.to, BIN_APPROACH[name])).toBe(true);
            expect(turnBetween(s.h0, name === "Olive" ? WEST : EAST)).toBeCloseTo(0, 9);
            const before = segs[i - 1];
            expect(before.action).toBe("carry");
            expect(Math.abs(turnBetween(before.h0, before.h1))).toBeGreaterThan(1); // the turn to face the bin
            expect(before.t1).toBeCloseTo(s.t0, 9);
          }
          if (s.action === "sweep") {
            expect(near(s.from, s.to)).toBe(true);
            expect(s.t1 - s.t0).toBeGreaterThanOrEqual(0.6 - 1e-9);
            expect([ENGAGE_SECONDS, PICKUP_SECONDS].some(x => Math.abs(s.t1 - s.t0 - x) < 1e-9)).toBe(true);
          }
          // No sweeper ever stands and waits for the other: the planned gap never needed a wait.
          expect(s.action).not.toBe("idle");
        }
      }
    }
  });

  it("never leaves a sweeper idle while a free cup lies in its ward", () => {
    for (const [r, run] of RUNS.entries()) {
      for (const f of FRAMES[r]) {
        if (f.time >= run.duration) continue;
        for (const me of f.robots) {
          if (me.action !== "idle") continue;
          const waiting = f.cups.filter(c => c.mode === "street" && c.by === null && wardOf(c) === me.name
            && !f.robots.some(x => x.target === c.id));
          expect(waiting, `${me.name} idle at ${f.time} (bonus ${run.bonus})`).toEqual([]);
        }
      }
    }
  });

  it("reports the remaining route of the current errand, and nothing when idle", () => {
    for (const fs of FRAMES) {
      for (const f of fs) {
        for (const r of f.robots) {
          if (r.action === "idle") {
            expect(r.route).toEqual([]);
            expect(r.target).toBeNull();
          }
          for (const p of r.route) expect(onCentreline(p)).toBe(true);
          if (r.action === "approach" && r.target !== null) expect(r.route.length).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe("sampleStreet", () => {
  it("is deterministic and leaves the run untouched", () => {
    for (const run of RUNS) {
      const before = JSON.stringify(run);
      for (const t of [0, 1.234, 7.5, run.duration / 2, run.duration]) {
        const a = sampleStreet(run, t), b = sampleStreet(run, t);
        expect(b).toEqual(a);
        expect(b).not.toBe(a);
        a.robots[0].route.push({ x: 99, z: 99 });
        a.cups.length = 0;
        a.events.length = 0;
        expect(sampleStreet(run, t)).toEqual(b);
      }
      expect(JSON.stringify(run)).toBe(before);
      expect(frames(run)).toEqual(FRAMES[RUNS.indexOf(run)]);
    }
  });

  it("clamps time to the clip", () => {
    const run = RUNS[0];
    expect(sampleStreet(run, -5)).toEqual(sampleStreet(run, 0));
    expect(sampleStreet(run, Number.NaN)).toEqual(sampleStreet(run, 0));
    expect(sampleStreet(run, 1e9)).toEqual(sampleStreet(run, run.duration));
    expect(sampleStreet(run, Infinity).time).toBe(run.duration);
    expect(sampleStreet(run, -Infinity).time).toBe(0);
    expect(sampleStreet(run, run.duration + 1).time).toBe(run.duration);
  });

  it("returns bots Olive then Basil and cups by id", () => {
    for (const fs of FRAMES) {
      for (const f of fs) {
        expect(f.robots.map(r => r.name)).toEqual(NAMES);
        const ids = f.cups.map((c: Cup) => c.id);
        expect(ids).toEqual([...ids].sort((a, b) => a - b));
      }
    }
  });
});

describe("purity", () => {
  it("imports nothing but its own folder and reads no clock, randomness or React", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    for (const file of readdirSync(dir).filter(f => f.endsWith(".ts") && !f.endsWith(".test.ts"))) {
      const source = readFileSync(join(dir, file), "utf8");
      for (const [, from] of source.matchAll(/from\s+"([^"]+)"/g)) expect(from.startsWith("./"), `${file}: ${from}`).toBe(true);
      expect(source).not.toMatch(/\b(Date|performance|Math\.random|setTimeout|setInterval|requestAnimationFrame|window|document|process)\b/);
    }
  });
});
