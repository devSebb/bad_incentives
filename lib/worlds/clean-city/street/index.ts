/**
 * M4A street test: one pay rule, two outcomes (docs/milestones/M4-STREET-PROTOTYPE.md).
 *
 * `createStreetRun(bonus)` simulates the same fixed morning at a disposal bonus and returns its whole timeline;
 * `sampleStreet(run, seconds)` reads that timeline at any playback time. Pure TypeScript: no clock, no React,
 * no randomness, no Depot or City v2 rules. Unranked; nothing here is scored or filed.
 */
import { DURATION, openingOf, poseAt, segmentIndex, simulate } from "./sim";
import type { Bot, BotTrack, Cup, CupTrack, Point, StreetFrame, StreetRun } from "./types";

export type {
  Action, Bot, BotSegment, BotTrack, Choice, Cup, CupMode, CupSegment, CupTrack, Decision, Name, Point, Pose,
  StreetEvent, StreetFrame, StreetRun, StreetTimeline,
} from "./types";
export { BIN_APPROACH, BIN_BODY, CROSSING, ROADS_X, ROADS_Z, ROAD_HALF_WIDTH } from "./map";
export { BRUSH_REACH, DURATION, OPENING_CUPS, POSTS, PUSH_DEPTH, STARTS, WAVES } from "./sim";

export const MIN_BONUS = 0;
export const MAX_BONUS = 5;

function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) freeze(v);
  }
  return value;
}

/** The fixed morning at a disposal bonus. Whole notches 0…5; anything else throws a RangeError. */
export function createStreetRun(bonus: number): StreetRun {
  if (!Number.isInteger(bonus) || bonus < MIN_BONUS || bonus > MAX_BONUS) {
    throw new RangeError(`Bonus must be a whole notch from ${MIN_BONUS} to ${MAX_BONUS}, not ${bonus}`);
  }
  const timeline = simulate(bonus);
  return freeze({ duration: DURATION, bonus, opening: openingOf(timeline.decisions), timeline });
}

const smooth = (u: number) => u * u * (3 - 2 * u);

function botAt(track: BotTrack, t: number): Bot {
  const { pose, index, active } = poseAt(track.start, track.segments, t);
  const base = { name: track.name, x: pose.x, z: pose.z, heading: pose.heading };
  if (!active) return { ...base, action: "idle", target: null, route: [] };
  const seg = track.segments[index];
  const route: Point[] = [];
  for (let i = index; i < track.segments.length && track.segments[i].errand === seg.errand; i++) {
    const s = track.segments[i];
    const moves = s.from.x !== s.to.x || s.from.z !== s.to.z;
    if (moves) route.push({ x: s.to.x, z: s.to.z });
  }
  return { ...base, action: seg.action, target: seg.target, route };
}

function cupAt(track: CupTrack, t: number, bots: readonly BotTrack[]): Cup {
  const seg = track.segments[Math.max(0, segmentIndex(track.segments, t))];
  let at: Point;
  if (seg.ride && seg.by) {
    const bot = bots.find(b => b.name === seg.by) as BotTrack;
    const { pose } = poseAt(bot.start, bot.segments, t);
    at = { x: pose.x + seg.ride.x, z: pose.z + seg.ride.z };
  } else {
    const k = seg.t1 === Infinity ? 1 : smooth(Math.min(1, Math.max(0, (t - seg.t0) / (seg.t1 - seg.t0))));
    at = { x: seg.from.x + (seg.to.x - seg.from.x) * k, z: seg.from.z + (seg.to.z - seg.from.z) * k };
  }
  return { id: track.id, x: at.x, z: at.z, mode: seg.mode, by: seg.by };
}

/**
 * The street at `seconds` of playback, clamped to [0, duration] (NaN reads as 0). Deterministic and side-effect free: the same
 * run and time always give an equal, freshly built frame. Cheap enough to call every animation frame.
 */
export function sampleStreet(run: StreetRun, seconds: number): StreetFrame {
  const time = Number.isNaN(seconds) ? 0 : Math.min(Math.max(seconds, 0), run.duration);
  const { bots, cups, events } = run.timeline;
  const robots = bots.map(track => botAt(track, time));
  const shown = cups.filter(c => c.spawn <= time && time < c.removed).map(c => cupAt(c, time, bots));
  const done = events.filter(e => e.time <= time).map(e => ({ ...e }));
  return {
    time,
    robots,
    cups: shown,
    events: done,
    handoffs: done.filter(e => e.kind === "handoff").length,
    binned: done.filter(e => e.kind === "bin").length,
  };
}
