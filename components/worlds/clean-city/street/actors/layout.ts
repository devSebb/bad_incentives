// Pure placement and motion rules for the street actors. No three.js, no React:
// everything here is a function of the supplied frame and its playback time.
import type { FleetBot, FleetCup, FleetEvent, FleetFrame, FleetName } from "../../../../../lib/worlds/clean-city/fleet";
import { BIN_APPROACH, BIN_BODY, BRUSH_REACH } from "../../../../../lib/worlds/clean-city/street/constants";

// The fleet's shapes. Phase A's two-sweeper `StreetFrame` is one of these, so the same actors draw both.
export type Frame = FleetFrame;
export type Bot = FleetBot;
export type Cup = FleetCup;
export type StreetEvent = FleetEvent;
export type Name = FleetName;
export type Action = Bot["action"];
type Point = { x: number; z: number };
type Point3 = { x: number; y: number; z: number };

/** Who is out in this frame, in its order. Joined, it changes only when the fleet does. */
export const rosterKey = (frame: Frame) => frame.robots.map((r) => r.name).join(" ");
export const rosterOf = (key: string) => (key ? key.split(" ") : []) as Name[];

export const TAU = Math.PI * 2;

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const clamp01 = (v: number) => clamp(v, 0, 1);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => {
  const u = clamp01(t);
  return u * u * (3 - 2 * u);
};
export const frac = (v: number) => v - Math.floor(v);
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export const lerpAngle = (a: number, b: number, t: number) => a + wrapAngle(b - a) * t;

/** Ease `value` towards `target` over `dt` seconds of playback. A paused clock (dt 0) holds it. */
export function follow(value: number, target: number, rate: number, dt: number) {
  return dt > 0 ? target + (value - target) * Math.exp(-rate * dt) : value;
}
export function followAngle(value: number, target: number, rate: number, dt: number) {
  return dt > 0 ? value + wrapAngle(target - value) * (1 - Math.exp(-rate * dt)) : value;
}

/**
 * Contract heading: radians about y, 0 faces +z and π/2 faces +x. Models are built facing +z, so a
 * model's `rotation.y` is the heading itself. `toWorld` and `toLocal` convert between that model's
 * frame and the map.
 */
