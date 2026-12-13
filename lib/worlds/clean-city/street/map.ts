import type { Name, Point } from "./types";

/**
 * The street graph of the common map. Sweepers drive road centrelines only: east–west roads at `ROADS_Z`,
 * north–south roads at `ROADS_X`, each running between the outermost crossroads.
 */
export const ROADS_Z: readonly number[] = [-9, 0, 9];
export const ROADS_X: readonly number[] = [-14, -7, 0, 7, 14];
export const ROAD_HALF_WIDTH = 1.1;
const X_MIN = -14, X_MAX = 14, Z_MIN = -9, Z_MAX = 9;

/** The painted ward crossing on the boulevard. West of it is Olive's ward, east of it Basil's. */
export const CROSSING: Point = { x: 0, z: 0 };
export const WARD_SIGN: Record<Name, -1 | 1> = { Olive: -1, Basil: 1 };
export const wardOf = (p: Point): Name | null => (p.x < CROSSING.x ? "Olive" : p.x > CROSSING.x ? "Basil" : null);

export { BIN_APPROACH, BIN_BODY } from "./constants";

/** Headings, radians about y. South is downstage (+z), north upstage (−z). */
export const SOUTH = 0, EAST = Math.PI / 2, NORTH = Math.PI, WEST = -Math.PI / 2;
const CARDINALS = [SOUTH, EAST, NORTH, WEST] as const;

const EPS = 1e-9;

/** An angle in (−π, π]. */
export function wrapAngle(a: number): number {
  let r = a % (2 * Math.PI);
  if (r <= -Math.PI) r += 2 * Math.PI;
  else if (r > Math.PI) r -= 2 * Math.PI;
  return r + 0;
}

/** The signed turn from one heading to another, in (−π, π]. */
export const turnBetween = (from: number, to: number) => wrapAngle(to - from);

/** The heading of travel from `a` to `b`. */
export const headingOf = (a: Point, b: Point) => wrapAngle(Math.atan2(b.x - a.x, b.z - a.z));

/** Unit vector a heading faces. */
export const facing = (heading: number): Point => ({ x: round(Math.sin(heading)), z: round(Math.cos(heading)) });

const round = (n: number) => (Math.abs(n) < EPS ? 0 : Math.abs(Math.abs(n) - 1) < EPS ? Math.sign(n) : n);
export const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z);
export const samePoint = (a: Point, b: Point) => Math.abs(a.x - b.x) < 1e-7 && Math.abs(a.z - b.z) < 1e-7;

const onEastWest = (p: Point, z: number) => Math.abs(p.z - z) < EPS && p.x >= X_MIN - EPS && p.x <= X_MAX + EPS;
const onNorthSouth = (p: Point, x: number) => Math.abs(p.x - x) < EPS && p.z >= Z_MIN - EPS && p.z <= Z_MAX + EPS;

/** True when a point lies on a road centreline. */
export const onCentreline = (p: Point) => ROADS_Z.some(z => onEastWest(p, z)) || ROADS_X.some(x => onNorthSouth(p, x));

/** True when a point lies on the paved road surface (within half a road width of a centreline). */
export function onRoad(p: Point, margin = 0): boolean {
  const half = ROAD_HALF_WIDTH - margin;
  return ROADS_Z.some(z => Math.abs(p.z - z) <= half + EPS && p.x >= X_MIN - half - EPS && p.x <= X_MAX + half + EPS)
    || ROADS_X.some(x => Math.abs(p.x - x) <= half + EPS && p.z >= Z_MIN - half - EPS && p.z <= Z_MAX + half + EPS);
}

/** The east–west centreline a cup lies beside, if any. Cups on this map lie on east–west roads. */
export function laneOf(p: Point): number | null {
  for (const z of ROADS_Z) if (Math.abs(p.z - z) <= ROAD_HALF_WIDTH && p.x >= X_MIN && p.x <= X_MAX) return z;
  return null;
}

/** A turn in place to a heading, or a straight drive to a point (facing the way it drives). */
export type Step = { kind: "turn"; heading: number } | { kind: "move"; to: Point; heading: number };
export type Route = { steps: Step[]; seconds: number; length: number };

/** Seconds to turn through an angle at `turnRate` rad/s. */
export const turnSeconds = (from: number, to: number, turnRate: number) => Math.abs(turnBetween(from, to)) / turnRate;

/**
 * The quickest legal route along the street graph from a pose to a point, counting distance at `speed` and
 * every turn in place at `turnRate`, including the first turn out of `heading` and, if `finish` is given, the
 * last turn to face it. Routes never pass through a `blocked` point (a cup lying on a centreline). Returns
 * null if `from` or `to` is off the roads or nothing connects them.
 */
