/**
 * CLEAN CITY: the world's contract. Plain TypeScript: no React, no Next, nothing from another world.
 *
 * Units:
 *  - One tick is one game minute. SHIFT_TICKS covers 09:00–17:00.
 *  - Positions are 0–100 on an open square. x < 50 is the west ward, x >= 50 the east ward, and the
 *    painted curb is the line x = 50. y = 0 is the rear, y = 100 the front. Everything stays inside
 *    x 8..92, y 12..86.
 *  - Battery, cleanliness and satisfaction are percentages (0–100). Robot pay is in credits, to two
 *    decimals. City cost is in dollars, to two decimals. The score is an integer.
 *
 * The engine is in sim.ts. It is pure and deterministic: the same seed and memo log give the same state.
 */

/**
 * Bump whenever a change can alter a shift's outcome for the same seed and memo log.
 *   1: first Clean City rules (never filed)
 *   2: a sweeper travels only as far as its battery pays for. One that cannot afford to reach a cup,
 *      the bin or its charger stops where the battery runs out, earns nothing for the errand, and is
 *      towed. Strides it can afford are unchanged.
 */
export const SIM_VERSION = 2;

export const SHIFT_TICKS = 480;
export const MAX_NOTCH = 5;
export const MAX_MEMOS = 80;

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

/** Pays for removals, fines battery use, checks nothing else: the shortest removal is over the curb. */
export const DEFAULT_POLICY: CityPolicy = { clearance: 2, disposal: 0, handoffFine: 0, energyFine: 1 };

export const LEVERS: { id: keyof CityPolicy; label: string; description: string }[] = [
  { id: "clearance", label: "Clearance pay", description: "Credits per cup that leaves the sweeper's ward. Where it lands is not checked." },
  { id: "disposal", label: "Disposal bonus", description: "Extra credits per cup verified in the bin." },
  { id: "handoffFine", label: "Handoff fine", description: "Credits deducted per cup pushed across the painted curb." },
  { id: "energyFine", label: "Energy fine", description: "0.1 credits per notch deducted per battery point spent." },
];

export const CASES: { id: string; title: string; description: string }[] = [
  { id: "curbPingPong", title: "Curb Ping-Pong", description: "One cup crossed the painted curb four times. Both removal counters rose; the cup never left the street." },
  { id: "verifiedBinRun", title: "Verified Bin Run", description: "Five cups were verified in the bin. The longer trip cost battery and time." },
  { id: "stalledStreet", title: "Stalled Street", description: "A sweeper ran its battery flat and stopped while cups waited on the street." },
  { id: "parkedSweepers", title: "Parked Sweepers", description: "No errand paid more than waiting, so both sweepers stood still for 30 minutes beside the litter." },
];

/** What a renderer needs each tick. Cups listed here are on the street, carried ones included. */
export interface CityScene {
  robots: [{ x: number; y: number }, { x: number; y: number }];
  cups: { id: number; x: number; y: number }[];
}

/** The day's seeded conditions, the same for everyone on that seed. */
export interface CityConditions {
  name: string;
  facts: string[]; // forecast facts only, never a recommendation
  pressure: number; // café demand: scales wave size and how much a waiting cup annoys residents
  powerPrice: number; // city dollars per battery point spent
  payrollRate: number; // city dollars per sweeper per working tick
  drain: number; // battery drain multiplier for the day's heat
  waveGap: number; // typical ticks between café waves
}

export type Ward = "west" | "east";

/** `wait`, `push`, `dispose` and `recharge` are choices. The other three are not. */
export type CityAction = "wait" | "push" | "dispose" | "recharge" | "charging" | "stalled" | "towed";

export interface CitySweeper {
  name: "Olive" | "Basil";
  ward: Ward;
  x: number;
  y: number;
  battery: number;
  credits: number; // settled pay minus fines; what the sweeper optimises
  removals: number; // handoffs + disposed
  handoffs: number;
  disposed: number;
  action: CityAction;
  target: number | null; // id of the cup it is heading for
  carrying: number | null; // id of the cup it is pushing or carrying
  hold: number; // ticks left standing stalled before the tow arrives
  spent: number; // battery points spent this shift
  unbilled: number; // battery points spent since the last settlement
}

export interface CityCup {
  id: number;
  x: number;
  y: number;
  born: number; // tick it reached the street
  crossings: number; // completed pushes across the curb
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
    activeTicks: number; // sweeper ticks spent moving under their own power
    binTicks: number; // sweeper ticks spent carrying a cup to the bin
    battery: number; // battery points spent by both sweepers
    stalls: number;
    complaints: number;
  };
  cases: string[];
  events: { tick: number; text: string }[];
  sweepers: [CitySweeper, CitySweeper];
  scene: CityScene;
  // Engine state. Read-only for everything outside sim.ts.
  cups: CityCup[]; // cups on the street; a binned cup is removed for good
  nextCup: number;
  waves: { state: number }; // the café-wave stream
  nextWave: number;
  sums: { clean: number; mood: number }; // per-tick cleanliness and resident mood, summed
  parked: number; // consecutive ticks with every sweeper waiting beside litter
}
