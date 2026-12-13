/**
 * The shapes the City v3 engine hands to a renderer (docs/milestones/M4-LIVING-CITY.md). Types and names
 * only: no rules here. `FleetFrame` is Phase A's `StreetFrame` with the names widened to the whole fleet, so
 * anything that draws a `StreetFrame` can draw one of these.
 *
 * Reading a frame:
 *  - x east, z toward the camera, y = 0 road surface. `heading` is radians about y: 0 faces +z, π/2 faces +x.
 *  - `time` and event `time` are seconds of playback at 1×, where a second is four ticks (time = tick / 4).
 *  - A new frame is built for every tick and never changes afterwards. Interpolate between two frames, turning
 *    `heading` the short way round. Between consecutive frames nothing moves further than one tick of driving.
 *  - `pushed` cups are ahead of the brush of `by`; `carried` cups are at `by`, and move to the bin body while
 *    `by` is tipping; a `street` cup with `by` set is being swept into that sweeper's hopper. A binned cup is gone.
 */
import type { Action, CupMode, Point } from "./street/types";

/** Fleet order. A fleet of n is the first n names. */
export const FLEET_NAMES = ["Olive", "Basil", "Mint", "Sage", "Fennel", "Thyme", "Pepper", "Dill"] as const;
export type FleetName = (typeof FLEET_NAMES)[number];

export type FleetBot = Point & {
  name: FleetName;
  /** Radians about y, in (−π, π]. */
  heading: number;
  action: Action;
  /** The claimed cup, or null. */
  target: number | null;
  /** Remaining waypoints of the current errand: each corner, then where it ends. Empty when idle. */
  route: Point[];
  /** Set only in a special state: `charging`, `stalled` or `towed`. `action` is then `idle` or `approach`. */
  status?: string;
};

export type FleetCup = Point & { id: number; mode: CupMode; by: FleetName | null };

/** A completed errand. A handoff is placed where the cup came to rest; a bin drop at the bin approach. */
export type FleetEvent = Point & {
  time: number;
  name: FleetName;
  cupId: number;
  kind: "handoff" | "bin";
  credits: number;
};

export type FleetFrame = {
  time: number;
  /** The whole fleet, in `FLEET_NAMES` order. */
  robots: FleetBot[];
  /** Cups on the street or held, by id. Binned cups are gone. */
  cups: FleetCup[];
  /** Completed errands at or before `time`, oldest first. */
  events: FleetEvent[];
  handoffs: number;
  binned: number;
};
