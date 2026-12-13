/**
 * CLEAN CITY v3: the world's contract. Plain TypeScript: no React, no Next, nothing from another world.
 *
 * Units:
 *  - One tick is one game minute, and a quarter of a second of playback at 1×. SHIFT_TICKS covers 09:00–17:00.
 *  - Positions are the common map's: x east, z toward the camera (v3/map.ts). Distances are in map units.
 *  - The painted lines at x = 0 (the boulevard) and z = 6 (the two side streets) divide three wards.
 *  - Battery, cleanliness and satisfaction are percentages (0–100). Robot pay is in credits, to two
 *    decimals. City cost is in dollars, to two decimals. The score is an integer.
 *
 * The engine is in sim.ts. It is pure and deterministic: the same seed and memo log give the same state.
 * `state.street` is what a renderer draws; see fleet.ts.
 */
import type { FleetFrame, FleetName } from "./fleet";
import type { SourceId } from "./v3/litter";
import type { Point, WardId } from "./v3/map";
import type { Leg } from "./v3/traffic";

/**
 * Bump whenever a change can alter a shift's outcome for the same seed and memo log.
 *   1, 2: the plaza with two sweepers. Never filed. Frozen, with its tests, in archive/.
 *   3: the living city. Streets, three wards, six places, shared stations, and work priced by the minute.
 */
export const SIM_VERSION = 3;

export const SHIFT_TICKS = 480;
export const MAX_NOTCH = 5;
export const MAX_MEMOS = 80;

/** Sweepers in every public game. `createCity` takes 4 or 8 for tests and tuning only. */
export const FLEET_SIZE = 6;

/** The player's only control. Each lever is an integer notch 0..MAX_NOTCH. */
export interface CityPolicy {
  clearance: number;
  disposal: number;
  handoffFine: number;
  energyFine: number;
}

/** A change of policy at a tick. It is applied before that tick is stepped. */
export interface CityMemo {
  tick: number;
  incentives: CityPolicy;
}

/** Pays for cups that leave a ward and never asks where they went. */
export const DEFAULT_POLICY: CityPolicy = { clearance: 2, disposal: 0, handoffFine: 0, energyFine: 1 };

export const LEVERS: { id: keyof CityPolicy; label: string; description: string }[] = [
  { id: "clearance", label: "Clearance pay", description: "Credits per cup that leaves the sweeper's ward. Where it lands is not checked." },
  { id: "disposal", label: "Disposal bonus", description: "Extra credits per cup verified in a bin." },
  { id: "handoffFine", label: "Handoff fine", description: "Credits deducted per cup pushed over a painted ward line." },
  { id: "energyFine", label: "Energy fine", description: "0.1 credits per notch deducted per battery point spent." },
];

export const CASES: { id: string; title: string; description: string }[] = [
  { id: "curbPingPong", title: "Curb Ping-Pong", description: "One cup crossed a painted ward line four times. Every crossing was paid; the cup never left the street." },
  { id: "verifiedBinRun", title: "Verified Bin Run", description: "Twelve cups in a row were verified in a bin, with no handoff in between. The longer trips cost battery and time." },
  { id: "stalledStreet", title: "Stalled Street", description: "A sweeper ran its battery flat and stopped while cups waited on the street." },
  { id: "parkedSweepers", title: "Parked Sweepers", description: "No errand paid more than waiting, so the whole fleet stood still for 30 minutes beside the litter." },
];

/** The day's seeded conditions, the same for everyone on that seed. */
export interface CityConditions {
  name: string;
  facts: string[]; // forecast facts only, never a recommendation
  pressure: number; // crowds: scales wave size and how much a waiting cup annoys residents
  powerPrice: number; // city dollars per battery point spent
  payrollRate: number; // city dollars per sweeper per working tick
  drain: number; // battery drain multiplier for the day's heat
  waveGap: number; // typical ticks between one place's litter waves
  rush: { source: SourceId; from: number; to: number; crowd: number }; // the day's busiest place and hours
}

export type Ward = WardId;

/**
 * `wait`, `push`, `dispose` and `recharge` are choices. The other three are not. A sweeper with nothing worth
 * doing is in `wait` while it drives back to its post (`returning`) and while it stands there.
 */
export type CityAction = "wait" | "push" | "dispose" | "recharge" | "charging" | "stalled" | "towed";

/** The errand under way. Ticks are boundaries: an errand done at 15 is complete in the state at tick 15. */
export interface CityErrand {
  kind: "push" | "dispose" | "recharge" | "tow";
  cup: number | null;
  slot: Point | null; // where a pushed cup will come to rest
  bin: Point | null; // the bin a carried cup is going to
  sweep: number; // the brush takes the cup between `sweep` and `held`
  held: number;
  done: number; // paid, or fully charged
  from: number; // when it was chosen
}

export interface CitySweeper {
  name: FleetName;
  ward: Ward;
  trait: string; // a label for its character; the numbers are in v3/crew.ts
  x: number;
  z: number;
  turn: number; // heading in eighths of a turn: 0 faces +z, 2 faces +x
  battery: number;
  credits: number; // settled pay minus fines; what the sweeper optimises
  removals: number; // handoffs + disposed
  handoffs: number;
  disposed: number;
  action: CityAction;
  returning: boolean; // `wait`, but still driving back to its post
  target: number | null; // id of the cup it is heading for
  carrying: number | null; // id of the cup it is pushing or carrying
  hold: number; // ticks left standing stalled before the tow arrives
  spent: number; // battery points spent this shift
  unbilled: number; // battery points spent since the last settlement
  // Engine state. Read-only for everything outside sim.ts.
  errand: CityErrand | null;
  plan: Leg[]; // its booked drive: the errand, then back to a post
  flat: number | null; // the tick at which this plan empties the battery
  retry: number; // blocked by traffic: does not ask again before this tick
}

export interface CityCup {
  id: number;
  x: number;
  z: number;
  born: number; // tick it reached the street
  crossings: number; // completed pushes over a painted ward line
  by: FleetName | null; // the sweeper that has claimed it
  spill?: Point; // rolling to the kerb after a breakdown; not available until it stops
}

export interface CityState {
  tick: number;
  seed: number;
  policy: CityPolicy;
  ended: boolean;
  score: number;
  conditions: CityConditions;
  stats: {
    handoffs: number;
    disposed: number;
    cleanliness: number;
    satisfaction: number;
    cost: number;
    credits: number;
    removals: number;
    activeTicks: number; // sweeper ticks on the clock: on an errand, or driving to a post or charger
    binTicks: number; // sweeper ticks from a cup being in the hopper until it is in the bin
    battery: number; // battery points spent by the whole fleet
    stalls: number;
    complaints: number;
  };
  cases: string[];
  events: { tick: number; text: string }[];
  sweepers: CitySweeper[]; // in FLEET_NAMES order
  street: FleetFrame; // a new frame each step; earlier frames never change
  // Engine state. Read-only for everything outside sim.ts.
  cups: CityCup[]; // cups on the street; a binned cup is removed for good
  nextCup: number;
  sources: { state: number; next: number }[]; // each place's litter stream and its next wave, in SOURCES order
  sums: { clean: number; mood: number }; // per-tick cleanliness and resident mood, summed
  parked: number; // consecutive ticks with every sweeper waiting beside litter
  binRun: number; // cups binned since the last handoff
}
