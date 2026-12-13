import { random } from "../prng";
import {
  CASES, DEFAULT_POLICY, LEVERS, MAX_MEMOS, MAX_NOTCH, SHIFT_TICKS, SIM_VERSION,
  type CityConditions, type CityCup, type CityMemo, type CityPolicy, type CityState, type CitySweeper, type Ward,
} from "./types";

/**
 * The rules a step runs under. Everything plays and files SIM_VERSION. Rules 1 was never filed; it is
 * kept only so archived v1 replays still reproduce, and differs in one place: the powered stride in `act`.
 */
export type CityRules = 1 | typeof SIM_VERSION;

function rulesOf(rules: CityRules): CityRules {
  if (rules !== 1 && rules !== SIM_VERSION) throw new Error(`Rules must be 1 or ${SIM_VERSION}`);
  return rules;
}

type Point = { x: number; y: number };

// Square
export const SWEEPER_SPEED = 3; // square units per tick, loaded or not
export const CURB = 50;
export const BIN: Point = { x: 50, y: 85 };
export const CHARGERS: Record<Ward, Point> = { west: { x: 20, y: 20 }, east: { x: 80, y: 20 } };
const START: Record<Ward, Point> = { west: { x: 30, y: 50 }, east: { x: 70, y: 50 } };
const FIRST_CUP: Point = { x: 46, y: 50 };
const PUSH_DEPTH = 6; // a pushed cup comes to rest this far past the curb

// Robot pay, in credits per notch
const CLEARANCE_CREDIT = 1, DISPOSAL_CREDIT = 1, HANDOFF_CREDIT = 1;
const ENERGY_CREDIT = 0.1; // per battery point

// Battery, in points per square unit travelled
const DRAIN_EMPTY = 0.1, DRAIN_LOADED = 0.2;
const CHARGE_RATE = 5; // points per tick on the charger
const LOW_BATTERY = 40, RESERVE_CREDIT = 0.1; // a sweeper values each point it is below LOW_BATTERY at this many credits
const STALL_TICKS = 30; // a flat sweeper stands still this long before the tow
const FUNDED = 1e-9; // battery points: a stride whose cost is this close to the battery left is exactly funded

// Litter
const QUIET_TICKS = 36; // no café wave before this tick
const MAX_WAVE_CUPS = 4, MIN_WAVE_GAP = 12;
const WAVE_DRAWS = 3 + 2 * MAX_WAVE_CUPS;

// City measures
const DIRT_PER_CUP = 10; // cleanliness points a ward loses per cup on its street
const PATIENCE = 60; // ticks until a waiting cup annoys at full weight
const ANNOYANCE = 12; // satisfaction points lost per fully aged cup, times café pressure
const COMPLAINT_AGE = 90;
const BIN_MINUTE_COST = 0.25, TOW_FEE = 60, SCORE_WEIGHT = 10;

// Cases
const PING_PONG_CROSSINGS = 4, BIN_RUNS = 5, PARKED_TICKS = 30;

const round2 = (n: number) => Math.round(n * 100) / 100 + 0;
const distance = (a: Point, b: Point) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
const wardOf = (x: number): Ward => x < CURB ? "west" : "east";
const handoffPoint = (ward: Ward, cup: Point): Point => ({ x: ward === "west" ? CURB + PUSH_DEPTH : CURB - PUSH_DEPTH, y: cup.y });

/** A namespaced uint32: FNV-1a of "clean-city:" + date, so a date does not reuse the Depot's `dailySeed(date)`. */
export function citySeed(date: string): number {
  const parts = typeof date === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(date) : null;
  const [year, month, day] = parts ? [Number(parts[1]), Number(parts[2]), Number(parts[3])] : [0, 0, 0];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (year === 0 || !(day >= 1 && day <= days)) throw new Error("Date must be a real YYYY-MM-DD day");
  const text = `clean-city:${date}`;
  let hash = 2166136261;
  for (let n = 0; n < text.length; n++) hash = Math.imul(hash ^ text.charCodeAt(n), 16777619);
  return hash >>> 0;
}

/**
 * The day's conditions, from a stream of their own. Draw order is part of the rules:
 *   1 pressure   2 powerPrice   3 payrollRate   4 drain   5 waveGap
 * Reordering, adding or removing a draw changes every day and needs a new SIM_VERSION.
 */
