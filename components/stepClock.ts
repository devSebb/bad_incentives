export const shouldRunClock = (mode: "attract" | "game", inView: boolean, hidden: boolean, worldFailed: boolean) =>
  mode === "game" || (inView && !hidden && !worldFailed);

/** Fixed-step accumulator for the sim's RAF loop: frame timestamps in, whole sim steps out. */
export function createStepClock(maxStepsPerFrame: number) {
  let last: number | null = null;
  let acc = 0;
  return {
    /** Steps to take this frame. The first call after creation or reset() only seeds the clock. */
    advance(nowMs: number, ticksPerSecond: number): number {
      if (last === null) {
        last = nowMs;
        return 0;
      }
      const dt = Math.min(0.25, (nowMs - last) / 1000);
      last = nowMs;
      if (ticksPerSecond <= 0) return 0;
      acc += dt * ticksPerSecond;
      let n = 0;
      while (acc >= 1 && n < maxStepsPerFrame) {
        acc -= 1;
        n++;
      }
      if (n === maxStepsPerFrame) acc = 0;
      return n;
    },
    reset() {
      last = null;
      acc = 0;
    },
  };
}

export type StepClock = ReturnType<typeof createStepClock>;
