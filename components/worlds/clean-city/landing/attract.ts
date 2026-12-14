/**
 * The landing's living example: the real Clean City engine on a fixed sample day under the posted pay,
 * stepped at the shift's own 1× pace and looped. It is unscored. It writes nothing, sends nothing and has
 * no say in a real shift.
 *
 * Every frame shown is the engine's own `state.street`, and the counters are the engine's own stats. The
 * first snapshot is deterministic, so server markup matches the first client render. The clock only runs
 * while the caller says it may: on screen, tab visible, and motion allowed or asked for.
 */
import { createCity, stepCity } from "../../../../lib/worlds/clean-city/sim";
import { DEFAULT_POLICY, type CityState } from "../../../../lib/worlds/clean-city/types";
import type { FleetFrame } from "../../../../lib/worlds/clean-city/fleet";
import { createStepClock } from "../../../stepClock";

/** A fixed sample day: an example, not today's shift. */
export const ATTRACT_SEED = 20261211;
/** The shift's 1× pace. One tick is one simulated minute. */
export const ATTRACT_TICKS_PER_SECOND = 4;
/** Two simulated hours, 30 seconds of watching, before the same morning starts over. */
export const ATTRACT_TICKS = 120;
/** How long the last frame stays up before the loop restarts: 2 seconds. */
export const ATTRACT_HOLD_TICKS = 2 * ATTRACT_TICKS_PER_SECOND;
/** A stalled browser frame never skips the example ahead by more than this. */
const MAX_STEPS_PER_FRAME = 2;

export type ExampleSnapshot = {
  readonly frame: FleetFrame;
  /** Simulated minutes since 09:00. */
  readonly tick: number;
  readonly handoffs: number;
  /** Cups verified in a bin. */
  readonly binned: number;
};

export type ExampleScheduler = {
  request: (callback: (now: number) => void) => number;
  cancel: (id: number) => void;
};

export interface Example {
  subscribe(listener: () => void): () => void;
  getSnapshot(): ExampleSnapshot;
  /** Runs the loop until the returned stop is called. Time spent stopped is never caught up. */
  run(scheduler: ExampleScheduler): () => void;
}

const sampleCity = () => createCity(ATTRACT_SEED, DEFAULT_POLICY);

const snapshotOf = (city: CityState): ExampleSnapshot => ({
  frame: city.street,
  tick: city.tick,
  handoffs: city.stats.handoffs,
  binned: city.stats.disposed,
});

export function createExample(): Example {
  let city = sampleCity();
  let held = 0;
  let snapshot = snapshotOf(city);
  const listeners = new Set<() => void>();

  /** One tick of the example: a step of the engine, a held frame, or the restart. */
  const tick = () => {
    if (city.tick < ATTRACT_TICKS && !city.ended) {
      stepCity(city);
    } else if (++held >= ATTRACT_HOLD_TICKS) {
      city = sampleCity();
      held = 0;
    } else {
      return;
    }
    snapshot = snapshotOf(city);
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
    run(scheduler) {
      const clock = createStepClock(MAX_STEPS_PER_FRAME);
      let live = true;
      let id = scheduler.request(function loop(now) {
        if (!live) return;
        const before = snapshot;
        for (let n = clock.advance(now, ATTRACT_TICKS_PER_SECOND); n > 0; n--) tick();
        if (snapshot !== before) for (const listener of [...listeners]) listener();
        id = scheduler.request(loop);
      });
      return () => {
        live = false;
        scheduler.cancel(id);
      };
    },
  };
}

/** What the reader asked for. `auto` follows the motion preference. */
export type Intent = "auto" | "play" | "pause";

export type AttractEnv = {
  intent: Intent;
  inView: boolean;
  hidden: boolean;
  reducedMotion: boolean;
};

/** Whether the example is meant to be moving. Reduced motion keeps it still until the reader presses Play. */
export const wantsMotion = ({ intent, reducedMotion }: Pick<AttractEnv, "intent" | "reducedMotion">): boolean =>
  intent === "auto" ? !reducedMotion : intent === "play";

/** The clock runs only while the example is meant to move and someone can see it. */
export const attractActive = (env: AttractEnv): boolean => wantsMotion(env) && env.inView && !env.hidden;