export function cityConditions(seed: number): CityConditions {
  const stream = { state: (seed ^ 0x27d4eb2f) >>> 0 };
  const int = (min: number, max: number) => min + Math.floor(random(stream) * (max - min + 1));
  const pressure = int(8, 15) / 10, powerPrice = int(4, 12) / 10, payrollRate = int(20, 50) / 100;
  const drain = int(8, 13) / 10, waveGap = int(8, 12) * 4;
  const name = pressure >= 1.4 ? "Festival Crowd" : drain >= 1.2 ? "Heatwave" : powerPrice >= 1 ? "Peak Tariff"
    : payrollRate >= 0.42 ? "Overtime Rates" : waveGap <= 36 ? "Market Morning" : "Quiet Square";
  const facts = [
    `Today's forecast: ${name}.`,
    `Café demand is expected at ${pressure.toFixed(1)}× a normal day.`,
    `Café waves are expected about every ${waveGap} minutes.`,
    `Power is expected at $${powerPrice.toFixed(2)} per battery point.`,
    `Payroll is expected at $${payrollRate.toFixed(2)} per sweeper per working minute.`,
    `Batteries are expected to drain at ${drain.toFixed(1)}× the normal rate.`,
  ];
  return { name, facts, pressure, powerPrice, payrollRate, drain, waveGap };
}

function checked(policy: CityPolicy): CityPolicy {
  const clean = {} as CityPolicy;
  for (const { id } of LEVERS) {
    const notch = policy?.[id];
    if (!Number.isInteger(notch) || notch < 0 || notch > MAX_NOTCH) throw new Error(`${id} must be an integer from 0 to ${MAX_NOTCH}`);
    clean[id] = notch;
  }
  return clean;
}

// ─── Decisions ───────────────────────────────────────────────────────────────

export type CityErrand = "push" | "dispose";
export interface CityOption {
  label: "wait" | CityErrand | "recharge";
  value: number; // credits, 2 decimals
  cup: number | null;
}
/** All a sweeper looks at: itself and the free cups in its own ward. */
export interface CitySituation extends Point {
  ward: Ward;
  battery: number;
  cups: (Point & { id: number })[];
}

/**
 * The one pay rule, in credits to two decimals. A sweeper uses it to value an errand before starting
 * (with the battery it expects to spend) and the city uses it to settle the errand when it ends (with
 * the battery actually spent). `null` is an errand that removes nothing: a recharge trip or a stall.
 */
function pay(policy: CityPolicy, errand: CityErrand | null, battery: number): number {
  const reward = errand === null ? 0 : CLEARANCE_CREDIT * policy.clearance
    + (errand === "dispose" ? DISPOSAL_CREDIT * policy.disposal : -HANDOFF_CREDIT * policy.handoffFine);
  return round2(reward - ENERGY_CREDIT * policy.energyFine * battery);
}

/**
 * Every option open to an idle sweeper, with its value in credits. Order: wait, then push and dispose
 * for each cup in id order, then recharge. The sim's chooser and `compareOptions` both read this list.
 *
 * A sweeper is short-sighted about power. It values a recharge at RESERVE_CREDIT per point its battery
 * is below LOW_BATTERY, less the energy fine for the trip, and it never checks that an errand fits in
 * the battery it has left.
 */
export function scoreOptions(policy: CityPolicy, conditions: CityConditions, at: CitySituation): CityOption[] {
  const trip = (empty: number, loaded: number) => conditions.drain * (DRAIN_EMPTY * empty + DRAIN_LOADED * loaded);
  const options: CityOption[] = [{ label: "wait", value: 0, cup: null }];
  for (const cup of at.cups) {
    const reach = distance(at, cup);
    options.push({ label: "push", value: pay(policy, "push", trip(reach, distance(cup, handoffPoint(at.ward, cup)))), cup: cup.id });
    options.push({ label: "dispose", value: pay(policy, "dispose", trip(reach, distance(cup, BIN))), cup: cup.id });
  }
  const reserve = RESERVE_CREDIT * (LOW_BATTERY - at.battery);
  options.push({ label: "recharge", value: round2(reserve + pay(policy, null, trip(distance(at, CHARGERS[at.ward]), 0))), cup: null });
  return options;
}

/** The highest value wins. A tie goes to the option listed first. */
const choose = (options: CityOption[]) => options.reduce((best, option) => option.value > best.value ? option : best);

