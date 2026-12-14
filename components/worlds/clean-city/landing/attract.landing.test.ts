import { describe, expect, it, vi } from "vitest";
import { FLEET_NAMES, type FleetFrame } from "../../../../lib/worlds/clean-city/fleet";
import { createCity, stepCity } from "../../../../lib/worlds/clean-city/sim";
import { DEFAULT_POLICY, FLEET_SIZE } from "../../../../lib/worlds/clean-city/types";
import {
  ATTRACT_HOLD_TICKS, ATTRACT_SEED, ATTRACT_TICKS, ATTRACT_TICKS_PER_SECOND, attractActive, createExample, wantsMotion,
  type AttractEnv, type Example, type ExampleSnapshot,
} from "./attract";
import { clockText, countWord, eventText } from "./story";

const TICK_MS = 1000 / ATTRACT_TICKS_PER_SECOND;

/** A display the test drives by hand. */
function screen() {
  const pending = new Map<number, (now: number) => void>();
  let next = 1;
  return {
    pending,
    scheduler: {
      request: (callback: (now: number) => void) => { pending.set(next, callback); return next++; },
      cancel: (id: number) => { pending.delete(id); },
    },
    draw(now: number) {
      for (const [id, callback] of [...pending]) if (pending.delete(id)) callback(now);
    },
  };
}

/** Runs for `seconds` at `hz`, returning each new snapshot in order. */
function watch(example: Example, seconds: number, hz = 60, start = 0): ExampleSnapshot[] {
  const shown: ExampleSnapshot[] = [];
  const unsubscribe = example.subscribe(() => shown.push(example.getSnapshot()));
  const display = screen();
  const stop = example.run(display.scheduler);
  for (let n = 0; n <= seconds * hz; n++) display.draw(start + (n * 1000) / hz);
  stop();
  unsubscribe();
  expect(display.pending.size, "a stopped example asks for no more frames").toBe(0);
  return shown;
}

/** The same morning stepped by hand, as the example should show it. */
function morning(): ExampleSnapshot[] {
  const city = createCity(ATTRACT_SEED, DEFAULT_POLICY);
  const shot = (): ExampleSnapshot => ({ frame: city.street, tick: city.tick, handoffs: city.stats.handoffs, binned: city.stats.disposed });
  const shots = [shot()];
  while (shots.length <= ATTRACT_TICKS) {
    stepCity(city);
    shots.push(shot());
  }
  return shots;
}

describe("the example morning", () => {
  it("opens on the same deterministic frame every time, with the whole public fleet on the street", () => {
    const first = createExample().getSnapshot();
    expect(first).toEqual(createExample().getSnapshot());
    expect(first).toEqual(morning()[0]);
    expect(first.frame.robots.map(robot => robot.name)).toEqual(FLEET_NAMES.slice(0, FLEET_SIZE));
  });

  it("shows the engine's own frames and counters, tick for tick, then starts the same morning over", () => {
    const cycle = (ATTRACT_TICKS + ATTRACT_HOLD_TICKS) / ATTRACT_TICKS_PER_SECOND;
    const shown = watch(createExample(), cycle + 5);
    const expected = morning();
    expect(shown.slice(0, ATTRACT_TICKS)).toEqual(expected.slice(1));
    expect(shown.slice(ATTRACT_TICKS, ATTRACT_TICKS + 10)).toEqual(expected.slice(0, 10));
  });

  it("shows both outcomes inside one loop: handoffs that stay litter, and cups verified in a bin", () => {
    const shots = morning();
    const rises = (key: "handoffs" | "binned") => shots.findIndex(shot => shot[key] > shots[0][key]);
    expect(rises("handoffs")).toBeGreaterThan(0);
    expect(rises("binned")).toBeGreaterThan(0);
    const last = shots.at(-1)!;
    expect(last.frame.events.filter(event => event.kind === "handoff")).toHaveLength(last.handoffs);
    expect(last.frame.events.filter(event => event.kind === "bin")).toHaveLength(last.binned);
  });

  it("never rewrites a frame it has already handed over", () => {
    const example = createExample();
    const first: FleetFrame = example.getSnapshot().frame;
    const copy = structuredClone(first);
    watch(example, 5);
    expect(first).toEqual(copy);
  });

  it("runs at four ticks a second on any display", () => {
    for (const hz of [30, 60, 144]) {
      const shown = watch(createExample(), 5.1, hz);
      expect(shown.at(-1)?.tick, `${hz} Hz`).toBe(5 * ATTRACT_TICKS_PER_SECOND);
    }
  });

  it("holds the last frame for two seconds before restarting", () => {
    const example = createExample();
    watch(example, ATTRACT_TICKS / ATTRACT_TICKS_PER_SECOND + 0.1);
    expect(example.getSnapshot().tick).toBe(ATTRACT_TICKS);
    watch(example, 1.5);
    expect(example.getSnapshot().tick).toBe(ATTRACT_TICKS);
    watch(example, 1);
    expect(example.getSnapshot().tick).toBeLessThan(10);
  });

  it("resumes where it stopped and never plays through the time it was away", () => {
    const example = createExample();
    watch(example, 3.1);
    const before = example.getSnapshot();
    expect(before.tick).toBe(12);
    watch(example, TICK_MS / 2 / 1000, 60, 3_600_000); // back an hour later, for half a tick
    expect(example.getSnapshot()).toBe(before);
  });

  it("does nothing until it is run, and tells nobody once stopped", () => {
    const example = createExample();
    const listener = vi.fn();
    example.subscribe(listener);
    const display = screen();
    const stop = example.run(display.scheduler);
    stop();
    display.draw(0);
    display.draw(5000);
    expect(listener).not.toHaveBeenCalled();
    expect(example.getSnapshot().tick).toBe(0);
  });
});

describe("when the example may move", () => {
  const on: AttractEnv = { intent: "auto", inView: true, hidden: false, reducedMotion: false };

  it("runs only while on screen, visible and not paused", () => {
    expect(attractActive(on)).toBe(true);
    expect(attractActive({ ...on, inView: false })).toBe(false);
    expect(attractActive({ ...on, hidden: true })).toBe(false);
    expect(attractActive({ ...on, intent: "pause" })).toBe(false);
  });

  it("stays still under reduced motion unless the reader presses Play, and still stops off screen", () => {
    expect(attractActive({ ...on, reducedMotion: true })).toBe(false);
    expect(wantsMotion({ intent: "auto", reducedMotion: true })).toBe(false);
    expect(attractActive({ ...on, reducedMotion: true, intent: "play" })).toBe(true);
    expect(attractActive({ ...on, reducedMotion: true, intent: "play", inView: false })).toBe(false);
  });
});

describe("the example's words", () => {
  const event = { time: 2, name: "Olive", cupId: 4, x: 0, z: 0, credits: 1.5 } as const;

  it("says whether the litter is gone, with the engine's own credits", () => {
    expect(eventText(undefined)).toBe("The streets have just opened.");
    expect(eventText({ ...event, kind: "handoff" })).toBe("Olive pushed a cup over the line. Still litter. +1.50 credits");
    expect(eventText({ ...event, name: "Basil", kind: "bin", credits: -0.25 })).toBe("Basil binned a cup. Gone for good. −0.25 credits");
  });

  it("reads ticks as minutes from 09:00, and small counts as words", () => {
    expect(clockText(0)).toBe("09:00");
    expect(clockText(ATTRACT_TICKS)).toBe("11:00");
    expect([4, 6, 8, 12].map(countWord)).toEqual(["four", "six", "eight", "12"]);
  });
});
