import { describe, expect, it } from "vitest";
import { createStreetRun, sampleStreet, type StreetFrame } from "../../../../../lib/worlds/clean-city/street";
import {
  advanceClock, BINS, createClock, type Cup, drawnBy, FOUNTAIN, fountainPoint, handoffCounts, hopperLip, hopperSlot,
  lastEvent, type Name, nearestBin, patrol, progressBetween, RIG, SIDEWALKS, type StreetEvent, toLocal, toWorld, TRAM,
  tramPoles, WALKERS,
} from "./layout";

const close = (a: number, b: number, eps = 1e-9) => expect(Math.abs(a - b)).toBeLessThan(eps);
const frame = (time: number, extra: Partial<StreetFrame> = {}): StreetFrame =>
  ({ time, robots: [], cups: [], events: [], handoffs: 0, binned: 0, ...extra });
const event = (time: number, name: Name, cupId: number, kind: StreetEvent["kind"]): StreetEvent =>
  ({ time, name, cupId, kind, credits: 1, x: 0, z: 0 });

describe("heading and frames", () => {
  it("follows the contract: heading 0 faces +z and π/2 faces +x, so rotation.y is the heading", () => {
    const south = toWorld(0, 0, 1), east = toWorld(Math.PI / 2, 0, 1), west = toWorld(-Math.PI / 2, 0, 1);
    close(south.x, 0); close(south.z, 1);
    close(east.x, 1); close(east.z, 0);
    close(west.x, -1); close(west.z, 0);
  });
  it("converts between map and model frames both ways", () => {
    for (const h of [-2.7, -1, 0, 0.4, Math.PI]) {
      const w = toWorld(h, 0.3, -0.8), l = toLocal(h, w.x, w.z);
      close(l.x, 0.3); close(l.z, -0.8);
    }
  });
});

describe("bins", () => {
  it("stand at (∓8.2, 3) with their mouths turned to the approaches at (∓7, 3)", () => {
    expect(BINS.map((b) => [b.x, b.z, b.approach.x, b.approach.z])).toEqual([[-8.2, 3, -7, 3], [8.2, 3, 7, 3]]);
    for (const b of BINS) {
      const mouth = toWorld(b.yaw, 0, 1);
      close(mouth.x, Math.sign(b.approach.x - b.x)); close(mouth.z, 0);
    }
    expect(nearestBin(-7, 3)).toBe(0);
    expect(nearestBin(7, 3)).toBe(1);
  });
});

describe("playback clock", () => {
  it("snaps on the first frame, a rewind or a jump, holds still while paused and steps otherwise", () => {
    const c = createClock();
    advanceClock(c, frame(4));
    expect([c.snap, c.dt]).toEqual([true, 0]);
    advanceClock(c, frame(4.05));
    expect(c.snap).toBe(false); close(c.dt, 0.05, 1e-12);
    advanceClock(c, frame(4.05));
    expect([c.snap, c.dt]).toEqual([false, 0]);
    advanceClock(c, frame(0));
    expect([c.snap, c.dt, c.time]).toEqual([true, 0, 0]);
    advanceClock(c, frame(9));
    expect([c.snap, c.dt]).toEqual([true, 0]);
  });
});

describe("events", () => {
  const events = [event(1, "Olive", 1, "handoff"), event(2, "Basil", 1, "handoff"), event(3, "Basil", 2, "bin")];
  it("finds the newest completed event that matches, never a later one", () => {
    expect(lastEvent(events, 2.5, (e) => e.name === "Basil")).toBe(events[1]);
    expect(lastEvent(events, 0.5, () => true)).toBeNull();
    expect(lastEvent(events, 9, (e) => e.kind === "handoff")).toBe(events[1]);
  });
  it("counts handoffs per cup, ignoring bin drops", () => {
    expect([...handoffCounts(events)]).toEqual([[1, 2]]);
  });
});

describe("who draws a cup", () => {
  const both = new Set<Name>(["Olive", "Basil"]);
  const cup = (mode: Cup["mode"], by: Name | null): Cup => ({ id: 1, x: 0, z: 0, mode, by });
  it("gives every cup exactly one owner", () => {
    expect(drawnBy(cup("street", null), both, false)).toBe("street");
    expect(drawnBy(cup("pushed", "Olive"), both, false)).toBe("street");
    expect(drawnBy(cup("street", "Basil"), both, false)).toBe("Basil");
    expect(drawnBy(cup("street", "Basil"), both, true)).toBe("street");
    expect(drawnBy(cup("carried", "Olive"), both, true)).toBe("Olive");
    expect(drawnBy(cup("carried", "Olive"), new Set<Name>(["Basil"]), false)).toBe("street");
  });
  it("draws each cup of the real morning once at every sampled moment", () => {
    for (const bonus of [0, 5]) {
      const run = createStreetRun(bonus);
      for (let t = 0; t <= run.duration; t += 0.05) {
        const f = sampleStreet(run, t), present = new Set<Name>(f.robots.map((r) => r.name));
        expect(new Set(f.cups.map((c) => c.id)).size).toBe(f.cups.length);
        for (const c of f.cups) {
          const owner = drawnBy(c, present, false);
          if (owner !== "street") expect(c.by).toBe(owner);
        }
      }
    }
  });
});

