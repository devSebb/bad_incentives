/**
 * Traffic: books a conflict-free drive through time for one sweeper around everybody else's.
 *
 * Every sweeper always holds a booked plan that ends parked at a post, and a new plan is only accepted if it
 * keeps GAP from every other booked plan at every moment, including after both have parked. So two sweepers
 * never overlap, never meet head-on in a street, and can always fall back on the plan they already hold.
 * Waiting for a bin, a charger or a crossing comes out of the same search.
 *
 * Bounded, weighted A* over (stage, place, heading, gap in the traffic there). Prefer making progress over
 * exploring long detours. Ties are broken by insertion order, never by a wall-clock deadline.
 */
import {
  NODES, NODE_REACHES, driveTicks, nodeAt, reaches, straight, tableTo, trip, turnTicks, turning,
  type Goal, type Point, type Pose,
} from "./map";

/** Sweepers keep at least this far apart, centre to centre. They are about 1.4 wide and 1.6 long. */
export const GAP = 2;
const GAP2 = GAP * GAP - 1e-9;
/** A plan that cannot be booked to finish within this many ticks is not worth waiting for. */
const HORIZON = 200;
const MAX_MOVES = 120;

/** What a sweeper does over a leg. `hold` is waiting for others to pass. */
export type Act =
  | "hold" | "drive" | "sweep" | "push" | "release" | "carry" | "tip" | "charge" | "return" | "tow"
  | "stall";

/** One piece of a plan: an even drive, a turn on the spot or a stop, from tick t0 to tick t1. */
export type Leg = { act: Act; stage: number; t0: number; t1: number; x0: number; z0: number; x1: number; z1: number; h0: number; h1: number };

/** One stop of an errand: drive to a goal (any one of several), then stay there for `dwell` ticks. */
export type Stage = {
  goals: readonly Goal[];
  speed: number;
  act: Act;
  /** Ticks at the goal, given the distance driven in this stage, or null to park there for good. */
  dwell: ((driven: number) => number) | null;
  dwellAct: Act;
  /** No U-turn as the first move: the sweeper is pushing a cup. */
  shove?: boolean;
};

/** A booked sweeper's places from tick `from` on, one per tick. After the last one it stays put. */
export type Track = { from: number; x: number[]; z: number[]; left: number; right: number; top: number; bottom: number };

/** Where a plan puts a sweeper at a tick. Before its first leg or after its last it stands still. */
export function poseAt(legs: readonly Leg[], tick: number, parked: Pose): Pose {
  for (let i = legs.length - 1; i >= 0; i--) {
    const leg = legs[i];
    if (tick < leg.t0) continue;
    if (tick >= leg.t1) return { x: leg.x1, z: leg.z1, turn: leg.h1 };
    const n = leg.t1 - leg.t0, k = tick - leg.t0;
    return {
      x: leg.x0 + (leg.x1 - leg.x0) * k / n + 0, z: leg.z0 + (leg.z1 - leg.z0) * k / n + 0,
      turn: leg.h0 === leg.h1 ? leg.h0 : turning(leg.h0, leg.h1, k),
    };
  }
  return parked;
}

export function trackOf(legs: readonly Leg[], tick: number, parked: Pose): Track {
  const x: number[] = [], z: number[] = [], end = legs.length ? legs[legs.length - 1].t1 : tick;
  let i = 0;
  for (let t = tick; t <= Math.max(end, tick); t++) {
    while (i < legs.length - 1 && legs[i].t1 <= t) i++;
    const p = legs.length ? poseAt([legs[i]], t, parked) : parked;
    x.push(p.x);
    z.push(p.z);
  }
  return {
    from: tick, x, z,
    left: Math.min(...x) - GAP, right: Math.max(...x) + GAP, top: Math.min(...z) - GAP, bottom: Math.max(...z) + GAP,
  };
}

/** True if two sweepers moving evenly over one tick come closer than GAP. */
function meet(ax: number, az: number, bx: number, bz: number, o: Track, k: number): boolean {
  const last = o.x.length - 1, i = k < last ? k : last, j = k + 1 < last ? k + 1 : last;
  const rx = ax - o.x[i], rz = az - o.z[i], dx = bx - o.x[j] - rx, dz = bz - o.z[j] - rz;
  const far = dx * dx + dz * dz;
  let s = far > 0 ? -(rx * dx + rz * dz) / far : 0;
  s = s < 0 ? 0 : s > 1 ? 1 : s;
  const x = rx + dx * s, z = rz + dz * s;
  return x * x + z * z < GAP2;
}

/** True if a drive over ticks [t, t + n] keeps clear of everybody. With p = q it is a stop. */
function clearRun(others: readonly Track[], t: number, n: number, p: Point, q: Point): boolean {
  for (const o of others) {
    if (Math.max(p.x, q.x) <= o.left || Math.min(p.x, q.x) >= o.right ||
        Math.max(p.z, q.z) <= o.top || Math.min(p.z, q.z) >= o.bottom) continue;
    for (let i = 0; i < n; i++) {
      const a = i / n, b = (i + 1) / n;
      if (meet(p.x + (q.x - p.x) * a, p.z + (q.z - p.z) * a, p.x + (q.x - p.x) * b, p.z + (q.z - p.z) * b, o, t + i - o.from)) return false;
    }
  }
  return true;
}

