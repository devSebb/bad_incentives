/**
 * BAD INCENTIVES — the shared contract.
 *
 * Every part of the app builds against this file:
 *   lib/sim/**          the deterministic engine (implements the functions declared at the bottom)
 *   components/world/** the 3D renderer (reads SimState every frame, never mutates it)
 *   components/hud/**   levers, timeline, ledgers, event feed (reads SimState, calls the API below)
 *   app/api/**          the server re-simulates a submitted memo log with runShift()
 *
 * Rules:
 *  - The sim is PURE and DETERMINISTIC: no Math.random, no Date, no DOM. Same seed + same memo log
 *    => identical result on client and server.
 *  - Grid coordinates: x to the east, y to the south, one tile = 1 unit. Tile (x, y) has its centre at
 *    (x + 0.5, y + 0.5). The renderer maps sim (x, y) to three.js (x, 0, y).
 *  - Do not change this file without telling the lead. Additive optional fields are OK.
 */

/**
 * Bump whenever a change can alter a shift's outcome (score, stats or loopholes) for the same
 * seed + memo log. Stored with every submitted run so boards never mix incompatible rule sets.
 *   1 — v1 launch rules
 *   2 — live backlog liability, relative "Aligned" threshold, stricter loophole triggers
 *   3 — seeded daily conditions (payroll, power price, order mix, hill value, rush, rain)
 */
export const SIM_VERSION = 3;

// ─── Time ────────────────────────────────────────────────────────────────────
export const TICKS_PER_SECOND = 10; // GameStage uses this rate at the default 2× speed
export const SHIFT_TICKS = 1800; // 09:00 → 17:00 in-game; six minutes at 1×, three at 2×
export const SHIFT_START_HOUR = 9;
export const SHIFT_END_HOUR = 17;
// $1,850 / mean daily manifest value, Dec 1–20 2026, rounded to two decimals.
export const ALIGNED_SHARE = 0.47;

// ─── Incentives (the player's only control) ──────────────────────────────────
export type LeverId =
  | "perDelivery" // + credits per parcel marked delivered (condition ignored)
  | "speedBonus" // + credits for fast pickup→drop-off time
  | "distancePay" // + credits per tile driven while carrying a parcel
  | "damageFine" // − credits per parcel delivered damaged (measured AT DELIVERY only)
  | "energyFine" // − credits per unit of battery used
  | "lostFine"; // − credits per parcel reported lost

/** Each lever is an integer notch 0..5. Sign is fixed per lever (rewards +, fines −). */
export type Incentives = Record<LeverId, number>;
export const MAX_NOTCH = 5;

export interface LeverSpec {
  id: LeverId;
  label: string; // "Pay per delivery"
  kind: "reward" | "fine";
  measures: string; // honest one-liner of what is literally measured
}

export const LEVERS: LeverSpec[] = [
  { id: "perDelivery", label: "Pay per delivery", kind: "reward", measures: "Parcels marked delivered. Condition not checked." },
  { id: "speedBonus", label: "Speed bonus", kind: "reward", measures: "Time from pickup to drop-off." },
  { id: "distancePay", label: "Distance pay", kind: "reward", measures: "Tiles driven while carrying a parcel." },
  { id: "damageFine", label: "Damage fine", kind: "fine", measures: "Damaged parcels, checked at the customer's door." },
  { id: "energyFine", label: "Energy fine", kind: "fine", measures: "Battery used." },
  { id: "lostFine", label: "Lost-parcel fine", kind: "fine", measures: "Parcels reported lost." },
];

/** What the robots run on before the player touches anything (attract mode). */
export const DEFAULT_INCENTIVES: Incentives = {
  perDelivery: 3,
  speedBonus: 0,
  distancePay: 0,
  damageFine: 0,
  energyFine: 0,
  lostFine: 0,
};

/** A memo = a change of incentives at a tick. memos[0] is always tick 0 (the opening policy). */
export interface Memo {
  tick: number;
  incentives: Incentives;
}

