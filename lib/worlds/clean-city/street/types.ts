/**
 * Public shapes of the M4A street test (docs/milestones/M4-STREET-PROTOTYPE.md). Unranked and unscored:
 * nothing here is filed, and nothing imports Depot or City v2 rules.
 */

/** A spot on the road surface (y = 0). The camera looks from +x and +z; upstage (north) is −z. */
export type Point = { x: number; z: number };

/** Olive sweeps the west ward (Café Row, x < 0); Basil the east ward (Market Square, x > 0). */
export type Name = "Olive" | "Basil";

/**
 * - `approach`: driving empty, to a cup (`target` set) or back clear of the crossing (`target` null).
 * - `sweep`: standing; the brush engages a cup before a push, or sweeps it into the hopper.
 * - `push`: shoving the cup ahead of the brush along the curb, then letting it skid to rest.
 * - `carry`: driving and turning with the cup in the hopper.
 * - `tip`: standing at the bin approach, facing the bin, tipping the hopper.
 */
export type Action = "idle" | "approach" | "sweep" | "push" | "carry" | "tip";

export type Bot = Point & {
  name: Name;
  /** Radians about y: 0 faces +z, π/2 faces +x. Always in (−π, π]. */
  heading: number;
  action: Action;
  /** The claimed cup, or null. */
  target: number | null;
  /** Remaining waypoints of the current errand: each corner, then where it ends. Empty when idle. */
  route: Point[];
};

/**
 * `street`: lying on the road, or being swept off it into a hopper (`by` set while the brush has it).
 * `pushed`: under the brush of `by`, ahead of the sweeper. `carried`: in the hopper of `by`.
 */
export type CupMode = "street" | "pushed" | "carried";
export type Cup = Point & { id: number; mode: CupMode; by: Name | null };

/** A completed errand. A handoff is placed where the cup came to rest; a bin drop at the bin approach. */
export type StreetEvent = Point & {
  time: number;
  name: Name;
  cupId: number;
  kind: "handoff" | "bin";
  credits: number;
};

export type StreetFrame = {
  time: number;
  /** Olive, then Basil. */
  robots: Bot[];
  /** Cups on the street or held, by id. Binned cups are gone. */
  cups: Cup[];
  /** Events completed at or before `time`, in time order. */
  events: StreetEvent[];
  handoffs: number;
  binned: number;
};

/** One sweeper's priced options for one cup: seconds from the decision until each errand would complete. */
export type Choice = { name: Name; cupId: number; pushSeconds: number; binSeconds: number; choice: "push" | "bin" };

/** Every choice a sweeper made, with when it made it and what the chosen errand pays. */
export type Decision = Choice & { time: number; credits: number };

/** Where a sweeper stands and which way it faces. */
export type Pose = Point & { heading: number };

/**
 * One piece of a sweeper's timeline. Positions and headings ease (smoothstep) from the start to the end values;
 * `h1` is unwrapped (`h0` plus the signed turn). A move keeps its heading; a turn or a hold keeps its place.
 */
export type BotSegment = {
  t0: number;
  t1: number;
  from: Point;
  to: Point;
  h0: number;
  h1: number;
  action: Action;
  target: number | null;
  /** Segments of one errand share a number; the route shown is that errand's remaining moves. */
  errand: number;
};

/**
 * One piece of a cup's timeline. `ride` follows the sweeper `by` at a fixed offset from its centre;
 * otherwise the cup eases from `from` to `to`.
 */
export type CupSegment = {
  t0: number;
  t1: number;
  mode: CupMode;
  by: Name | null;
  from: Point;
  to: Point;
  ride: Point | null;
};

export type CupTrack = { id: number; spawn: number; removed: number; segments: CupSegment[] };
export type BotTrack = { name: Name; start: Pose; segments: BotSegment[] };

/** Everything `sampleStreet` reads. Fixed when the run is created; sampling never changes it. */
export type StreetTimeline = {
  bots: BotTrack[];
  cups: CupTrack[];
  /** Every completed errand in time order, including any that finish after `duration`. */
  events: StreetEvent[];
  decisions: Decision[];
};

export type StreetRun = {
  /** Seconds of playback, from 0. */
  duration: number;
  /** Disposal bonus, whole notches 0…5. A bin drop pays 1 + bonus; a handoff pays 1. */
  bonus: number;
  /** Each sweeper's first choice of the morning, Olive then Basil. */
  opening: Choice[];
  timeline: StreetTimeline;
};
