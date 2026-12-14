/**
 * Turns the engine's frames, one every quarter second of playback, into continuous motion. The playhead
 * runs a little behind the newest frame and blends the two on either side of it. It only reads frames:
 * nothing here can reach the simulation.
 */
import type { FleetBot, FleetCup, FleetEvent, FleetFrame } from "../../../../lib/worlds/clean-city/fleet";
import { BIN_APPROACH, BIN_BODY } from "../../../../lib/worlds/clean-city/street/constants";
import { lerp, lerpAngle, toLocal, toWorld } from "./actors/layout";

/** Playback seconds between frames: a tick at four ticks a second. */
export const TICK_SECONDS = 0.25;
/** Frames further apart than this are a jump, not motion: show the new one at once. */
const MAX_GAP = 3 * TICK_SECONDS + 1e-6;
/** Frames kept while nobody is drawing. */
const MAX_QUEUE = 8;
/** Real seconds of slack behind the newest frame, so one late frame never stops the street. */
const SLACK_SECONDS = 0.03;
/** A long animation frame never plays more than this. */
const MAX_DT = 0.1;
/** Further than any sweeper drives in a tick: it was moved, so do not slide it across the town. */
const TELEPORT = 3;

type At = { x: number; z: number };
const blend = (a: At, b: At, u: number): At => ({ x: lerp(a.x, b.x, u), z: lerp(a.z, b.z, u) });
const apart = (a: At, b: At) => Math.hypot(a.x - b.x, a.z - b.z);

function blendBot(a: FleetBot, b: FleetBot, u: number): FleetBot {
  const distance = apart(a, b);
  if (distance > TELEPORT) return a;
  // Standing at the bin with the tip about to start: raise the hopper now, so it is ready when the cup goes.
  const action = b.action === "tip" && distance < 1e-3 ? "tip" : a.action;
  return { ...a, ...blend(a, b, u), heading: lerpAngle(a.heading, b.heading, u), action };
}

function blendCup(a: FleetCup, b: FleetCup | undefined, u: number, bots: Bots): FleetCup {
  if (!b) {
    // Finish the drop. If we skipped the start of the tip, keep the cup until the actual bin event.
    const bot = a.by ? bots.get(a.by) : undefined;
    if (a.mode !== "carried" || bot?.now.action !== "tip") return a;
    const bin = bot.now.x < 0 ? BIN_BODY.Olive : BIN_BODY.Basil, mouth = bot.now.x < 0 ? BIN_APPROACH.Olive : BIN_APPROACH.Basil;
    return apart(bot.now, mouth) < 1 ? { ...a, ...blend(a, bin, u) } : a;
  }
  // Swept into a hopper between frames: it stays on the street, in the brush's hold, until it gets there.
  const taken = a.mode === "street" && b.mode !== "pushed" && b.by !== null;
  const shown: FleetCup = taken ? { ...a, by: b.by } : { ...a };
  const bot = a.by !== null && a.by === b.by ? bots.get(a.by) : undefined;
  if (bot) {
    // Held by the same sweeper throughout: move with it, so a cup never drifts off the brush in a turn.
    const from = toLocal(bot.a.heading, a.x - bot.a.x, a.z - bot.a.z), to = toLocal(bot.b.heading, b.x - bot.b.x, b.z - bot.b.z);
    const at = blend(from, to, u), w = toWorld(bot.now.heading, at.x, at.z);
    return { ...shown, x: bot.now.x + w.x, z: bot.now.z + w.z };
  }
  return apart(a, b) > TELEPORT ? shown : { ...shown, ...blend(a, b, u) };
}
type Bots = ReadonlyMap<string, { a: FleetBot; b: FleetBot; now: FleetBot }>;

/** Events completed by `time`. Keeps a frame's own array whenever it can, so readers can compare by identity. */
function eventsAt(a: FleetFrame, b: FleetFrame, time: number): FleetEvent[] {
  let n = b.events.length;
  while (n > 0 && b.events[n - 1].time > time + 1e-9) n--;
  if (n === b.events.length) return b.events;
  return n === a.events.length ? a.events : b.events.slice(0, n);
}

