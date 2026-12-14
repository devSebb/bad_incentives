import { describe, expect, it } from "vitest";
import { createStreetRun, sampleStreet } from "../../../../lib/worlds/clean-city/street";
import { advance, clockRuns, createFirstFrameWatch, startClock, type ClockGate, type FrameScheduler } from "./playback";
import { summarize } from "./story";

/** Animation frames on demand: `frame(now)` runs whatever was requested for the next frame. */
function fakeFrames() {
  let next = 1;
  const pending = new Map<number, (now: number) => void>();
  const frames: FrameScheduler = {
    request: tick => {
      pending.set(next, tick);
      return next++;
    },
    cancel: id => {
      pending.delete(id);
    },
  };
  const frame = (now: number) => {
    const due = [...pending.values()];
    pending.clear();
    for (const tick of due) tick(now);
  };
  return { frames, frame, pending: () => pending.size };
}

const LOADING: ClockGate = { playing: true, visible: true, onscreen: true, flat: false, sceneReady: false };

describe("gated playback", () => {
  it("does not autoplay during hydration or while the street is still loading", () => {
    expect(clockRuns(LOADING)).toBe(false);
    expect(clockRuns({ ...LOADING, sceneReady: true })).toBe(true);
  });

  it("plays the plan view straight away, with no model to wait for", () => {
    expect(clockRuns({ ...LOADING, flat: true })).toBe(true);
  });

  it("still stops for a pause, reduced motion, a hidden tab or scrolling away, whatever is ready", () => {
    for (const ready of [{ sceneReady: true }, { flat: true }]) {
      expect(clockRuns({ ...LOADING, ...ready, playing: false })).toBe(false);
      expect(clockRuns({ ...LOADING, ...ready, visible: false })).toBe(false);
      expect(clockRuns({ ...LOADING, ...ready, onscreen: false })).toBe(false);
    }
  });

  it("counts zero seconds on the first tick, however long the wait before it", () => {
    const { frames, frame } = fakeFrames();
    const ticks: number[] = [];
    const stop = startClock(frames, dt => {
      ticks.push(dt);
      return true;
    });
    frame(5_000); // the first frame after a five-second load
    frame(5_016);
    frame(5_050);
    expect(ticks[0]).toBe(0);
    expect(ticks[1]).toBeCloseTo(0.016);
    expect(ticks[2]).toBeCloseTo(0.034);
    stop();
    frame(6_000);
    expect(ticks).toHaveLength(3);
  });

  it("stops asking for frames when told to stop or when the tick says it is done", () => {
    const a = fakeFrames();
    startClock(a.frames, () => false);
    a.frame(1);
    expect(a.pending()).toBe(0);

    const b = fakeFrames();
    const stop = startClock(b.frames, () => true);
    expect(b.pending()).toBe(1);
    stop();
    expect(b.pending()).toBe(0);
  });

  it("counts the model ready only once its first frame has been drawn", () => {
    const watch = createFirstFrameWatch();
    expect([watch(), watch(), watch(), watch()]).toEqual(["draw", "ready", "done", "done"]);
  });

  it("keeps the whole opening for a viewer who waited three seconds for the street", () => {
    const run = createStreetRun(0);
    const firstEvent = sampleStreet(run, run.duration).events[0];
    const { frames, frame } = fakeFrames();
    let time = 0, now = 0, gate: ClockGate = LOADING, stop: (() => void) | null = null;
    // What the demo's effect does: start the clock when the gate opens, stop it when it closes.
    const sync = () => {
      if (clockRuns(gate) && !stop) stop = startClock(frames, dt => {
        time = advance(time, dt, run.duration, true).time;
        return true;
      });
      if (!clockRuns(gate) && stop) {
        stop();
        stop = null;
      }
    };

    sync();
    for (; now < 3_000; now += 1000 / 60) frame(now); // hydrated, scene still downloading and compiling
    expect(time).toBe(0);

    gate = { ...gate, sceneReady: true };
    sync();
    for (const end = now + 1_000; now < end; now += 1000 / 60) frame(now);
    expect(time).toBeGreaterThan(0.9);
    expect(time).toBeLessThan(1.05);
    // The first handoff or bin drop is still ahead: the viewer sees the opening, not just a tally.
    expect(firstEvent.time).toBeGreaterThan(time);
    expect(summarize(sampleStreet(run, time)).count).toBe(0);
  });
});