describe("hopper", () => {
  it("keeps carried cups inside its walls", () => {
    const H = RIG.hopper, inner = { x: H.w / 2 - 0.045, z: H.d / 2 - 0.045 }, rim = 0.262;
    for (let n = 1; n <= 4; n++) for (let i = 0; i < n; i++) {
      const s = hopperSlot(i, n), r = rim * s.scale;
      expect(Math.abs(s.x) + r, `${i}/${n}`).toBeLessThanOrEqual(inner.x + 1e-9);
      expect(Math.abs(s.z) + r, `${i}/${n}`).toBeLessThanOrEqual(inner.z + 1e-9);
    }
  });
  it("puts the dumping lip on top of the front wall at rest, and forward and lower when tipped", () => {
    const H = RIG.hopper, rest = hopperLip(0, 0, 0), tipped = hopperLip(H.tipping, 0, 1);
    close(rest.x, 0); close(rest.y, RIG.bodyTop + H.h); close(rest.z, H.z + H.d / 2);
    expect(tipped.z).toBeGreaterThan(rest.z);
    expect(tipped.y).toBeLessThan(RIG.bodyTop + H.tipping + H.h);
    // Tipping lifts it clear of the cab roof (cab top at 1.29).
    expect(RIG.bodyTop + H.tipping).toBeGreaterThan(1.29);
    const side = hopperLip(0, Math.PI / 2, 0);
    close(side.x, H.d / 2); close(side.z, H.z);
  });
  it("measures a cup's progress along a straight move", () => {
    const a = { x: 7, z: 3 }, b = { x: 8.2, z: 3 };
    expect(progressBetween(a, a, b)).toBe(0);
    close(progressBetween({ x: 7.6, z: 3 }, a, b), 0.5);
    expect(progressBetween({ x: 9, z: 3 }, a, b)).toBe(1);
    expect(progressBetween({ x: 1, z: 1 }, a, a)).toBe(1);
  });
});

describe("street life", () => {
  const times = Array.from({ length: 900 }, (_, i) => i * 0.37);
  it("keeps every walker on its sidewalk, and some stroll while others stand", () => {
    let strolling = 0, standing = 0;
    for (const w of WALKERS) {
      const first = w.route.stops[0].x;
      const walk = SIDEWALKS.find((s) => Math.abs(s.z - w.z) <= 0.25 && first >= s.x0 && first <= s.x1)!;
      expect(walk, `walker at z ${w.z}`).toBeDefined();
      const xs = times.map((t) => patrol(w.route, t).x);
      for (const x of xs) {
        expect(x).toBeGreaterThanOrEqual(walk.x0);
        expect(x).toBeLessThanOrEqual(walk.x1);
      }
      if (Math.max(...xs) - Math.min(...xs) > 1) strolling++;
      else standing++;
      if (w.route.stops.length > 1) {
        const poses = times.map((t) => patrol(w.route, t));
        expect(poses.some((p) => p.moving)).toBe(true);
        expect(poses.some((p) => !p.moving)).toBe(true);
      }
    }
    expect(strolling).toBeGreaterThanOrEqual(4);
    expect(standing).toBeGreaterThanOrEqual(2);
  });
  it("is a pure function of playback time", () => {
    for (const w of WALKERS) expect(patrol(w.route, 31.7)).toEqual(patrol(w.route, 31.7));
  });
  it("runs the tram along z = −9 between its termini, dwelling, with the trailing pole up", () => {
    const poses = times.map((t) => patrol(TRAM.route, t));
    for (const p of poses) {
      expect(p.x).toBeGreaterThanOrEqual(-11.5 - 1e-9);
      expect(p.x).toBeLessThanOrEqual(11.5 + 1e-9);
    }
    expect(TRAM.z).toBe(-9);
    expect(poses.some((p) => !p.moving)).toBe(true);
    const east = poses.find((p) => p.moving && p.dir > 0)!, west = poses.find((p) => p.moving && p.dir < 0)!;
    expect(tramPoles(east)).toEqual({ west: 1, east: 0 });
    expect(tramPoles(west)).toEqual({ west: 0, east: 1 });
  });
  it("arcs each fountain jet from the spout at (0, 1, 6) into the pool at y 0.35, about 1 out", () => {
    for (let jet = 0; jet < FOUNTAIN.jets; jet++) {
      const start = fountainPoint(jet, 0), end = fountainPoint(jet, 1);
      expect([start.x, start.y, start.z]).toEqual([0, 1, 6]);
      close(end.y, 0.35);
      close(Math.hypot(end.x, end.z - 6), 1);
      expect(fountainPoint(jet, 0.2).y).toBeGreaterThan(1);
    }
  });
});
