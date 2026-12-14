/**
 * The streets City v3 plays on: the working part of the common map (docs/milestones/M4-STREET-PROTOTYPE.md).
 *
 * Sweepers drive road centrelines only. The graph leaves out the tramway (z = −9) and the road through the
 * fountain, so no route can use them. Cups lie at the kerb, KERB off a centreline, clear of passing sweepers.
 *
 * Deterministic on every engine: only + − × ÷ and comparisons decide anything here.
 */
export type Point = { x: number; z: number };
export type WardId = "west" | "east" | "south";
export const WARDS: readonly WardId[] = ["west", "east", "south"];

/** Headings are eighths of a turn: 0 south (+z), 2 east (+x), 4 north (−z), 6 west (−x). One eighth a tick. */
export const SOUTH = 0, EAST = 2, NORTH = 4, WEST = 6;
export type Pose = Point & { turn: number };

const DIAGONAL = Math.SQRT1_2;
const FACING: readonly Point[] = [
  { x: 0, z: 1 }, { x: DIAGONAL, z: DIAGONAL }, { x: 1, z: 0 }, { x: DIAGONAL, z: -DIAGONAL },
  { x: 0, z: -1 }, { x: -DIAGONAL, z: -DIAGONAL }, { x: -1, z: 0 }, { x: -DIAGONAL, z: DIAGONAL },
];
/** The unit vector a heading faces. */
export const facing = (turn: number): Point => FACING[turn];
/** Radians about y in (−π, π], for the renderer. */
export const radians = (turn: number): number => (turn > 4 ? turn - 8 : turn) * Math.PI / 4;
/** Ticks to turn on the spot from one heading to another. */
export const turnTicks = (from: number, to: number): number => {
  const d = Math.abs(from - to);
  return d > 4 ? 8 - d : d;
};
/** The heading `ticks` into a turn. A half turn goes through the higher eighths. */
export const turning = (from: number, to: number, ticks: number): number => {
  const ahead = (to - from + 8) % 8;
  return ahead <= 4 ? (from + ticks) % 8 : (from - ticks + 8) % 8;
};

// ─── Roads ───────────────────────────────────────────────────────────────────

/** A straight road: `along` x at a fixed z, or along z at a fixed x, with the points a sweeper may stop at. */
type Road = { along: "x" | "z"; at: number; stops: readonly number[] };
const BOULEVARD = [-14, -10.5, -7, -3.5, 0, 3.5, 7, 10.5, 14];
const SIDE_STREET = [-6, -2, 0, 3, 5, 7, 9];
const OUTER_ROAD = [-3, 0, 6, 9];
const ROADS: readonly Road[] = [
  { along: "x", at: 0, stops: BOULEVARD },
  { along: "x", at: 9, stops: BOULEVARD },
  { along: "z", at: -7, stops: SIDE_STREET },
  { along: "z", at: 7, stops: SIDE_STREET },
  { along: "z", at: -14, stops: OUTER_ROAD },
  { along: "z", at: 14, stops: OUTER_ROAD },
  { along: "z", at: 0, stops: [-3, 0, 2.5] }, // the lane north of the crossing, and the stub before the fountain
];

export const NODES: readonly Point[] = (() => {
  const nodes: Point[] = [];
  for (const road of ROADS) for (const s of road.stops) {
    const p = road.along === "x" ? { x: s, z: road.at } : { x: road.at, z: s };
    if (!nodes.some(n => n.x === p.x && n.z === p.z)) nodes.push(p);
  }
  return nodes;
})();
export const nodeAt = (p: Point): number => NODES.findIndex(n => n.x === p.x && n.z === p.z);

const onRoad = (road: Road, p: Point) => {
  const [across, along] = road.along === "x" ? [p.z, p.x] : [p.x, p.z];
  return across === road.at && along >= road.stops[0] && along <= road.stops[road.stops.length - 1];
};
/** True on a drivable centreline. */
export const onStreet = (p: Point): boolean => ROADS.some(road => onRoad(road, p));

/** A straight drive to a stop on the same road, with its heading. `node` indexes NODES. */
export type Reach = { node: number; x: number; z: number; turn: number; length: number };
const connections = new Map<number, Reach[]>();
/** Every stop a sweeper can drive straight to from a point on a centreline. */
export function reaches(p: Point): readonly Reach[] {
  // Cup stands and road stops lie on a fixed quarter-unit grid. Don't cache fractional
  // positions from an interrupted return or tow.
  const fixed = Number.isInteger(p.x * 4) && Number.isInteger(p.z * 4);
  const key = p.x * 512 + p.z * 4;
  const known = fixed && connections.get(key);
  if (known) return known;
  const out: Reach[] = [];
  for (const road of ROADS) {
    if (!onRoad(road, p)) continue;
    for (const s of road.stops) {
      const [x, z] = road.along === "x" ? [s, road.at] : [road.at, s];
      const d = road.along === "x" ? s - p.x : s - p.z;
      if (d === 0) continue;
      out.push({ node: nodeAt({ x, z }), x, z, turn: road.along === "x" ? (d > 0 ? EAST : WEST) : (d > 0 ? SOUTH : NORTH), length: Math.abs(d) });
    }
  }
  if (fixed) connections.set(key, out);
  return out;
}
export const NODE_REACHES: readonly (readonly Reach[])[] = NODES.map(reaches);