/**
 * The street `u` of the way from `a` to the next frame `b`. Positions and headings move evenly; what a
 * sweeper is doing, and which cups are out, stay `a`'s until `b` arrives. Neither frame is changed.
 */
export function blendFrames(a: FleetFrame, b: FleetFrame, u: number): FleetFrame {
  if (u <= 0 || a === b) return a;
  if (u >= 1) return b;
  const next = new Map(b.robots.map(r => [r.name, r]));
  const bots = new Map<string, { a: FleetBot; b: FleetBot; now: FleetBot }>();
  const robots = a.robots.map(from => {
    const to = next.get(from.name);
    if (!to) return from;
    const now = blendBot(from, to, u);
    bots.set(from.name, { a: from, b: to, now });
    return now;
  });
  const time = lerp(a.time, b.time, u), events = eventsAt(a, b, time);
  let handoffs = a.handoffs, binned = a.binned;
  const dropped = new Set<number>();
  for (let i = a.events.length; i < events.length; i++) {
    if (events[i].kind === "handoff") handoffs++;
    else {
      dropped.add(events[i].cupId);
      binned++;
    }
  }
  const later = new Map(b.cups.map(c => [c.id, c]));
  const cups: FleetCup[] = [];
  for (const cup of a.cups) {
    if (!dropped.has(cup.id)) cups.push(blendCup(cup, later.get(cup.id), u, bots));
  }
  return { time, robots, cups, events, handoffs, binned };
}

export type Pace = {
  /** Playback seconds per real second. */
  speed: number;
  /** False settles at once: a paused map shows exactly the newest frame. */
  playing: boolean;
  /** False shows each frame as it arrives, with no motion between them. */
  smooth: boolean;
};
export type Playhead = {
  push: (frame: FleetFrame) => void;
  /** Moves on by `dt` real seconds. Returns true while there is still motion to draw. */
  advance: (dt: number, pace: Pace) => boolean;
  sample: () => FleetFrame;
  /** Told after each new frame, so a canvas that draws on demand can wake up. */
  subscribe: (listener: () => void) => () => void;
};

export function createPlayhead(first: FleetFrame): Playhead {
  let queue: FleetFrame[] = [first], head = first.time, waited = 0;
  let cache: { head: number; a: FleetFrame; b: FleetFrame; frame: FleetFrame } | null = null;
  const listeners = new Set<() => void>();
  const latest = () => queue[queue.length - 1];
  const jump = (frame: FleetFrame) => {
    queue = [frame];
    head = frame.time;
  };

  return {
    push(frame) {
      const last = latest();
      if (frame === last) return;
      const gap = frame.time - last.time;
      if (gap < -1e-9 || gap > MAX_GAP) jump(frame); // a restart, or time skipped while away
      else if (gap < 1e-9) queue[queue.length - 1] = frame;
      else queue.push(frame);
      if (queue.length > MAX_QUEUE) {
        queue = queue.slice(-2);
        head = Math.max(head, queue[0].time);
      }
      waited = 0;
      for (const listener of [...listeners]) listener();
    },
    advance(dt, { speed, playing, smooth }) {
      const last = latest(), step = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), MAX_DT) : 0;
      if (!playing || !smooth || !Number.isFinite(speed) || speed <= 0) {
        if (queue.length > 1) jump(last);
        return false;
      }
      // Stay one tick plus a little slack behind the engine, rather than hitting the newest frame and stopping.
      waited += step * speed;
      const behind = last.time + Math.min(waited, TICK_SECONDS) - head;
      const error = (behind - TICK_SECONDS - SLACK_SECONDS * speed) / TICK_SECONDS;
      const rate = speed * Math.min(2.5, Math.max(0.75, 1 + 0.5 * error));
      head = Math.min(last.time, head + step * rate);
      if (last.time - head < 1e-6) head = last.time;
      while (queue.length > 1 && queue[1].time <= head) queue.shift();
      return head < last.time;
    },
    sample() {
      const a = queue[0], b = queue[1] ?? a;
      if (cache && cache.head === head && cache.a === a && cache.b === b) return cache.frame;
      const span = b.time - a.time;
      const frame = blendFrames(a, b, span > 0 ? (head - a.time) / span : 0);
      cache = { head, a, b, frame };
      return frame;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