/** True if a sweeper can stand at `p` from tick `t` for good. */
export function clearForGood(others: readonly Track[], t: number, p: Point): boolean {
  for (const o of others) {
    const end = Math.max(t + 1, o.from + o.x.length);
    for (let k = t; k < end; k++) if (meet(p.x, p.z, p.x, p.z, o, k - o.from)) return false;
  }
  return true;
}

/**
 * When a sweeper could stand at one place: for each tick from `tick` on, the first tick after it that somebody
 * passes too close. Two arrivals with the same answer are the same gap in the traffic, and the earlier one can
 * always wait to become the later one, so only the first needs searching from.
 */
export class Traffic {
  private known = new Map<number | string, Float64Array>();
  readonly end: number;
  constructor(readonly others: readonly Track[], readonly tick: number) {
    this.end = others.reduce((t, o) => Math.max(t, o.from + o.x.length - 1), tick);
  }
  until(place: number, p: Point, t: number): number {
    // One decision shares its gap table across all candidate routes. Non-node goals
    // (between stops) can be different places for each offer.
    const key = place < N ? place : `${p.x},${p.z}`;
    let next = this.known.get(key);
    if (!next) {
      const { tick, end } = this, size = end - tick;
      const others = this.others.filter(o => p.x > o.left && p.x < o.right && p.z > o.top && p.z < o.bottom);
      next = new Float64Array(size + 1);
      // After `end` everybody else is parked, so the last tick settles the rest.
      next[size] = others.some(o => meet(p.x, p.z, p.x, p.z, o, end - o.from)) ? end : Infinity;
      for (let i = size - 1; i >= 0; i--) {
        next[i] = others.some(o => meet(p.x, p.z, p.x, p.z, o, tick + i - o.from)) ? tick + i : next[i + 1];
      }
      this.known.set(key, next);
    }
    const i = t - this.tick;
    return i < next.length ? next[i] : next[next.length - 1] === Infinity ? Infinity : t;
  }
}

/** Somewhere reached: a stop, on a heading, at a tick, with `stage` stages behind it. */
type Step = {
  stage: number; place: number; x: number; z: number; turn: number; t: number; driven: number; prev: Step | null;
  /** When the drive or the stop that led here began; before that it held at `prev`. */
  start: number;
  dwelt: boolean;
};
/** A move under consideration. Whether it is clear is checked when it comes up, not when it is listed: most never do. */
type Move = { f: number; t: number; seq: number; run: number; to: Step };

/** A binary heap on (f, later tick first, insertion order). */
class Queue {
  private heap: Move[] = [];
  private before(a: Move, b: Move) {
    return a.f !== b.f ? a.f < b.f : a.t !== b.t ? a.t > b.t : a.seq < b.seq;
  }
  push(move: Move) {
    const { heap } = this;
    let i = heap.push(move) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (!this.before(move, heap[up])) break;
      heap[i] = heap[up];
      i = up;
    }
    heap[i] = move;
  }
  pop(): Move | undefined {
    const { heap } = this, top = heap[0], last = heap.pop();
    if (!last || heap.length === 0) return top;
    let i = 0;
    for (;;) {
      let c = 2 * i + 1;
      if (c >= heap.length) break;
      if (c + 1 < heap.length && this.before(heap[c + 1], heap[c])) c++;
      if (!this.before(heap[c], last)) break;
      heap[i] = heap[c];
      i = c;
    }
    heap[i] = last;
    return top;
  }
}

const N = NODES.length;