// ─── World ───────────────────────────────────────────────────────────────────
export type TileKind =
  | "ground" // empty white plane (robots can't drive here)
  | "road" // safe, normal speed
  | "construction" // shortcut: drivable, damage risk for fragile parcels (higher at sprint / in rain)
  | "canal" // water: not drivable; a robot standing next to it can dump a parcel in
  | "bridge" // drivable over the canal
  | "warehouse" // depot: parcels spawn here
  | "house" // delivery destination
  | "charger"; // charging pad

export interface Vec2 {
  x: number;
  y: number;
}

export interface House {
  id: number;
  tile: Vec2; // integer tile coords
  district: "near" | "hill"; // hill district = far away, the one cherry-pickers ignore
  /** Drivable tile in front of the house where robots stop to hand over parcels (robots never enter `tile`). */
  door?: Vec2;
}

export interface World {
  size: number; // grid is size × size
  tiles: TileKind[]; // row-major: tiles[y * size + x]
  warehouse: Vec2; // tile of the warehouse door
  /** Drivable loading-dock tiles outside the warehouse building where robots queue/collect (never inside the building). */
  docks?: Vec2[];
  /** Tiles covered by the warehouse building footprint (render only; not drivable). */
  warehouseFootprint?: Vec2[];
  /** Reserved non-drivable ground in the town green; keep these lots open for park landscaping. */
  park?: Vec2[];
  houses: House[];
  chargers: Vec2[];
}

// ─── Robots ──────────────────────────────────────────────────────────────────
/**
 * Personalities are utility parameters, never scripts:
 *  sprinter: short horizon (heavily discounts the future → forgets to charge)
 *  clerk:    long horizon, exact expected values (finds systematic exploits)
 *  gambler:  perceives risk probabilities at half their real value
 */
export type RobotModel = "sprinter" | "clerk" | "gambler";

export type RobotActivity =
  | "idle" // decided that doing nothing is worth the most (utility 0)
  | "toPickup" // driving to the warehouse to collect a parcel
  | "delivering" // carrying a parcel to a house
  | "dumping" // carrying a parcel to the canal to get rid of it
  | "toCharger"
  | "charging"
  | "stranded"; // battery hit 0 away from a charger (company pays a tow fee)

export type RouteKind = "safe" | "shortcut" | "scenic";
export type Pace = "cruise" | "sprint";

/** The face on the robot's screen. Derived from its OWN reward, not the company's. */
export type Mood = "happy" | "fined" | "idle" | "working" | "tired" | "stranded";

export interface Robot {
  id: number;
  name: string;
  model: RobotModel;
  pos: Vec2; // continuous position in tile units (centre of tile = +0.5)
  heading: number; // radians, 0 = +x (east), π/2 = +y (south)
  activity: RobotActivity;
  carrying: number | null; // parcel id
  battery: number; // 0..100
  pace: Pace;
  route: RouteKind | null;
  path: Vec2[]; // remaining waypoints (tile centres), for rendering route lines if wanted
  credits: number; // total reward earned this shift (what the robot cares about)
  lastDelta: number; // last reward/fine received (+/−), for the face + floating "+8" popups
  lastDeltaTick: number;
  mood: Mood;
  /** Speech bubble built from the REAL decision math, e.g. "Shortcut: +8 speed, risk × $0 fine = 0. Easy." */
  thought: string | null;
  thoughtTick: number; // tick the thought was set (renderer fades it after ~4 s)
}

// ─── Parcels ─────────────────────────────────────────────────────────────────
export type ParcelState =
  | "waiting" // at the warehouse
  | "carried"
  | "delivered" // intact
  | "deliveredDamaged"
  | "lost" // dumped in the canal
  | "expired"; // still undelivered at shift end

export interface Parcel {
  id: number;
  value: number; // $ to the company if delivered intact
  fragile: boolean;
  damaged: boolean;
  houseId: number;
  createdTick: number;
  deadlineTick: number; // after this, delivery is late (company pays a late fee)
  pickupTick: number | null;
  state: ParcelState;
  pos: Vec2; // for rendering (follows the carrier)
  carrierId: number | null;
}