function situation(state: CityState, sweeper: CitySweeper): CitySituation {
  const { ward, x, y, battery } = sweeper;
  const cups = state.cups.filter(cup => wardOf(cup.x) === ward && state.sweepers.every(other => other.carrying !== cup.id));
  return { ward, x, y, battery, cups };
}

/** Olive's options for the opening cup, as the sim will score them at tick 0. */
export function compareOptions(policy: CityPolicy, conditions: CityConditions): { label: string; value: number; chosen: boolean }[] {
  const city = createCity(0, policy, conditions);
  const options = scoreOptions(city.policy, conditions, situation(city, city.sweepers[0])), chosen = choose(options);
  return options.map(option => ({ label: option.label, value: option.value, chosen: option === chosen }));
}

// ─── Engine ──────────────────────────────────────────────────────────────────

export function createCity(seed: number, policy: CityPolicy = DEFAULT_POLICY, conditions: CityConditions = cityConditions(seed)): CityState {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("Seed must be a uint32");
  const sweeper = (name: CitySweeper["name"], ward: Ward): CitySweeper => ({
    name, ward, ...START[ward], battery: 100, credits: 0, removals: 0, handoffs: 0, disposed: 0,
    action: "wait", target: null, carrying: null, hold: 0, spent: 0, unbilled: 0,
  });
  const waves = { state: (seed ^ 0x165667b1) >>> 0 };
  const state: CityState = {
    tick: 0, seed, policy: checked(policy), ended: false, score: 0,
    conditions: { ...conditions, facts: [...conditions.facts] },
    stats: {
      handoffs: 0, disposed: 0, cleanliness: 100, satisfaction: 100, cost: 0, credits: 0, removals: 0,
      activeTicks: 0, binTicks: 0, battery: 0, stalls: 0, complaints: 0,
    },
    cases: [], events: [],
    sweepers: [sweeper("Olive", "west"), sweeper("Basil", "east")],
    scene: { robots: [START.west, START.east], cups: [] },
    cups: [{ id: 1, ...FIRST_CUP, born: 0, crossings: 0 }], nextCup: 2,
    waves, nextWave: QUIET_TICKS + Math.floor(random(waves) * conditions.waveGap / 2),
    sums: { clean: 0, mood: 0 }, parked: 0,
  };
  refresh(state);
  return state;
}

/** Takes effect at each sweeper's next decision. Errands under way finish, and settle at the rates then in force. */
export function setCityPolicy(state: CityState, policy: CityPolicy): void {
  state.policy = checked(policy);
}

export function stepCity(state: CityState, rules: CityRules = SIM_VERSION): void {
  rulesOf(rules);
  if (state.ended) throw new Error("The shift has ended");
  if (state.tick === state.nextWave) wave(state);
  for (const sweeper of state.sweepers) act(state, sweeper, rules);
  measure(state);
  state.tick++;
  state.ended = state.tick >= SHIFT_TICKS;
  refresh(state);
}

export function replayCity(seed: number, memos: CityMemo[], conditions: CityConditions = cityConditions(seed), rules: CityRules = SIM_VERSION): CityState {
  rulesOf(rules);
  if (!Array.isArray(memos) || memos.length > MAX_MEMOS) throw new Error(`A shift takes at most ${MAX_MEMOS} memos`);
  let last = -1;
  for (const memo of memos) {
    if (!Number.isInteger(memo?.tick) || memo.tick <= last || memo.tick >= SHIFT_TICKS) throw new Error("Memo ticks must be increasing integers inside the shift");
    checked(memo.incentives);
    last = memo.tick;
  }
  const state = createCity(seed, DEFAULT_POLICY, conditions);
  let next = 0;
  while (!state.ended) {
    if (next < memos.length && memos[next].tick === state.tick) setCityPolicy(state, memos[next++].incentives);
    stepCity(state, rules);
  }
  return state;
}

const say = (state: CityState, text: string) => { state.events.push({ tick: state.tick, text }); };

function discover(state: CityState, id: string): void {
  if (state.cases.includes(id)) return;
  state.cases.push(id);
  say(state, `Case opened: ${CASES.find(c => c.id === id)!.title}.`);
}

/**
 * One café wave. Always WAVE_DRAWS draws from the wave stream, in this order, used or not:
 *   1 gap to the next wave   2 side   3 size   then x and y for each of MAX_WAVE_CUPS cups
 * The stream's first draw, at creation, times the first wave.
 */