export function toWorld(heading: number, lx: number, lz: number): Point {
  const c = Math.cos(heading), s = Math.sin(heading);
  return { x: lx * c + lz * s, z: -lx * s + lz * c };
}
export function toLocal(heading: number, dx: number, dz: number): Point {
  const c = Math.cos(heading), s = Math.sin(heading);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

// ---------------------------------------------------------------------------------------------
// Playback clock

export type Clock = {
  frame: Frame | null;
  /** Playback seconds of the current frame. */
  time: number;
  /** Playback seconds since the previous rendered frame; 0 while paused or after a snap. */
  dt: number;
  /** First frame, a rewind (replay) or a jump: eased values should take their targets at once. */
  snap: boolean;
};
export const MAX_STEP = 1;
export const createClock = (): Clock => ({ frame: null, time: 0, dt: 0, snap: true });
export function advanceClock(clock: Clock, frame: Frame) {
  const first = clock.frame === null, step = frame.time - clock.time;
  clock.snap = first || step < -1e-6 || step > MAX_STEP;
  clock.dt = clock.snap ? 0 : Math.max(0, step);
  clock.time = frame.time;
  clock.frame = frame;
}

// ---------------------------------------------------------------------------------------------
// Events

/** Newest completed event at or before `time` that passes `test`. */
export function lastEvent(events: readonly StreetEvent[], time: number, test: (e: StreetEvent) => boolean) {
  let best: StreetEvent | null = null;
  for (const e of events) if (e.time <= time + 1e-9 && test(e) && (!best || e.time >= best.time)) best = e;
  return best;
}
/** Completed handoffs per cup id. */
export function handoffCounts(events: readonly StreetEvent[]) {
  const counts = new Map<number, number>();
  for (const e of events) if (e.kind === "handoff") counts.set(e.cupId, (counts.get(e.cupId) ?? 0) + 1);
  return counts;
}

// ---------------------------------------------------------------------------------------------
// Cups

/**
 * Which layer draws a cup, so each cup is drawn exactly once: the street layer at the frame's x/z,
 * or the sweeper that holds it (in its hopper, or riding up from its brush while it is swept in).
 * With reduced motion a cup being swept in stays on the street until it is carried.
 */
export function drawnBy(cup: Cup, present: ReadonlySet<Name>, reducedMotion: boolean): Name | "street" {
  if (cup.by === null || !present.has(cup.by)) return "street";
  if (cup.mode === "carried") return cup.by;
  if (cup.mode === "street" && !reducedMotion) return cup.by;
  return "street";
}
/** True once a sweeper has taken the cup off the street: its litter can fade. */
export const collected = (cup: Cup, present: ReadonlySet<Name>) =>
  cup.by !== null && present.has(cup.by) && (cup.mode === "carried" || cup.mode === "street");

/**
 * Instances to allocate for `cups` on the street: never fewer than are there, with room for the litter of
 * cups that just left. Grows in doublings, so a busy day reallocates once or twice and never hides a cup.
 */
export const CUP_POOL = 64;
export function cupPool(cups: number, current = CUP_POOL) {
  let size = Math.max(CUP_POOL, current);
  while (size < cups + CUP_POOL / 4) size *= 2;
  return size;
}

// ---------------------------------------------------------------------------------------------
// Bins

export type Bin = { x: number; z: number; approach: Point; yaw: number };
/**
 * The two shared bins, (∓8.2, 3) with approaches at (∓7, 3), west then east. `yaw` turns a model built facing +z
 * so its mouth faces the approach.
 */
export const BINS: readonly Bin[] = (["Olive", "Basil"] as const).map((name) => {
  const body = BIN_BODY[name], approach = BIN_APPROACH[name];
  return { x: body.x, z: body.z, approach: { x: approach.x, z: approach.z }, yaw: Math.atan2(approach.x - body.x, approach.z - body.z) };
});
export function nearestBin(x: number, z: number) {
  let best = 0;
  BINS.forEach((b, i) => {
    if (Math.hypot(b.x - x, b.z - z) < Math.hypot(BINS[best].x - x, BINS[best].z - z)) best = i;
  });
  return best;
}

// ---------------------------------------------------------------------------------------------
// Sweeper rig (model frame: front +z, ground y = 0)

/**
 * About 1.36 wide across the brushes and 1.6 long. The simulation holds a cup under the brush
 * `BRUSH_REACH` (0.75) ahead of the sweeper's centre, so the bumper stops short of it and the side
 * brushes reach round it.
 */
export const RIG = {
  reach: BRUSH_REACH,
  wheelR: 0.19,
  wheelX: 0.53,
  axleZ: 0.3,
  bodyTop: 0.84,
  /** Front face of the bumper. */
  nose: 0.53,
  eye: { x: 0.19, y: 1.07, z: 0.478 },
  brush: { x: 0.44, z: 0.6, r: 0.24 },
  /**
   * The hopper rides on pistons over the rear deck. Carrying lifts it `carry`; tipping lifts it
   * `tipping`, clear of the cab roof, so it can swivel towards the bin and tilt about its lip.
   */
  hopper: { z: -0.41, w: 1.0, d: 0.5, h: 0.36, carry: 0.3, tipping: 0.5, floor: 0.046, tip: 1.05 },
} as const;

/** How fast the street brushes turn (rad/s of playback) for each action. */
export const BRUSH_SPIN: Record<Action, number> = { idle: 0, approach: 3.5, sweep: 12, push: 14, carry: 1.2, tip: 0 };

/** How a sweeper looks in a special state; null for ordinary work. Unknown states look like ordinary work. */
export type StatusLook = {
  /** Eye opening, 1 is wide. */
  eyes: number;
  beacon: "charge" | "fault" | "tow";
  /** Beacon flashes per second of playback, 0 steady. */
  flash: number;
  /** Forward droop of the roof ornament, radians. */
  droop: number;
  /** Nose-up pitch of the body, radians: a towed sweeper rides on its back wheels. */
  pitch: number;
};
const STATUS: Record<string, StatusLook> = {
  charging: { eyes: 0.5, beacon: "charge", flash: 0.5, droop: 0.08, pitch: 0 },
  stalled: { eyes: 0.22, beacon: "fault", flash: 1.2, droop: 0.5, pitch: 0 },
  towed: { eyes: 0.22, beacon: "tow", flash: 2, droop: 0.3, pitch: -0.1 },
};
export const statusLook = (status: string | undefined): StatusLook | null =>
  status !== undefined && Object.hasOwn(STATUS, status) ? STATUS[status] : null;

/** Position and scale of carried cup `index` of `count` in the hopper, hopper frame (floor at y 0). */
export function hopperSlot(index: number, count: number) {
  const yaw = 0.6 + index * 1.9;
  if (count <= 1) return { x: 0, y: 0, z: 0, scale: 0.75, yaw };
  if (count === 2) return { x: index === 0 ? -0.22 : 0.22, y: 0, z: 0, scale: 0.75, yaw };
  return { x: [-0.3, 0, 0.3][index % 3], y: Math.floor(index / 3) * 0.22, z: 0, scale: 0.58, yaw };
}

/**
 * How far a cup has gone between two points, 0 at `from` and 1 at `to`. The simulation moves a cup
 * in a straight line from the street to a sweeper's centre while the brush sweeps it in, and from
 * the bin approach to the bin while the hopper tips, so this is that motion's progress.
 */
export function progressBetween(cup: Point, from: Point, to: Point) {
  const dx = to.x - from.x, dz = to.z - from.z, len2 = dx * dx + dz * dz;
  return len2 > 1e-12 ? clamp01(((cup.x - from.x) * dx + (cup.z - from.z) * dz) / len2) : 1;
}

/**
 * Where a tipped cup leaves the hopper: the top of the hopper's dumping lip, in the sweeper's model
 * frame, for a lift height, a swivel `yaw` and a tilt (0–1). The hopper tilts about its lower lip.
 */
export function hopperLip(lift: number, yaw: number, tilt: number): Point3 {
  const h = RIG.hopper, a = tilt * h.tip;
  const lz = h.d / 2 + h.h * Math.sin(a);
  return {
    x: lz * Math.sin(yaw),
    y: RIG.bodyTop + lift + h.h * Math.cos(a),
    z: h.z + lz * Math.cos(yaw),
  };
}

/** Hopper lift height for what the sweeper is doing. */
export const hopperLift = (carrying: boolean, tipping: boolean) =>
  tipping ? RIG.hopper.tipping : carrying ? RIG.hopper.carry : 0;

/** Quadratic arc from `a` to `b`, its control point `rise` above the higher end. */
export function arcPoint(a: Point3, b: Point3, u: number, rise: number): Point3 {
  const t = clamp01(u), k = 1 - t, top = Math.max(a.y, b.y) + rise;
  return {
    x: k * k * a.x + 2 * k * t * (a.x + b.x) / 2 + t * t * b.x,
    y: k * k * a.y + 2 * k * t * top + t * t * b.y,
    z: k * k * a.z + 2 * k * t * (a.z + b.z) / 2 + t * t * b.z,
  };
}

// ---------------------------------------------------------------------------------------------
// Background life: walkers and a tram follow fixed timetables of playback time.

export type Stop = { x: number; pause: number; look?: number };
export type Route = { stops: readonly Stop[]; speed: number; offset: number; ease?: boolean };
export type PatrolPose = {
  x: number;
  heading: number;
  moving: boolean;
  /** Distance walked so far this cycle, for the stride. */
  stride: number;
  /** 0 standing, 1 full stride; eases near each stop. */
  gait: number;
  /** Direction of travel (+1 east, −1 west) of the current or last leg. */
  dir: number;
  /** Progress through the current stop's pause, or −1 while travelling. */
  pause: number;
  /** Direction of the next leg, which differs from `dir` at a terminus. */
  next: number;
};
const EAST = Math.PI / 2, WEST = -Math.PI / 2;
const facing = (dir: number) => (dir > 0 ? EAST : WEST);

/** Pause at stop 0, walk to stop 1, pause, …, then walk back to stop 0. */
export function patrol(route: Route, time: number): PatrolPose {
  const { stops, speed } = route, n = stops.length;
  const travel = stops.map((s, i) => (n > 1 ? Math.abs(stops[(i + 1) % n].x - s.x) / speed : 0));
  const period = stops.reduce((sum, s, i) => sum + s.pause + travel[i], 0);
  let u = period > 0 ? ((((time + route.offset) % period) + period) % period) : 0, walked = 0;
  for (let i = 0; i < n; i++) {
    const s = stops[i], next = stops[(i + 1) % n], prev = stops[(i - 1 + n) % n];
    const arrive = Math.sign(s.x - prev.x) || 1, leave = Math.sign(next.x - s.x) || arrive;
    if (u < s.pause || period <= 0) {
      const turn = 0.6;
      let heading: number;
      if (s.look !== undefined) {
        heading = u < s.pause / 2
          ? lerpAngle(facing(arrive), s.look, smooth(u / turn))
          : lerpAngle(s.look, facing(leave), smooth((u - (s.pause - turn)) / turn));
      } else {
        heading = lerpAngle(facing(arrive), facing(leave), smooth((u - s.pause / 2 + turn / 2) / turn));
      }
      if (n === 1) heading = s.look ?? facing(arrive);
      return { x: s.x, heading, moving: false, stride: walked, gait: 0, dir: arrive, pause: s.pause > 0 ? u / s.pause : 0, next: leave };
    }
    u -= s.pause;
    if (u < travel[i]) {
      const p = u / travel[i], q = route.ease ? smooth(p) : p, length = Math.abs(next.x - s.x);
      const done = length * q;
      return {
        x: s.x + (next.x - s.x) * q, heading: facing(leave), moving: true, stride: walked + done,
        gait: clamp01(Math.min(done, length - done) / 0.15), dir: leave, pause: -1, next: leave,
      };
    }
    u -= travel[i];
    walked += Math.abs(next.x - s.x);
  }
  const s = stops[0];
  return { x: s.x, heading: s.look ?? EAST, moving: false, stride: 0, gait: 0, dir: 1, pause: 0, next: 1 };
}

export type Walker = { z: number; route: Route; coat: string; skin: string; hair: string; legs: string };
const NORTH = Math.PI, SOUTH = 0;
/** The three sidewalk strips walkers keep to: x range and the strip's centre line. */
export const SIDEWALKS = [
  { z: -1.35, x0: -6, x1: -1 },
  { z: -1.35, x0: 1, x1: 6 },
  { z: -7.55, x0: 7, x1: 13 },
] as const;
const stand = (x: number, look: number): Route => ({ stops: [{ x, pause: 1, look }], speed: 1, offset: 0 });
/** Muted, low-contrast passers-by. Some stroll, some stop at a window, some stand and chat. */
export const WALKERS: readonly Walker[] = [
  // Café Row sidewalk
  { z: -1.45, route: { stops: [{ x: -5.6, pause: 4 }, { x: -1.5, pause: 3 }], speed: 0.38, offset: 0 },
    coat: "#8d9db0", skin: "#e5c2a6", hair: "#4d4039", legs: "#5d6168" },
  { z: -1.25, route: { stops: [{ x: -1.3, pause: 2 }, { x: -3.9, pause: 5, look: NORTH }, { x: -5.8, pause: 3 }, { x: -3.9, pause: 0.5 }], speed: 0.32, offset: 7 },
    coat: "#c49480", skin: "#c99c7b", hair: "#d8cfbf", legs: "#6a5f58" },
  { z: -1.4, route: stand(-2.6, SOUTH), coat: "#a8b49a", skin: "#8f6b52", hair: "#2f2b29", legs: "#5a5e57" },
  // Market Square sidewalk
  { z: -1.2, route: { stops: [{ x: 1.4, pause: 3 }, { x: 5.7, pause: 4, look: NORTH }], speed: 0.4, offset: 11 },
    coat: "#cdb684", skin: "#f0d3bd", hair: "#8b6d52", legs: "#615c66" },
  { z: -1.45, route: stand(3.3, EAST), coat: "#9f8c9a", skin: "#b48263", hair: "#3b302b", legs: "#5b5d63" },
  { z: -1.45, route: stand(3.72, WEST), coat: "#dcd0bb", skin: "#e8c7ad", hair: "#a88b62", legs: "#6d655c" },
  // Central Station sidewalk
  { z: -7.45, route: { stops: [{ x: 7.3, pause: 2 }, { x: 12.7, pause: 2.5 }], speed: 0.52, offset: 3 },
    coat: "#7f8b90", skin: "#d6ae8f", hair: "#2e2a28", legs: "#55595f" },
  { z: -7.67, route: { stops: [{ x: 12.6, pause: 5 }, { x: 7.4, pause: 3 }], speed: 0.47, offset: 14 },
    coat: "#c7a2a0", skin: "#9c7356", hair: "#4a3a30", legs: "#635a55" },
  { z: -7.6, route: stand(10.2, NORTH), coat: "#a5a483", skin: "#efcfb6", hair: "#cbb48a", legs: "#5f5f59" },
];

/** The tram shuttles along the z = −9 street, dwelling at each terminus. */
export const TRAM = {
  z: -9,
  route: { stops: [{ x: -11.5, pause: 9 }, { x: 11.5, pause: 9 }], speed: 0.85, offset: 0, ease: true } as Route,
};
/**
 * Raise (0 hooked down, 1 up on the wire) of the west- and east-pointing trolley poles. The pole
 * trailing the direction of travel is up; at a terminus the crew swaps them mid-dwell.
 */
export function tramPoles(pose: PatrolPose) {
  const westUp = (dir: number) => (dir > 0 ? 1 : 0);
  if (pose.pause < 0 || pose.dir === pose.next) return { west: westUp(pose.dir), east: 1 - westUp(pose.dir) };
  const k = smooth((pose.pause - 0.3) / 0.4);
  const west = lerp(westUp(pose.dir), westUp(pose.next), k);
  return { west, east: 1 - west };
}

/** Fountain jets: they leave the spout at (0, 1, 6) and fall into the pool at y 0.35, about 1 out. */
export const FOUNTAIN = { x: 0, y: 1, z: 6, poolY: 0.35, radius: 1, jets: 8, rise: 0.42 } as const;
export function fountainPoint(jet: number, u: number): Point3 {
  const f = FOUNTAIN, a = (jet / f.jets) * TAU + 0.2, fall = f.rise + (f.y - f.poolY);
  return {
    x: f.x + Math.cos(a) * f.radius * u,
    y: f.y + f.rise * u - fall * u * u,
    z: f.z + Math.sin(a) * f.radius * u,
  };
}