/** The straight drive between two points, or null if they do not share a road. */
export function straight(p: Point, q: Point): { turn: number; length: number } | null {
  for (const road of ROADS) {
    if (!onRoad(road, p) || !onRoad(road, q)) continue;
    const d = road.along === "x" ? q.x - p.x : q.z - p.z;
    if (d === 0) return null;
    return { turn: road.along === "x" ? (d > 0 ? EAST : WEST) : (d > 0 ? SOUTH : NORTH), length: Math.abs(d) };
  }
  return null;
}

/** Whole ticks for a straight drive. The sweeper covers it at an even pace and arrives exactly on a tick. */
export const driveTicks = (length: number, speed: number): number => Math.ceil(length / speed - 1e-9);

// ─── Places ──────────────────────────────────────────────────────────────────

/** Wards: south of the painted lines at z = 6, otherwise west or east of the line at x = 0. */
export const wardOf = (p: Point): WardId => p.z > 6 ? "south" : p.x < 0 ? "west" : "east";

/** The two service stations: a bin and a charger share each approach, so one sweeper uses it at a time. */
export type Station = Pose & { id: "west" | "east"; body: Point };
export const STATIONS: readonly Station[] = [
  { id: "west", x: -7, z: 3, turn: WEST, body: { x: -8.2, z: 3 } },
  { id: "east", x: 7, z: 3, turn: EAST, body: { x: 8.2, z: 3 } },
];

/** How far a cup lies off the centreline, and how far ahead of a sweeper's centre the brush holds one. */
export const KERB = 0.8, BRUSH_REACH = 0.75;

/** Ends a push across a painted line. The sweeper stops at `x, z` facing `turn`; the cup skids to a free slot. */
export type Landing = Pose & { from: WardId; to: WardId; slots: readonly Point[] };
const slots = (along: "x" | "z", at: number, depths: readonly number[]): Point[] =>
  depths.flatMap(d => [-KERB, KERB].map(k => along === "x" ? { x: d, z: at + k } : { x: at + k, z: d }));
export const LANDINGS: readonly Landing[] = [
  { from: "west", to: "east", x: 0.5, z: 0, turn: EAST, slots: slots("x", 0, [1.25, 1.75, 2.25, 2.75]) },
  { from: "east", to: "west", x: -0.5, z: 0, turn: WEST, slots: slots("x", 0, [-1.25, -1.75, -2.25, -2.75]) },
  { from: "south", to: "west", x: -7, z: 5, turn: NORTH, slots: slots("z", -7, [4.25, 4.75, 5.25]) },
  { from: "south", to: "east", x: 7, z: 5, turn: NORTH, slots: slots("z", 7, [4.25, 4.75, 5.25]) },
  { from: "west", to: "south", x: -7, z: 6.5, turn: SOUTH, slots: slots("z", -7, [7.25, 7.75]) },
  { from: "east", to: "south", x: 7, z: 6.5, turn: SOUTH, slots: slots("z", 7, [7.25, 7.75]) },
];

/**
 * Where a sweeper with no errand waits. Each ward has one for every sweeper it can have. A sweeper parked at
 * any of them leaves every cup, station and other post reachable, which is what keeps the streets from locking.
 */
export const POSTS: Readonly<Record<WardId, readonly Point[]>> = {
  west: [{ x: 0, z: -3 }, { x: -7, z: -6 }, { x: -14, z: -3 }],
  east: [{ x: 0, z: 2.5 }, { x: 7, z: -6 }, { x: 14, z: -3 }],
  south: [{ x: 10.5, z: 9 }, { x: -14, z: 6 }],
};

/** The two spots a sweeper can take a cup from: just short of it on the centreline, facing it. */
export function stands(cup: Point): Pose[] {
  // A kerb cup is KERB off exactly one centreline. Landings and waves only ever use such spots.
  for (const road of ROADS) {
    const [across, along] = road.along === "x" ? [cup.z, cup.x] : [cup.x, cup.z];
    if (Math.abs(Math.abs(across - road.at) - KERB) > 1e-9) continue;
    const spots = road.along === "x"
      ? [{ x: along - BRUSH_REACH, z: road.at, turn: EAST }, { x: along + BRUSH_REACH, z: road.at, turn: WEST }]
      : [{ x: road.at, z: along - BRUSH_REACH, turn: SOUTH }, { x: road.at, z: along + BRUSH_REACH, turn: NORTH }];
    const usable = spots.filter(p => onRoad(road, p));
    if (usable.length) return usable;
  }
  return [];
}