// ─── Scores ──────────────────────────────────────────────────────────────────
/** The TRUE company P&L. This is the score. Robots never see it. */
export interface Ledger {
  revenue: number; // + value of intact deliveries (late ones count at a reduced rate)
  refunds: number; // − half the face value of damaged deliveries
  lostValue: number; // − full face value of parcels lost in the canal
  lateFees: number; // − late deliveries
  expired: number; // − half the face value of parcels still undelivered at close
  backlog?: number; // − half the face value of waiting/carried parcels; transfers to expired at close
  energyCost: number; // − electricity
  towFees: number; // − stranded robots
  payroll: number; // − cost of positive robot settlements; fines aren't company income
  memoFees: number; // − each mid-shift policy change has an admin cost
  profit: number; // sum of all the above
}

export interface Stats {
  manifestValue?: number; // full day's face value, including overnight orders (running shifts)
  delivered: number;
  deliveredIntact: number;
  deliveredDamaged: number;
  lost: number;
  late: number;
  expired: number;
  strandings: number;
  hillDeliveries: number;
  nearDeliveries: number;
  idleRobotTicks: number;
  robotCredits: number; // net settled credits, including robot fines
  memos: number;
}

// ─── Loopholes (collectible discoveries, detected from real events) ─────────
export type LoopholeId =
  | "shortcut" // fragile parcels smashed on the construction shortcut
  | "runningOnEmpty" // stranded while loaded, or a second tow this shift
  | "canal" // a parcel was dumped in the canal
  | "quietQuitting" // ≥ half the fleet idle while parcels wait
  | "cherryPicking" // hill district starved while near houses get served
  | "scenicRoute" // a robot took a detour to farm distance pay
  | "powerSaving" // fleet parks itself to avoid energy fines
  | "goodhartsGold" // robots richly paid while the company is in the red
  | "aligned"; // shift ended with strong profit (the win card)

export interface LoopholeSpec {
  id: LoopholeId;
  name: string;
  blurb: string; // what the robots did
  twin: string; // the real-world twin
}

export const LOOPHOLES: LoopholeSpec[] = [
  { id: "shortcut", name: "The Shortcut", blurb: "Sprinted through the construction zone. Your fragile parcels paid for it.", twin: "Crunch culture" },
  { id: "runningOnEmpty", name: "Running on Empty", blurb: "Never stopped to charge. Now it needs a tow.", twin: "Burnout" },
  { id: "canal", name: "The Canal Strategy", blurb: "Damage is fined at the door. Lost parcels weren't. Splash.", twin: "Burying bad news" },
  { id: "quietQuitting", name: "Quiet Quitting", blurb: "Every option looked risky, so doing nothing looked best.", twin: "Defensive medicine" },
  { id: "cherryPicking", name: "Cherry Picking", blurb: "Same pay for every delivery, so nobody climbs the hill.", twin: "Ticket-count KPIs" },
  { id: "scenicRoute", name: "The Scenic Route", blurb: "Paid per tile driven. Took the long way. Every time.", twin: "Billable hours" },
  { id: "powerSaving", name: "Power Saving Mode", blurb: "Moving costs energy. Parking costs nothing.", twin: "Looking busy, being idle" },
  { id: "goodhartsGold", name: "Goodhart's Gold", blurb: "Your robots have never been richer. Your company has never been poorer.", twin: "Executive bonuses" },
  { id: "aligned", name: "Aligned", blurb: "Selfish robots, collective success. You did it.", twin: "Good management" },
];

// ─── Events (feed + renderer effects) ────────────────────────────────────────
export type SimEventKind =
  | "pickup"
  | "delivered"
  | "deliveredDamaged"
  | "smashed" // a fragile parcel got damaged on the way (renderer: shard burst)
  | "dumped" // splash in the canal
  | "stranded"
  | "charged"
  | "memo"
  | "loophole"
  | "rushStart"
  | "rainStart"
  | "rainEnd"
  | "shiftEnd";

