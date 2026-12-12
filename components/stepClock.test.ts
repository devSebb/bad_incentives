import { describe, expect, it } from "vitest";
import { createStepClock, shouldRunClock } from "./stepClock";

describe("shouldRunClock", () => {
  it("runs the attract demo only while visible, in view, and the renderer is healthy", () => {
    expect(shouldRunClock("attract", true, false, false)).toBe(true);
  });

  it("stops attract when it leaves view or the tab hides, and resumes on return", () => {
    expect(shouldRunClock("attract", false, false, false)).toBe(false);
    expect(shouldRunClock("attract", true, true, false)).toBe(false);
    expect(shouldRunClock("attract", true, false, false)).toBe(true);
  });

  it("keeps attract stopped after a renderer failure through scroll away/back until reset", () => {
    let failed = false;
    expect(shouldRunClock("attract", true, false, failed)).toBe(true);
    failed = true; // renderer fails while visible
    expect(shouldRunClock("attract", true, false, failed)).toBe(false);
    expect(shouldRunClock("attract", false, false, failed)).toBe(false); // scrolled away
    expect(shouldRunClock("attract", true, false, failed)).toBe(false); // scrolled back
    failed = false; // reset clears the failure
    expect(shouldRunClock("attract", true, false, failed)).toBe(true);
  });

  it("never stops game mode for renderer failure or visibility signals", () => {
    for (const inView of [true, false])
      for (const hidden of [true, false])
        for (const failed of [true, false]) expect(shouldRunClock("game", inView, hidden, failed)).toBe(true);
  });
});

/** Total steps over a run of frames `gap` ms apart, after the seeding frame at t=0. */
const run = (clock: ReturnType<typeof createStepClock>, frames: number, gap: number, tps: number, start = 0) => {
  let total = 0;
  for (let i = 1; i <= frames; i++) total += clock.advance(start + i * gap, tps);
  return total;
};

describe("the sim step clock", () => {
  it("seeds on the first frame and takes no steps", () => {
    expect(createStepClock(60).advance(123_456, 5)).toBe(0);
  });

  it("takes 5 steps for one second at 5 ticks per second, at any frame rate", () => {
    const one = createStepClock(60);
    one.advance(0, 5);
    // Four frames of 250ms (the dt clamp) span a second.
    expect(run(one, 4, 250, 5)).toBe(5);
    // Sixteen 62.5ms frames (exact in binary) span the same second.
    const fast = createStepClock(60);
    fast.advance(0, 5);
    expect(run(fast, 16, 62.5, 5)).toBe(5);
  });

  it("clamps a single long frame to 0.25s of sim time", () => {
    const c = createStepClock(60);
    c.advance(0, 5);
    // 10s at 5 tps would be 50 steps; the clamp allows 0.25 × 5 = 1.25 → 1 step.
    expect(c.advance(10_000, 5)).toBe(1);
    // The 0.25 remainder carries: 0.25 + 0.25 × 5 = 1.5 → 1 step.
    expect(c.advance(20_000, 5)).toBe(1);
    // 0.5 + 0.2 × 5 = 1.5 → 1 step.
    expect(c.advance(20_200, 5)).toBe(1);
  });

  it("does not catch up after reset(): the first frame after a long gap only re-seeds", () => {
    const c = createStepClock(60);
    c.advance(0, 5);
    expect(run(c, 30, 1000 / 60, 5)).toBe(2);
    c.reset();
    expect(c.advance(3_600_000, 5)).toBe(0);
    expect(c.advance(3_600_000 + 200, 5)).toBe(1);
  });

  it("drops the backlog when the per-frame step cap is hit", () => {
    const c = createStepClock(3);
    c.advance(0, 100);
    // 0.25s × 100 tps = 25 owed; capped at 3 and the remaining 22 are discarded.
    expect(c.advance(250, 100)).toBe(3);
    // Fresh accumulator: 0.02s × 100 = 2 steps, not 3 (no leftover from the cap).
    expect(c.advance(270, 100)).toBe(2);
  });

  it("takes no steps and accumulates nothing while paused, but keeps tracking time", () => {
    const c = createStepClock(60);
    c.advance(0, 5);
    expect(c.advance(150, 5)).toBe(0); // 0.75 owed
    expect(c.advance(10_000, 0)).toBe(0);
    expect(c.advance(20_000, 0)).toBe(0);
    // Unpaused: only the last 50ms counts (0.25 more), so the earlier 0.75 now completes one step.
    expect(c.advance(20_050, 5)).toBe(1);
    expect(c.advance(20_100, 5)).toBe(0);
  });
});