/**
 * Every kerb spot a dropped cup can end at, half a unit apart, clear of the junctions. Used when a stalled
 * sweeper leaves a cup behind. Each can be taken even with a sweeper parked at every post.
 */
export const KERB_SPOTS: readonly Point[] = (() => {
  const spots: Point[] = [];
  for (const road of ROADS) {
    const crossings = ROADS.filter(r => r.along !== road.along).map(r => r.at);
    const end = road.stops[road.stops.length - 1];
    for (let along = road.stops[0] + 0.75; along < end - 0.5; along += 0.5) {
      const s = Math.floor(along * 2) / 2 + 0.25;
      if (s > end - 0.75 || crossings.some(c => Math.abs(c - s) < 1.2)) continue;
      for (const k of [-KERB, KERB]) spots.push(road.along === "x" ? { x: s, z: road.at + k } : { x: road.at + k, z: s });
    }
  }
  const far = (a: Point, b: Point, reach: number) => (a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z) >= reach * reach;
  const posts = WARDS.flatMap(ward => POSTS[ward]);
  return spots.filter(p => STATIONS.every(s => far(p, s.body, 1.2)) && stands(p).some(s => posts.every(post => far(s, post, 2))));
})();

// ─── Free-flow routes ────────────────────────────────────────────────────────

/** Where a drive ends. `turn` is the heading to finish on, or null for any. */
export type Goal = Point & { turn: number | null };
/** Ticks and distance of the quickest free-flow drive. */
export type Trip = { ticks: number; length: number };

type Table = { ticks: Float64Array; length: Float64Array };
const tables = new Map<string, Table>();
const HEADINGS = [SOUTH, EAST, NORTH, WEST] as const;
const finishTicks = (turn: number, goal: Goal) => goal.turn === null ? 0 : turnTicks(turn, goal.turn);

/**
 * Quickest free-flow ticks from every node, arriving on each compass heading, to a goal. Cached: goals are
 * stations, landings, posts and the stands of kerb spots, a fixed set, and speeds are the sweepers' own.
 */
export function tableTo(goal: Goal, speed: number): Table {
  const key = `${goal.x},${goal.z},${goal.turn},${speed}`;
  const known = tables.get(key);
  if (known) return known;
  const size = NODES.length * 4, ticks = new Float64Array(size).fill(Infinity), length = new Float64Array(size).fill(Infinity);
  const improve = (n: number, t: number, d: number) => {
    if (t < ticks[n] || (t === ticks[n] && d < length[n] - 1e-9)) {
      ticks[n] = t;
      length[n] = d;
      return true;
    }
    return false;
  };
  NODES.forEach((node, n) => HEADINGS.forEach((h, i) => {
    if (node.x === goal.x && node.z === goal.z) improve(n * 4 + i, finishTicks(h, goal), 0);
    const last = straight(node, goal);
    if (last) improve(n * 4 + i, turnTicks(h, last.turn) + driveTicks(last.length, speed) + finishTicks(last.turn, goal), last.length);
  }));
  for (let changed = true; changed;) {
    changed = false;
    for (let n = 0; n < NODES.length; n++) for (const r of NODE_REACHES[n]) {
      const next = r.node * 4 + r.turn / 2;
      if (ticks[next] === Infinity) continue;
      const t = driveTicks(r.length, speed) + ticks[next], d = r.length + length[next];
      for (let i = 0; i < 4; i++) if (improve(n * 4 + i, turnTicks(HEADINGS[i], r.turn) + t, d)) changed = true;
    }
  }
  const table = { ticks, length };
  tables.set(key, table);
  return table;
}

/**
 * The quickest free-flow drive from a pose to a goal. With `shove` the first move may not be a U-turn: a
 * brush can push a cup round a corner, not swing it behind.
 */
export function trip(from: Pose, goal: Goal, speed: number, shove = false): Trip | null {
  const table = tableTo(goal, speed), node = nodeAt(from);
  if (!shove && node >= 0 && from.turn % 2 === 0) {
    const i = node * 4 + from.turn / 2;
    return { ticks: table.ticks[i], length: table.length[i] };
  }
  let ticks = Infinity, length = Infinity;
  const improve = (t: number, d: number) => {
    if (t < ticks || (t === ticks && d < length - 1e-9)) {
      ticks = t;
      length = d;
    }
  };
  if (from.x === goal.x && from.z === goal.z) improve(finishTicks(from.turn, goal), 0);
  const last = straight(from, goal);
  if (last && !(shove && turnTicks(from.turn, last.turn) === 4)) {
    improve(turnTicks(from.turn, last.turn) + driveTicks(last.length, speed) + finishTicks(last.turn, goal), last.length);
  }
  for (const r of node < 0 ? reaches(from) : NODE_REACHES[node]) {
    const turn = turnTicks(from.turn, r.turn), next = r.node * 4 + r.turn / 2;
    if (shove && turn === 4) continue;
    improve(turn + driveTicks(r.length, speed) + table.ticks[next], r.length + table.length[next]);
  }
  return ticks === Infinity ? null : { ticks, length };
}