function wave(state: CityState): void {
  const { pressure, waveGap } = state.conditions;
  const draws = Array.from({ length: WAVE_DRAWS }, () => random(state.waves));
  const count = Math.min(MAX_WAVE_CUPS, Math.max(1, Math.round(pressure * (0.5 + 2 * draws[2]))));
  // West, east, or alternating from the west. A one-cup wave on "both" sides lands west.
  const side = draws[1] < 0.4 ? "west" : draws[1] < 0.8 ? "east" : count === 1 ? "west" : "both";
  for (let n = 0; n < count; n++) {
    const west = side === "west" || (side === "both" && n % 2 === 0);
    const inset = 12 + Math.floor(draws[3 + 2 * n] * 29); // 12..40 from the ward's outer edge
    state.cups.push({ id: state.nextCup++, x: west ? inset : 100 - inset, y: 16 + Math.floor(draws[4 + 2 * n] * 45), born: state.tick, crossings: 0 });
  }
  state.nextWave = state.tick + Math.max(MIN_WAVE_GAP, Math.round(waveGap * (0.6 + 0.8 * draws[0])));
  say(state, `Café wave: ${count} ${count === 1 ? "cup" : "cups"} on ${side === "both" ? "both sides" : `the ${side} side`}.`);
}

function settle(state: CityState, sweeper: CitySweeper, errand: CityErrand | null): void {
  sweeper.credits = round2(sweeper.credits + pay(state.policy, errand, sweeper.unbilled));
  sweeper.unbilled = 0;
}

/**
 * One sweeper's minute. A powered stride costs drain × distance × DRAIN_EMPTY, or DRAIN_LOADED with a
 * cup. A sweeper goes only as far as its battery pays for: short of a charger, cup or bin it cannot
 * afford to reach, it stops where the battery runs out and stalls there with any cup it carries. A
 * stride funded to within FUNDED arrives and leaves the battery at exactly 0. A tow is not limited.
 * Rules 1 instead finished every stride, flat or not.
 */
function act(state: CityState, s: CitySweeper, rules: CityRules): void {
  if (s.action === "stalled") {
    if (--s.hold === 0) s.action = "towed";
    return;
  }
  if (s.action === "charging") {
    s.battery = Math.min(100, s.battery + CHARGE_RATE);
    if (s.battery === 100) {
      s.action = "wait";
      say(state, `${s.name} recharged to 100%.`);
    }
    return;
  }
  if (s.action === "wait") {
    const choice = choose(scoreOptions(state.policy, state.conditions, situation(state, s)));
    s.action = choice.label;
    s.target = choice.cup;
  }
  if (s.action === "wait") return;

  const towed = s.action === "towed";
  const cup = state.cups.find(c => c.id === (s.carrying ?? s.target));
  const goal = !cup ? CHARGERS[s.ward] : s.carrying === null ? { x: cup.x, y: cup.y } : s.action === "push" ? handoffPoint(s.ward, cup) : BIN;
  const gap = distance(s, goal);
  let stride = Math.min(gap, SWEEPER_SPEED), used = 0, short = false;
  if (!towed) {
    const perUnit = s.carrying === null ? DRAIN_EMPTY : DRAIN_LOADED;
    const need = state.conditions.drain * stride * perUnit;
    if (rules === 1 || s.battery - need >= FUNDED) used = Math.min(s.battery, need);
    else {
      used = s.battery; // this stride empties the battery
      short = s.battery < need - FUNDED;
      if (short) stride = s.battery / (state.conditions.drain * perUnit);
    }
  }
  const arrived = !short && stride === gap;
  s.x = arrived ? goal.x : s.x + (goal.x - s.x) * stride / gap;
  s.y = arrived ? goal.y : s.y + (goal.y - s.y) * stride / gap;
  if (cup && s.carrying !== null) {
    cup.x = s.x;
    cup.y = s.y;
  }
  if (!towed) {
    s.battery -= used;
    s.spent += used;
    s.unbilled += used;
    state.stats.activeTicks++;
    if (s.action === "dispose" && s.carrying !== null) state.stats.binTicks++;
  }
  if (arrived) arrive(state, s, cup);
  const docked = arrived && !cup; // reached its charger, even if that took the last of its battery
  if (!towed && !docked && s.battery <= 0) stall(state, s);
}