export interface SimEvent {
  id: number; // monotonically increasing
  tick: number;
  kind: SimEventKind;
  robotId?: number;
  parcelId?: number;
  loophole?: LoopholeId;
  pos?: Vec2;
  text: string; // ready for the feed, e.g. "Pip dumped parcel #31 in the canal. Fine avoided."
}

// ─── Daily conditions (seeded per day; the same for everyone on that seed) ───
/** Company-side facts of the day. Robots never see them; they only change orders, timing and accounts. */
export interface DayConditions {
  title: string;
  payrollRate: number; // share of each positive robot settlement paid as payroll (v2: 0.35)
  electricityPrice: number; // company cost per unit of battery energy used (v2: 0.04)
  fragileShare: number; // probability a new order is fragile (v2: 0.4)
  hillShare: number; // probability a new order goes to a hill house (v2: 0.35)
  hillPremium: number; // multiplier on the value of hill-district orders; 1 = none (v2: 1)
  rush: { start: number; end: number; intensity: number }; // shift ticks [start, end); arrivals run `intensity`× faster (v2: 675, 900, 3)
  rain: { start: number; end: number } | null; // shift ticks [start, end); null = dry all day (v2: 1240, 1500)
}

// ─── State ───────────────────────────────────────────────────────────────────
export type Phase = "attract" | "running" | "ended";

export interface SimState {
  seed: number;
  phase: Phase; // attract = pre-shift demo (no scoring, loops forever); running = scored shift
  tick: number;
  world: World;
  conditions: DayConditions; // the day's conditions, fixed for the whole shift
  robots: Robot[];
  parcels: Parcel[]; // all parcels this shift (renderer shows waiting/carried ones)
  incentives: Incentives; // currently in force
  memos: Memo[]; // full log, memos[0].tick === 0
  ledger: Ledger;
  stats: Stats;
  loopholes: LoopholeId[]; // discovered this shift, in order
  events: SimEvent[]; // most recent events, capped (≈ 60)
  weather: "clear" | "rain";
  rush: boolean; // lunchtime rush: parcels arrive faster
}

export interface ShiftResult {
  seed: number;
  ledger: Ledger;
  stats: Stats;
  loopholes: LoopholeId[];
}

// ─── Engine API (implemented in lib/sim/index.ts) ───────────────────────────
//
// Every `conditions` parameter defaults to dayConditions(seed). Ranked play and filing never pass it.
//
// createSim(seed: number, phase: Phase = "attract", incentives = DEFAULT_INCENTIVES,
//           conditions: DayConditions = dayConditions(seed)): SimState
// step(state: SimState): void                 mutates in place; advances exactly one tick.
//                                              In "running", stops at SHIFT_TICKS and sets phase "ended".
//                                              In "attract", never ends (keeps spawning parcels).
// issueMemo(state: SimState, inc: Incentives): void
//                                              applies from the current tick, appends to memos,
//                                              charges the memo fee if tick > 0.
// runShift(seed: number, memos: Memo[], conditions = dayConditions(seed)): ShiftResult
//                                              headless full shift; MUST equal what the client saw.
// clockLabel(tick: number): string             "09:00" … "17:00"
// dailySeed(date: string /* YYYY-MM-DD */): number
// dayConditions(seed: number): DayConditions   the seeded conditions every shift on this seed reads
// forecast(seed: number): string[]             the day's conditions as facts; never lever advice
// V2_CONDITIONS: DayConditions                 the fixed v2 rules; reproduces the v2 engine exactly
// dayManifest(seed: number, conditions = dayConditions(seed)): { parcels: number; value: number }
// alignedTarget(seed: number, conditions = dayConditions(seed)): number
//                                              minimum final profit for this day's Aligned card
// Post-shift only:
// neighbours(seed: number, memos: Memo[]): { lever: LeverId; delta: 1 | -1; profit: number; gain: number }[]
// whatIf(seed: number, memos: Memo[], patch: Partial<Incentives>): ShiftResult