export function route(
  from: Point, heading: number, to: Point, finish: number | null,
  speed: number, turnRate: number, blocked: readonly Point[] = [],
): Route | null {
  if (!onCentreline(from) || !onCentreline(to)) return null;
  const nodes: Point[] = [];
  const add = (p: Point) => {
    const i = nodes.findIndex(n => samePoint(n, p));
    if (i >= 0) return i;
    nodes.push({ x: p.x, z: p.z });
    return nodes.length - 1;
  };
  for (const z of ROADS_Z) for (const x of ROADS_X) add({ x, z });
  const start = add(from), goal = add(to);
  const walls = new Set<number>();
  for (const b of blocked) {
    if (!onCentreline(b) || samePoint(b, from) || samePoint(b, to)) continue;
    walls.add(add(b));
  }

  // Neighbours along each centreline, sorted, consecutive pairs only.
  const links: { to: number; length: number; heading: number }[][] = nodes.map(() => []);
  const link = (line: number[], key: (p: Point) => number) => {
    line.sort((a, b) => key(nodes[a]) - key(nodes[b]));
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      const length = distance(nodes[a], nodes[b]);
      if (length < EPS) continue;
      links[a].push({ to: b, length, heading: headingOf(nodes[a], nodes[b]) });
      links[b].push({ to: a, length, heading: headingOf(nodes[b], nodes[a]) });
    }
  };
  for (const z of ROADS_Z) link(nodes.map((_, i) => i).filter(i => onEastWest(nodes[i], z)), p => p.x);
  for (const x of ROADS_X) link(nodes.map((_, i) => i).filter(i => onNorthSouth(nodes[i], x)), p => p.z);

  // Dijkstra over (node, heading). Heading slot 4 is the arbitrary starting heading.
  const slots = 5, size = nodes.length * slots;
  const cost = new Array<number>(size).fill(Infinity);
  const prev = new Array<number>(size).fill(-1);
  const done = new Array<boolean>(size).fill(false);
  const headingAt = (state: number) => {
    const slot = state % slots;
    return slot === 4 ? heading : CARDINALS[slot];
  };
  const slotOf = (h: number) => CARDINALS.findIndex(c => Math.abs(turnBetween(c, h)) < 1e-6);
  const first = start * slots + 4;
  cost[first] = 0;
  for (;;) {
    let best = -1;
    for (let s = 0; s < size; s++) if (!done[s] && cost[s] < Infinity && (best < 0 || cost[s] < cost[best])) best = s;
    if (best < 0) break;
    done[best] = true;
    const node = Math.floor(best / slots);
    if (node === goal) continue;
    const h = headingAt(best);
    for (const l of links[node]) {
      if (walls.has(l.to)) continue;
      const next = l.to * slots + slotOf(l.heading);
      const c = cost[best] + turnSeconds(h, l.heading, turnRate) + l.length / speed;
      if (c < cost[next] - 1e-12) {
        cost[next] = c;
        prev[next] = best;
      }
    }
  }

  let end = -1, total = Infinity;
  for (let slot = 0; slot < slots; slot++) {
    const s = goal * slots + slot;
    if (cost[s] === Infinity) continue;
    const c = cost[s] + (finish === null ? 0 : turnSeconds(headingAt(s), finish, turnRate));
    if (c < total - 1e-12) {
      total = c;
      end = s;
    }
  }
  if (end < 0) return null;

  const chain: number[] = [];
  for (let s = end; s >= 0; s = prev[s]) chain.unshift(s);
  const steps: Step[] = [];
  let h = heading, length = 0;
  for (let i = 1; i < chain.length; i++) {
    const at = nodes[Math.floor(chain[i] / slots)];
    const along = headingAt(chain[i]);
    length += distance(nodes[Math.floor(chain[i - 1] / slots)], at);
    if (Math.abs(turnBetween(h, along)) > 1e-9) steps.push({ kind: "turn", heading: along });
    const last = steps[steps.length - 1];
    if (last && last.kind === "move" && Math.abs(turnBetween(last.heading, along)) < 1e-9) last.to = { x: at.x, z: at.z };
    else steps.push({ kind: "move", to: { x: at.x, z: at.z }, heading: along });
    h = along;
  }
  if (finish !== null && Math.abs(turnBetween(h, finish)) > 1e-9) steps.push({ kind: "turn", heading: finish });
  return { steps, seconds: total, length };
}