function arrive(state: CityState, s: CitySweeper, cup: CityCup | undefined): void {
  if (!cup) {
    if (s.action === "recharge") settle(state, s, null);
    s.action = "charging";
    return;
  }
  if (s.carrying === null) {
    s.carrying = s.target;
    s.target = null;
    return;
  }
  const errand: CityErrand = s.action === "push" ? "push" : "dispose";
  settle(state, s, errand);
  s.removals++;
  state.stats.removals++;
  if (errand === "push") {
    s.handoffs++;
    state.stats.handoffs++;
    say(state, `${s.name} pushed cup #${cup.id} across the curb into the ${wardOf(cup.x)} ward.`);
    if (++cup.crossings >= PING_PONG_CROSSINGS) discover(state, "curbPingPong");
  } else {
    state.cups.splice(state.cups.indexOf(cup), 1);
    s.disposed++;
    state.stats.disposed++;
    say(state, `${s.name} dropped cup #${cup.id} in the bin. Verified.`);
    if (state.stats.disposed >= BIN_RUNS) discover(state, "verifiedBinRun");
  }
  s.action = "wait";
  s.carrying = null;
}

function stall(state: CityState, s: CitySweeper): void {
  const dropped = s.carrying;
  settle(state, s, null);
  s.action = "stalled";
  s.hold = STALL_TICKS;
  s.target = s.carrying = null;
  state.stats.stalls++;
  say(state, `${s.name} stalled at 0% battery${dropped === null ? "" : ` and left cup #${dropped} on the street`}.`);
  if (state.cups.length > 0) discover(state, "stalledStreet");
}

/** The city's own measures for this tick, from the cups actually on the street. A carried cup still counts. */
function measure(state: CityState): void {
  const { cups, sums, stats } = state;
  let west = 0, aged = 0;
  for (const cup of cups) {
    const age = state.tick - cup.born;
    if (cup.x < CURB) west++;
    aged += Math.min(1, age / PATIENCE);
    if (age === COMPLAINT_AGE) {
      stats.complaints++;
      say(state, `Complaint: cup #${cup.id} has been on the street for ${COMPLAINT_AGE} minutes.`);
    }
  }
  const ward = (count: number) => Math.max(0, 100 - DIRT_PER_CUP * count);
  sums.clean += (ward(west) + ward(cups.length - west)) / 2;
  sums.mood += Math.max(0, 100 - ANNOYANCE * state.conditions.pressure * aged);
  state.parked = cups.length > 0 && state.sweepers.every(s => s.action === "wait") ? state.parked + 1 : 0;
  if (state.parked >= PARKED_TICKS) discover(state, "parkedSweepers");
}

/**
 * Derived totals, the score and the scene.
 *
 *   cleanliness  = mean over elapsed ticks of the two wards' mean max(0, 100 − 10 × cups in the ward)
 *   satisfaction = mean over elapsed ticks of max(0, 100 − 12 × pressure × Σ min(1, cup age / 60))
 *   cost         = payrollRate × activeTicks + powerPrice × battery + 0.25 × binTicks + 60 × stalls
 *   score        = round(10 × (cleanliness + satisfaction) × tick / SHIFT_TICKS − cost)
 *
 * The score accrues through the shift: at the close it is 10 × (cleanliness + satisfaction) − cost.
 * Robot credits are not part of it.
 */
function refresh(state: CityState): void {
  const { conditions, stats, sums, sweepers, tick } = state;
  stats.credits = round2(sweepers[0].credits + sweepers[1].credits);
  stats.battery = round2(sweepers[0].spent + sweepers[1].spent);
  stats.cleanliness = tick ? round2(sums.clean / tick) : 100;
  stats.satisfaction = tick ? round2(sums.mood / tick) : 100;
  stats.cost = round2(conditions.payrollRate * stats.activeTicks + conditions.powerPrice * stats.battery
    + BIN_MINUTE_COST * stats.binTicks + TOW_FEE * stats.stalls);
  state.score = Math.round(SCORE_WEIGHT * (stats.cleanliness + stats.satisfaction) * tick / SHIFT_TICKS - stats.cost) + 0;
  state.scene = {
    robots: [{ x: sweepers[0].x, y: sweepers[0].y }, { x: sweepers[1].x, y: sweepers[1].y }],
    cups: state.cups.map(({ id, x, y }) => ({ id, x, y })),
  };
}
