import { describe, expect, it } from "vitest";
import { BONUS_NOTCHES, HOLD_SECONDS, MAX_STEP_SECONDS, advance, atEnd, clampBonus, progressOf, sampleTime } from "./playback";

describe("street playback clock", () => {
  it("plays the whole morning, holds the last frame, then starts the same morning over", () => {
    const duration = 18;
    let time = 0, real = 0, held = 0;
    for (let i = 0; i < 10_000; i++) {
      const step = advance(time, 1 / 60, duration, true);
      real += 1 / 60;
      if (step.looped) {
        expect(step.time).toBe(0);
        break;
      }
      expect(step.ended).toBe(false);
      if (step.time >= duration) held += 1 / 60;
      expect(sampleTime(step.time, duration)).toBeLessThanOrEqual(duration);
      time = step.time;
    }
    expect(real).toBeCloseTo(duration + HOLD_SECONDS, 1);
    expect(held).toBeGreaterThan(HOLD_SECONDS - 0.05);
  });

  it("stops on the last frame instead of looping when motion is reduced", () => {
    expect(advance(17.95, 0.1, 18, false)).toEqual({ time: 18, looped: false, ended: true });
    expect(advance(10, 0.05, 18, false)).toEqual({ time: 10.05, looped: false, ended: false });
  });

  it("never jumps more than one short step, and ignores negative or broken deltas", () => {
    expect(advance(3, 5, 18, true).time).toBeCloseTo(3 + MAX_STEP_SECONDS);
    expect(advance(3, -1, 18, true).time).toBe(3);
    expect(advance(3, Number.NaN, 18, true).time).toBe(3);
  });

  it("samples inside the morning and reports progress from 0 to 1", () => {
    expect(sampleTime(-1, 18)).toBe(0);
    expect(sampleTime(19.5, 18)).toBe(18);
    expect(progressOf(9, 18)).toBe(0.5);
    expect(progressOf(20, 18)).toBe(1);
    expect(progressOf(0, 0)).toBe(1);
    expect(atEnd(18, 18)).toBe(true);
    expect(atEnd(17.9, 18)).toBe(false);
  });

  it("keeps the bin bonus to whole notches 0 to 5", () => {
    expect(BONUS_NOTCHES).toEqual([0, 1, 2, 3, 4, 5]);
    expect(clampBonus(2.4)).toBe(2);
    expect(clampBonus(2.6)).toBe(3);
    expect(clampBonus(-1)).toBe(0);
    expect(clampBonus(9)).toBe(5);
    expect(clampBonus(Number.NaN)).toBe(0);
  });
});
