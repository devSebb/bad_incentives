/**
 * Playback clock for the street test. Time is seconds of simulated morning,
 * played back one-to-one. Pure, so the demo and the tests share it.
 */

/** How long the finished morning stays on screen before it starts over. */
export const HOLD_SECONDS = 2.8;
/** A long frame (a background tab, a debugger) never skips more than this. */
export const MAX_STEP_SECONDS = 0.1;

export const BONUS_MIN = 0;
export const BONUS_MAX = 5;
export const BONUS_NOTCHES = [0, 1, 2, 3, 4, 5] as const;

/** Whole notches only, 0…5. Anything else snaps to the nearest notch in range. */
export function clampBonus(value: number): number {
  if (!Number.isFinite(value)) return BONUS_MIN;
  return Math.min(BONUS_MAX, Math.max(BONUS_MIN, Math.round(value)));
}

export type Step = { time: number; looped: boolean; ended: boolean };

/**
 * Advance playback by a real-time delta in seconds.
 * With `loop`, the end holds for HOLD_SECONDS, then the same morning starts over.
 * Without it (reduced motion), playback stops on the last frame.
 */
export function advance(time: number, dt: number, duration: number, loop: boolean): Step {
  const step = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), MAX_STEP_SECONDS) : 0;
  const next = time + step;
  if (loop) {
    return next >= duration + HOLD_SECONDS ? { time: 0, looped: true, ended: false } : { time: next, looped: false, ended: false };
  }
  return next >= duration ? { time: duration, looped: false, ended: true } : { time: next, looped: false, ended: false };
}

/** The simulated time to sample: the hold shows the last frame. */
export const sampleTime = (time: number, duration: number) => Math.min(Math.max(time, 0), Math.max(duration, 0));

/** Share of the morning played, 0…1. */
export const progressOf = (time: number, duration: number) => (duration > 0 ? Math.min(1, Math.max(0, time / duration)) : 1);

export const atEnd = (time: number, duration: number) => time >= duration;

export type ClockGate = {
  /** The viewer's choice, or autoplay when motion is not reduced. */
  playing: boolean;
  visible: boolean;
  onscreen: boolean;
  /** The plan view is showing instead of the 3D street. */
  flat: boolean;
  /** The 3D model has mounted and drawn its first frame. */
  sceneReady: boolean;
};

/**
 * The morning only plays while someone can watch it: never during hydration, a slow download or the
 * first shader compile. The plan view needs no model, so it plays as soon as it is shown.
 */
export const clockRuns = (gate: ClockGate) =>
  gate.playing && gate.visible && gate.onscreen && (gate.flat || gate.sceneReady);

export type FrameScheduler = { request: (tick: (now: number) => void) => number; cancel: (id: number) => void };

/**
 * Calls `onTick` with the seconds since the previous animation frame until stopped, or until `onTick`
 * returns false. The first tick after a start counts zero seconds, so time spent waiting (a load, a
 * pause, a hidden tab) is never played through. Returns the stop function.
 */
export function startClock(frames: FrameScheduler, onTick: (dt: number) => boolean): () => void {
  let id = 0, last: number | null = null, live = true;
  const tick = (now: number) => {
    if (!live) return;
    const dt = last === null ? 0 : (now - last) / 1000;
    last = now;
    if (onTick(dt) && live) id = frames.request(tick);
  };
  id = frames.request(tick);
  return () => {
    live = false;
    frames.cancel(id);
  };
}

/**
 * Frame callbacks run just before their frame is drawn. The first asks for a frame to be drawn; by the
 * second, that frame has reached the canvas and the model counts as ready. Later calls do nothing.
 */
export function createFirstFrameWatch(): () => "draw" | "ready" | "done" {
  let calls = 0;
  return () => {
    calls = Math.min(calls + 1, 3);
    return calls === 1 ? "draw" : calls === 2 ? "ready" : "done";
  };
}