/** A conflict-free plan through the stages, or null if none can be booked within the search budget. */
export function book(start: Pose, stages: readonly Stage[], gaps: Traffic): Leg[] | null {
  const { others, tick, end } = gaps;
  // Free-flow ticks still needed from the goal of each stage, once its stop there is over.
  const after = new Array<number>(stages.length).fill(0);
  for (let s = stages.length - 2; s >= 0; s--) {
    const next = stages[s + 1], from = stages[s].goals[0];
    const pose = { x: from.x, z: from.z, turn: from.turn ?? 0 };
    let best = Infinity;
    for (const goal of next.goals) {
      const t = trip(pose, goal, next.speed, next.shove);
      if (t) best = Math.min(best, t.ticks + (next.dwell ? next.dwell(t.length) : 0));
    }
    after[s] = best + after[s + 1];
  }
  const goals = stages.map((stage, s) => stage.goals.map(goal => {
    const node = nodeAt(goal);
    return { ...goal, node, place: node >= 0 ? node : N + 1 + s, ticks: tableTo(goal, stage.speed).ticks };
  }));

  const queue = new Queue(), seen = new Set<string>();
  let seq = 0;
  const list = (to: Step, run: number, rest: number) => {
    if (to.t - tick <= HORIZON) queue.push({ f: to.t + 2 * rest, t: to.t, seq: seq++, run, to });
  };
  const first = nodeAt(start), origin = first >= 0 ? first : N;
  list({ stage: 0, place: origin, x: start.x, z: start.z, turn: start.turn, t: tick, driven: 0, prev: null, start: tick, dwelt: false }, 0, 0);

  const budget = stages[0].act === "tow" ? 3000 : MAX_MOVES;
  for (let n = 0; n < budget; n++) {
    const move = queue.pop();
    if (!move) return null;
    const at = move.to, { prev, run } = move.to.prev ? { prev: move.to.prev, run: move.run } : { prev: null, run: 0 };
    const leave = gaps.until(at.place, at, at.t);
    const key = `${at.stage},${at.place},${at.turn},${leave}`;
    if (prev && !at.dwelt) {
      // Hold at `prev`, turn there, then drive. It must be gone before anybody needs the spot.
      const from = at.t - run, latest = gaps.until(prev.place, prev, prev.t);
      if (from > latest) continue;
      const later = (by: number) => {
        if (from + by <= latest) list({ ...at, t: at.t + by, start: at.start + by }, run, (move.f - move.t) / 2);
      };
      if (!seen.has(key) && !clearRun(others, from, run, prev, at)) {
        // A blocked, parked destination cannot clear. Otherwise retry in short intervals
        // instead of flooding the queue with the same failed drive at every minute.
        if (from < end) later(3);
        continue;
      }
      if (leave !== Infinity) later(Math.max(1, leave + 1 - at.t)); // the next gap in the traffic there
    }
    if (seen.has(key)) continue;
    seen.add(key);
    if (at.stage === stages.length) return legsOf(at, stages);

    const stage = stages[at.stage], rest = after[at.stage];
    for (const goal of goals[at.stage]) {
      if (at.x === goal.x && at.z === goal.z) {
        const turn = goal.turn ?? at.turn, t = at.t + turnTicks(at.turn, turn) + (stage.dwell ? stage.dwell(at.driven) : 0);
        if (stage.dwell ? t > leave : leave !== Infinity) continue;
        list({ stage: at.stage + 1, place: at.place, x: at.x, z: at.z, turn, t, driven: 0, prev: at, start: at.t, dwelt: true }, 0, rest);
      } else if (goal.node < 0) { // a kerb stand between two stops
        const last = straight(at, goal);
        if (!last) continue;
        const spin = turnTicks(at.turn, last.turn);
        if (stage.shove && spin === 4) continue;
        const ticks = driveTicks(last.length, stage.speed), driven = at.driven + last.length;
        const finish = (goal.turn === null ? 0 : turnTicks(last.turn, goal.turn)) + (stage.dwell ? stage.dwell(driven) : 0);
        list({ stage: at.stage, place: goal.place, x: goal.x, z: goal.z, turn: last.turn, t: at.t + spin + ticks, driven, prev: at, start: at.t, dwelt: false }, ticks, finish + rest);
      }
    }
    for (const r of at.place < N ? NODE_REACHES[at.place] : reaches(at)) {
      const spin = turnTicks(at.turn, r.turn);
      if (stage.shove && spin === 4) continue;
      const ticks = driveTicks(r.length, stage.speed), driven = at.driven + r.length;
      let onward = Infinity;
      for (const goal of goals[at.stage]) onward = Math.min(onward, goal.ticks[r.node * 4 + r.turn / 2]);
      if (onward === Infinity) continue;
      list({ stage: at.stage, place: r.node, x: r.x, z: r.z, turn: r.turn, t: at.t + spin + ticks, driven, prev: at, start: at.t, dwelt: false }, ticks, onward + (stage.dwell ? stage.dwell(driven) : 0) + rest);
    }
  }
  return null;
}

function legsOf(end: Step, stages: readonly Stage[]): Leg[] {
  const steps: Step[] = [];
  for (let s: Step | null = end; s; s = s.prev) steps.unshift(s);
  const legs: Leg[] = [];
  const add = (act: Act, stage: number, t0: number, t1: number, p: Point, q: Point, h0: number, h1: number) => {
    if (t1 > t0) legs.push({ act, stage, t0, t1, x0: p.x, z0: p.z, x1: q.x, z1: q.z, h0, h1 });
  };
  for (let i = 1; i < steps.length; i++) {
    const a = steps[i - 1], b = steps[i], stage = stages[a.stage], go = b.start + turnTicks(a.turn, b.turn);
    add("hold", a.stage, a.t, b.start, a, a, a.turn, a.turn);
    add(stage.act, a.stage, b.start, go, a, a, a.turn, b.turn);
    add(b.dwelt ? stage.dwellAct : stage.act, a.stage, go, b.t, a, b, b.turn, b.turn);
  }
  return legs;
}
