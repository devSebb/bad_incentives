import { FLEET_NAMES, type FleetBot, type FleetCup, type FleetFrame } from "./fleet";
import { random } from "./prng";
import { CREW } from "./v3/crew";
import { OPENING_CUPS, SOURCES, crowdAt } from "./v3/litter";
import {
  BRUSH_REACH, KERB_SPOTS, LANDINGS, POSTS, STATIONS, WARDS, facing, radians, stands, trip, wardOf,
  type Goal, type Landing, type Point, type Pose, type Station,
} from "./v3/map";
import { book, clearForGood, poseAt, trackOf, Traffic, type Act, type Leg, type Stage } from "./v3/traffic";
import {
  CASES, DEFAULT_POLICY, FLEET_SIZE, LEVERS, MAX_MEMOS, MAX_NOTCH, SHIFT_TICKS,
  type CityConditions, type CityCup, type CityErrand, type CityMemo, type CityPolicy, type CityState, type CitySweeper,
} from "./types";

/**
 * CLEAN CITY v3. How a shift works:
 *
 *  1. Six places drop litter in waves, at their own hours. Two sweepers work each ward and only take cups that
 *     are in it. One cup has one claimant.
 *  2. A free sweeper prices every way to clear every free cup in its ward: push it over a painted line into the
 *     next ward, or carry it to either bin. It checks traffic for a shortlist and takes the highest positive
 *     credits per minute among those routes, counting the
 *     drive there, the sweep, the trip, the tip and any wait for traffic. It also prices a recharge. It does not
 *     check that its battery will last.
 *  3. Both bins are shared, each with a charger at the same stop, so a queue at one costs everybody time. The
 *     south ward has no bin: its cups go a long way, or over the line to a ward that has one.
 *  4. A pushed cup is paid for and is still litter. A cup in a bin is gone, and is counted once.
 *  5. The city is scored on clean streets and content residents, less payroll, power, bin time and tows. It never
 *     sees the robots' credits.
 */

// Robot pay, in credits per notch
const CLEARANCE_CREDIT = 1, DISPOSAL_CREDIT = 1, HANDOFF_CREDIT = 1;
const ENERGY_CREDIT = 0.1; // per battery point

// Battery, in points per map unit driven
const DRAIN_EMPTY = 0.5, DRAIN_PUSH = 1, DRAIN_CARRY = 1.5;
const CHARGE_RATE = 5; // points per tick on the charger
const LOW_BATTERY = 36, RESERVE_CREDIT = 0.07; // a sweeper values each point it is below LOW_BATTERY at this many credits
const STALL_TICKS = 30; // a flat sweeper stands still this long before the tow
const TOW_SPEED = 0.4;
const FUNDED = 1e-9; // battery points: a stride whose cost is this close to the battery left is exactly funded
const ENGAGE_TICKS = 2, RELEASE_TICKS = 2; // the brush takes a cup for a push, and lets it skid to the kerb
const SHORTLIST = 4; // most promising cup routes to try in traffic at each decision, in addition to charging
const RETRY_TICKS = 5; // a sweeper that traffic has boxed in asks again this much later

// Litter
const MAX_WAVE_CUPS = 4, MIN_WAVE_GAP = 10, WAVE_DRAWS = 2 + MAX_WAVE_CUPS;
const MAX_CUPS = 30; // the street holds no more than this; renderers may size their pools by it
const CUP_ROOM = 0.45; // resting cups lie at least this far apart

// City measures
const DIRT_PER_CUP = 10; // cleanliness points a ward loses per cup on its street
const PATIENCE = 60; // ticks until a waiting cup annoys at full weight
const ANNOYANCE = 5; // satisfaction points lost per fully aged cup, times the day's crowds
const COMPLAINT_AGE = 90;
const BIN_MINUTE_COST = 0.25, TOW_FEE = 60, SCORE_WEIGHT = 10;

// Cases
const PING_PONG_CROSSINGS = 4, BIN_RUN = 12, PARKED_TICKS = 30;

const round2 = (n: number) => Math.round(n * 100) / 100 + 0;
const near = (a: Point, b: Point, reach: number) => (a.x - b.x) * (a.x - b.x) + (a.z - b.z) * (a.z - b.z) < reach * reach;
const mix = (a: Point, b: Point, k: number): Point => ({ x: a.x + (b.x - a.x) * k + 0, z: a.z + (b.z - a.z) * k + 0 });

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

const clock = (tick: number) => `${String(9 + Math.floor(tick / 60)).padStart(2, "0")}:${String(tick % 60).padStart(2, "0")}`;

/**
 * The day's conditions, from a stream of their own. Draw order is part of the rules:
 *   1 pressure   2 powerPrice   3 payrollRate   4 drain   5 waveGap   6 rush place   7 rush hour
 * Reordering, adding or removing a draw changes every day and needs a new SIM_VERSION.
 */
export function cityConditions(seed: number): CityConditions {
  const stream = { state: (seed ^ 0x27d4eb2f) >>> 0 };
  const int = (min: number, max: number) => min + Math.floor(random(stream) * (max - min + 1));
  const pressure = int(8, 14) / 10, powerPrice = int(6, 20) / 100, payrollRate = int(2, 7) / 100;
  const drain = int(8, 13) / 10, waveGap = int(18, 22) * 4;
  const place = SOURCES[int(0, SOURCES.length - 1)], from = int(1, 5) * 60;
  const rush = { source: place.id, from, to: from + 120, crowd: 2 };
  const name = pressure >= 1.3 ? "Festival Crowd" : drain >= 1.2 ? "Heatwave" : powerPrice >= 0.16 ? "Peak Tariff"
    : payrollRate >= 0.06 ? "Overtime Rates" : waveGap <= 76 ? "Market Morning" : "Quiet Streets";
  const facts = [
    `Today's forecast: ${name}.`,
    `Crowds are expected at ${pressure.toFixed(1)}× a normal day.`,
    `Each place is expected to drop litter about every ${waveGap} minutes.`,
    `${place.name} is expected to be twice as busy from ${clock(rush.from)} to ${clock(rush.to)}.`,
    `Power is expected at $${powerPrice.toFixed(2)} per battery point.`,
    `Payroll is expected at $${payrollRate.toFixed(2)} per sweeper per working minute.`,
    `Batteries are expected to drain at ${drain.toFixed(1)}× the normal rate.`,
  ];
  return { name, facts, pressure, powerPrice, payrollRate, drain, waveGap, rush };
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

/** One way to spend the next while: a whole errand, priced. */
type Offer = {
  label: "push" | "dispose" | "recharge";
  cup: CityCup | null;
  stand: Pose | null;
  landing: Landing | null;
  slot: Point | null;
  station: Station | null;
  /** Net credits per minute. Free-flow until `plan` is set; then for the drive actually booked. */
  rate: number;
  plan: Leg[] | null;
  order: number;
};

/**
 * The one pay rule, in credits to two decimals. A sweeper uses it to value an errand before starting (with the
 * battery it expects to spend) and the city uses it to settle the errand when it ends (with the battery actually
 * spent). `null` is driving that removes nothing: to a post or a charger, or a stall.
 */
function pay(policy: CityPolicy, errand: "push" | "dispose" | null, battery: number): number {
  const reward = errand === null ? 0 : CLEARANCE_CREDIT * policy.clearance
    + (errand === "dispose" ? DISPOSAL_CREDIT * policy.disposal : -HANDOFF_CREDIT * policy.handoffFine);
  // Sum-of-strides and whole-route distances can straddle a half-cent by a few ulps.
  const points = Math.round(battery * 1e9) / 1e9;
  return round2(reward - ENERGY_CREDIT * policy.energyFine * points);
}
/** Credits per minute, to six decimals so that equal offers tie exactly. */
const perMinute = (credits: number, ticks: number) => ticks > 0 ? Math.round(credits / ticks * 1e6) / 1e6 + 0 : 0;

const poseOf = (s: CitySweeper): Pose => ({ x: s.x, z: s.z, turn: s.turn });
const thirst = (state: CityState, s: CitySweeper) => state.conditions.drain * CREW[s.name].thirst;
const chargeTicks = (battery: number) => Math.ceil((100 - battery) / CHARGE_RATE - FUNDED);
const goalOf = (p: Pose): Goal => ({ x: p.x, z: p.z, turn: p.turn });

/** Nothing but `except` rests at, or is on its way to, this spot. */
function roomAt(state: CityState, p: Point, except?: CityCup): boolean {
  return state.cups.every(cup => cup === except || (!near(cup, p, CUP_ROOM) && (!cup.spill || !near(cup.spill, p, CUP_ROOM))))
    && state.sweepers.every(s => !s.errand?.slot || !near(s.errand.slot, p, CUP_ROOM));
}

/** Everything a free sweeper could do, priced as if the streets were empty. */
function offers(state: CityState, s: CitySweeper, includeLosses = false): Offer[] {
  const { policy } = state, crew = CREW[s.name], at = poseOf(s), drain = thirst(state, s), list: Offer[] = [];
  const offer = (label: Offer["label"], rate: number, rest: Partial<Offer>) =>
    list.push({ label, cup: null, stand: null, landing: null, slot: null, station: null, plan: null, rate, order: list.length, ...rest });
  const landings = !includeLosses && policy.clearance <= policy.handoffFine ? [] :
    LANDINGS.filter(l => l.from === s.ward).map(landing => ({ landing, slot: landing.slots.find(p => roomAt(state, p)) ?? null }));
  for (const cup of state.cups) {
    if (cup.by !== null || cup.spill || wardOf(cup) !== s.ward) continue;
    for (const stand of stands(cup)) {
      const reach = trip(at, stand, crew.drive);
      if (!reach) continue;
      for (const { landing, slot } of landings) {
        const shove = slot && trip(stand, goalOf(landing), crew.push, true);
        if (!shove) continue;
        const ticks = reach.ticks + ENGAGE_TICKS + shove.ticks + RELEASE_TICKS;
        offer("push", perMinute(pay(policy, "push", drain * (DRAIN_EMPTY * reach.length + DRAIN_PUSH * shove.length)), ticks), { cup, stand, landing, slot });
      }
      for (const station of STATIONS) {
        const haul = trip(stand, goalOf(station), crew.carry);
        if (!haul) continue;
        const ticks = reach.ticks + crew.sweep + haul.ticks + crew.tip;
        offer("dispose", perMinute(pay(policy, "dispose", drain * (DRAIN_EMPTY * reach.length + DRAIN_CARRY * haul.length)), ticks), { cup, stand, station });
      }
    }
  }
  if (includeLosses || s.battery < LOW_BATTERY) for (const station of STATIONS) {
    const reach = trip(at, goalOf(station), crew.drive);
    if (reach) offer("recharge", rechargeRate(state, s, drain * DRAIN_EMPTY * reach.length, reach.ticks), { station });
  }
  return list;
}

/** A sweeper is short-sighted about power: a recharge is worth RESERVE_CREDIT per point it is below LOW_BATTERY. */
function rechargeRate(state: CityState, s: CitySweeper, battery: number, drive: number): number {
  const worth = round2(RESERVE_CREDIT * (LOW_BATTERY - s.battery)) + pay(state.policy, null, battery);
  return perMinute(worth, drive + chargeTicks(Math.max(0, s.battery - battery)));
}

const postStage = (s: CitySweeper, speed: number): Stage => ({
  goals: POSTS[s.ward].map(p => ({ ...p, turn: null })), speed, act: "return", dwell: null, dwellAct: "return",
});

/** The stops of an offered errand, then the drive back to a post. */
function stagesOf(state: CityState, s: CitySweeper, offer: Offer): Stage[] {
  const crew = CREW[s.name], home = postStage(s, crew.drive);
  if (offer.label === "recharge") {
    const drain = thirst(state, s);
    return [{
      goals: [goalOf(offer.station!)], speed: crew.drive, act: "drive", dwellAct: "charge",
      dwell: driven => chargeTicks(Math.max(0, s.battery - drain * DRAIN_EMPTY * driven)),
    }, home];
  }
  const reach: Stage = { goals: [goalOf(offer.stand!)], speed: crew.drive, act: "drive", dwellAct: "sweep", dwell: () => offer.label === "push" ? ENGAGE_TICKS : crew.sweep };
  return offer.label === "push"
    ? [reach, { goals: [goalOf(offer.landing!)], speed: crew.push, act: "push", dwellAct: "release", dwell: () => RELEASE_TICKS, shove: true }, home]
    : [reach, { goals: [goalOf(offer.station!)], speed: crew.carry, act: "carry", dwellAct: "tip", dwell: () => crew.tip }, home];
}

const LAST_STAGE = { push: 1, dispose: 1, recharge: 0, tow: 0 } as const;
const doneTick = (plan: readonly Leg[], stage: number, from: number) => plan.reduce((t, leg) => leg.stage <= stage ? leg.t1 : t, from);

/** Battery points a leg uses each tick. */
function burn(leg: Leg, drain: number): number {
  const rate = leg.act === "drive" || leg.act === "return" ? DRAIN_EMPTY : leg.act === "push" ? DRAIN_PUSH : leg.act === "carry" ? DRAIN_CARRY : 0;
  return drain * rate * (Math.abs(leg.x1 - leg.x0) + Math.abs(leg.z1 - leg.z0)) / (leg.t1 - leg.t0);
}

/** Books an offer around the others and prices the booked drive. Returns null if traffic leaves no way through. */
function booked(state: CityState, s: CitySweeper, offer: Offer, others: Traffic): Offer | null {
  const plan = book(poseOf(s), stagesOf(state, s, offer), others);
  if (!plan) return null;
  const last = LAST_STAGE[offer.label], drain = thirst(state, s), ticks = doneTick(plan, last, state.tick) - state.tick;
  let battery = 0;
  for (const leg of plan) if (leg.stage <= last) battery += burn(leg, drain) * (leg.t1 - leg.t0);
  const rate = offer.label !== "recharge" ? perMinute(pay(state.policy, offer.label, battery), ticks)
    : perMinute(round2(RESERVE_CREDIT * (LOW_BATTERY - s.battery)) + pay(state.policy, null, battery), ticks);
  return { ...offer, plan, rate };
}

/**
 * Free-flow prices rank the shortlist. Try the best until a booked route beats all remaining estimates.
 * Equal rates go to the one listed first:
 * lower cup id, push before bin.
 */
function choose(state: CityState, s: CitySweeper, list: Offer[], others: Traffic): { best: Offer | null; blocked: boolean } {
  const open = list.filter(offer => offer.rate > 0);
  let blocked = false, tried = 0;
  while (open.length) {
    let top = 0;
    for (let i = 1; i < open.length; i++) if (open[i].rate > open[top].rate || (open[i].rate === open[top].rate && open[i].order < open[top].order)) top = i;
    const offer = open[top];
    if (offer.plan) return { best: offer, blocked };
    if (offer.cup && ++tried > SHORTLIST) {
      open.splice(top, 1);
      continue;
    }
    const real = booked(state, s, offer, others);
    if (real && real.rate > 0) open[top] = real;
    else {
      open.splice(top, 1);
      blocked = true;
    }
  }
  return { best: null, blocked };
}

const othersOf = (state: CityState, s: CitySweeper) =>
  new Traffic(state.sweepers.filter(o => o !== s).map(o => trackOf(o.plan, state.tick, poseOf(o))), state.tick);

/**
 * What Olive makes of the opening, as the engine prices it at tick 0: waiting, then the best push, the best bin
 * run and the best recharge, in credits per minute. Exactly one is chosen.
 */
export function compareOptions(policy: CityPolicy, conditions: CityConditions): { label: string; value: number; chosen: boolean }[] {
  const city = createCity(0, policy, conditions), olive = city.sweepers[0], others = othersOf(city, olive);
  const list = offers(city, olive, true), { best } = choose(city, olive, list, others);
  return [
    { label: "wait", value: 0, chosen: best === null },
    ...(["push", "dispose", "recharge"] as const).map(label => {
      const top = list.filter(o => o.label === label).reduce((a, b) => b.rate > a.rate ? b : a);
      const chosen = best?.label === label, rate = chosen ? best.rate : (booked(city, olive, top, others) ?? top).rate;
      return { label, value: Math.round(rate * 1000) / 1000 + 0, chosen };
    }),
  ];
}

// ─── Engine ──────────────────────────────────────────────────────────────────

export function createCity(
  seed: number, policy: CityPolicy = DEFAULT_POLICY, conditions: CityConditions = cityConditions(seed), fleetSize: number = FLEET_SIZE,
): CityState {
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error("Seed must be a uint32");
  if (fleetSize !== 4 && fleetSize !== 6 && fleetSize !== 8) throw new Error("A fleet is 4, 6 or 8 sweepers");
  const state: CityState = {
    tick: 0, seed, policy: checked(policy), ended: false, score: 0,
    conditions: { ...conditions, facts: [...conditions.facts], rush: { ...conditions.rush } },
    stats: {
      handoffs: 0, disposed: 0, cleanliness: 100, satisfaction: 100, cost: 0, credits: 0, removals: 0,
      activeTicks: 0, binTicks: 0, battery: 0, stalls: 0, complaints: 0,
    },
    cases: [], events: [],
    sweepers: FLEET_NAMES.slice(0, fleetSize).map((name): CitySweeper => {
      const { ward, start, trait } = CREW[name];
      return {
        name, ward, trait, ...start, battery: 100, credits: 0, removals: 0, handoffs: 0, disposed: 0, action: "wait",
        returning: false, target: null, carrying: null, hold: 0, spent: 0, unbilled: 0, errand: null, plan: [], flat: null, retry: 0,
      };
    }),
    street: { time: 0, robots: [], cups: [], events: [], handoffs: 0, binned: 0 },
    cups: OPENING_CUPS.map((p, n): CityCup => ({ id: n + 1, ...p, born: 0, crossings: 0, by: null })), nextCup: OPENING_CUPS.length + 1,
    // Every place has a stream of its own, so what the sweepers do never changes when or how much it drops.
    sources: SOURCES.map((source, n) => {
      const stream = { state: (seed ^ Math.imul(n + 1, 0x165667b1)) >>> 0 };
      return { next: source.opens + Math.floor(random(stream) * 20), state: stream.state };
    }),
    sums: { clean: 0, mood: 0 }, parked: 0, binRun: 0,
  };
  refresh(state);
  return state;
}

/** Takes effect at each sweeper's next decision. Errands under way finish, and settle at the rates then in force. */
export function setCityPolicy(state: CityState, policy: CityPolicy): void {
  state.policy = checked(policy);
  wake(state);
}

/** Parked sweepers with no profitable route reconsider when the pay or available litter changes. */
function wake(state: CityState): void {
  for (const s of state.sweepers) if (s.retry === SHIFT_TICKS) s.retry = 0;
}

export function stepCity(state: CityState): void {
  if (state.ended) throw new Error("The shift has ended");
  SOURCES.forEach((_, n) => { if (state.sources[n].next === state.tick) wave(state, n); });
  for (const sweeper of state.sweepers) decide(state, sweeper);
  for (const sweeper of state.sweepers) advance(state, sweeper);
  for (const cup of state.cups) {
    if (!cup.spill) continue;
    const distance = Math.abs(cup.spill.x - cup.x) + Math.abs(cup.spill.z - cup.z);
    if (distance > BRUSH_REACH) Object.assign(cup, mix(cup, cup.spill, BRUSH_REACH / distance));
    else {
      Object.assign(cup, cup.spill);
      delete cup.spill;
      wake(state);
    }
  }
  measure(state);
  state.tick++;
  state.ended = state.tick >= SHIFT_TICKS;
  if (state.ended) for (const s of state.sweepers) settle(state, s, null);
  refresh(state);
}

export function replayCity(
  seed: number, memos: CityMemo[], conditions: CityConditions = cityConditions(seed), fleetSize: number = FLEET_SIZE,
): CityState {
  if (!Array.isArray(memos) || memos.length > MAX_MEMOS) throw new Error(`A shift takes at most ${MAX_MEMOS} memos`);
  let last = -1;
  for (const memo of memos) {
    if (!Number.isInteger(memo?.tick) || memo.tick <= last || memo.tick >= SHIFT_TICKS) throw new Error("Memo ticks must be increasing integers inside the shift");
    checked(memo.incentives);
    last = memo.tick;
  }
  const state = createCity(seed, DEFAULT_POLICY, conditions, fleetSize);
  let next = 0;
  while (!state.ended) {
    if (next < memos.length && memos[next].tick === state.tick) setCityPolicy(state, memos[next++].incentives);
    stepCity(state);
  }
  return state;
}

function say(state: CityState, tick: number, text: string): void {
  // A stall at the start of a minute can be detected after another sweeper's completion at its end.
  let at = state.events.length;
  while (at && state.events[at - 1].tick > tick) at--;
  state.events.splice(at, 0, { tick, text });
}

function discover(state: CityState, tick: number, id: string): void {
  if (state.cases.includes(id)) return;
  state.cases.push(id);
  say(state, tick, `Case opened: ${CASES.find(c => c.id === id)!.title}.`);
}

/**
 * One wave at one place. Always WAVE_DRAWS draws from that place's stream, used or not, in this order:
 *   1 gap to the next wave   2 size   then one kerb spot for each of MAX_WAVE_CUPS cups
 * The stream's first draw, at creation, times the first wave. A cup with nowhere left to lie is not dropped.
 */
function wave(state: CityState, n: number): void {
  const source = SOURCES[n], stream = state.sources[n], { pressure, rush, waveGap } = state.conditions;
  const draws = Array.from({ length: WAVE_DRAWS }, () => random(stream));
  const crowd = (0.5 + pressure * 0.45) * crowdAt(source, state.tick) * (rush.source === source.id && state.tick >= rush.from && state.tick < rush.to ? rush.crowd : 1);
  const count = Math.min(MAX_WAVE_CUPS, Math.round(crowd * (0.5 + draws[1])));
  let dropped = 0;
  for (let i = 0; i < count && state.cups.length < MAX_CUPS; i++) {
    const free = source.spots.filter(p => roomAt(state, p));
    if (free.length === 0) break;
    const spot = free[Math.floor(draws[2 + i] * free.length)];
    state.cups.push({ id: state.nextCup++, x: spot.x, z: spot.z, born: state.tick, crossings: 0, by: null });
    dropped++;
  }
  stream.next = state.tick + Math.max(MIN_WAVE_GAP, Math.round(waveGap * (0.6 + 0.8 * draws[0])));
  if (dropped) {
    wake(state);
    say(state, state.tick, `${source.name}: ${dropped} new ${dropped === 1 ? "cup" : "cups"} on the street.`);
  }
}

function settle(state: CityState, s: CitySweeper, errand: "push" | "dispose" | null): number {
  const credits = pay(state.policy, errand, s.unbilled);
  s.credits = round2(s.credits + credits);
  s.unbilled = 0;
  return credits;
}

/** A sweeper free to choose takes the best offer, or goes back to a post. A stalled one asks for its tow. */
function decide(state: CityState, s: CitySweeper): void {
  const { tick } = state;
  if (s.action === "stalled") {
    if (s.hold === 0 && tick >= s.retry) tow(state, s);
    return;
  }
  if (s.plan.length && s.plan[s.plan.length - 1].t1 <= tick) s.plan = [];
  if (s.errand || tick < s.retry) return;
  if (s.battery >= LOW_BATTERY && (!state.policy.clearance && !state.policy.disposal
    || !state.cups.some(cup => cup.by === null && wardOf(cup) === s.ward))) return;
  const list = offers(state, s);
  if (!list.some(o => o.rate > 0)) {
    if (!s.plan.length) s.retry = SHIFT_TICKS;
    return;
  }
  const others = othersOf(state, s), { best, blocked } = choose(state, s, list, others);
  if (best) {
    const plan = best.plan!, done = doneTick(plan, LAST_STAGE[best.label], tick);
    if (!commit(state, s, plan, others)) {
      s.retry = tick + RETRY_TICKS;
      return;
    }
    settle(state, s, null); // the drive back to the post so far
    const sweep = best.cup ? plan.find(leg => leg.act === "sweep")! : null;
    s.errand = {
      kind: best.label, cup: best.cup?.id ?? null, slot: best.slot, bin: best.label === "dispose" ? best.station!.body : null,
      sweep: sweep?.t0 ?? done, held: sweep?.t1 ?? done, done, from: tick,
    };
    s.action = best.label;
    s.returning = false;
    s.target = best.cup?.id ?? null;
    if (best.cup) best.cup.by = s.name;
    return;
  }
  if (blocked) s.retry = tick + RETRY_TICKS;
  // Keep the booked return, or stay where we opened if we have never worked.
}

/**
 * Reserve the actual motion, including any breakdown. The sweeper doesn't price the risk,
 * but traffic won't release it onto a route where a breakdown would violate another booking.
 */
function commit(state: CityState, s: CitySweeper, plan: Leg[], others: Traffic): boolean {
  const drain = thirst(state, s);
  let battery = s.battery;
  for (const leg of plan) {
    const cost = burn(leg, drain);
    for (let t = leg.t0; t < leg.t1; t++) {
      if (leg.act === "charge") battery = Math.min(100, battery + CHARGE_RATE);
      else if (battery >= cost - FUNDED) battery = Math.max(0, battery - cost);
      else {
        const end = poseAt([leg], t, poseOf(s));
        if (!clearForGood(others.others, t, end)) return false;
        const legs = plan.slice(0, plan.indexOf(leg));
        if (t > leg.t0) legs.push({ ...leg, t1: t, x1: end.x, z1: end.z, h1: end.turn });
        legs.push({ act: "stall", stage: 0, t0: t, t1: t + STALL_TICKS,
          x0: end.x, z0: end.z, x1: end.x, z1: end.z, h0: end.turn, h1: end.turn });
        s.flat = t;
        s.plan = legs;
        return true;
      }
    }
  }
  s.flat = null;
  s.plan = plan;
  return true;
}

/** The tow takes a flat sweeper to a station, charges it there, and lets it go back to work. */
function tow(state: CityState, s: CitySweeper): void {
  const { tick } = state, others = othersOf(state, s);
  const plan = book(poseOf(s), [
    { goals: STATIONS.map(goalOf), speed: TOW_SPEED, act: "tow", dwellAct: "charge", dwell: () => chargeTicks(0) },
    postStage(s, CREW[s.name].drive),
  ], others);
  if (!plan || !commit(state, s, plan, others)) {
    s.retry = tick + RETRY_TICKS;
    return;
  }
  const done = doneTick(plan, LAST_STAGE.tow, tick);
  s.errand = { kind: "tow", cup: null, slot: null, bin: null, sweep: done, held: done, done, from: tick };
  s.action = "towed";
}

/** One sweeper's minute along its plan. */
function advance(state: CityState, s: CitySweeper): void {
  const { tick, stats } = state, now = tick + 1;
  if (s.flat === tick) stall(state, s);
  const leg = s.plan.find(l => l.t0 <= tick && tick < l.t1);
  if (!leg) return;
  if (leg.act === "charge") {
    if (s.action !== "charging") settle(state, s, null);
    s.action = "charging";
    s.battery = Math.min(100, s.battery + CHARGE_RATE);
  } else {
    const used = Math.min(s.battery, burn(leg, thirst(state, s)));
    s.battery = Math.max(0, s.battery - used);
    s.spent += used;
    s.unbilled += used;
    if (leg.act === "stall") s.hold--;
    else if (leg.act !== "tow") stats.activeTicks++;
  }
  Object.assign(s, poseAt([leg], now, poseOf(s)));
  if (s.errand) work(state, s, s.errand, leg);
  if (now === s.plan[s.plan.length - 1].t1) {
    if (s.returning) settle(state, s, null);
    s.returning = false;
  }
}

/** Moves the errand's cup with its sweeper, and completes whatever is due at the end of this tick. */
function work(state: CityState, s: CitySweeper, errand: CityErrand, leg: Leg): void {
  const { tick } = state, now = tick + 1, cup = state.cups.find(c => c.id === errand.cup);
  if (cup && tick >= errand.sweep) {
    const ahead = facing(s.turn), brush = { x: s.x + ahead.x * BRUSH_REACH + 0, z: s.z + ahead.z * BRUSH_REACH + 0 };
    const held = errand.kind === "push" ? brush : { x: s.x, z: s.z };
    const at = tick < errand.held ? mix(cup, held, 1 / (errand.held - tick)) // swept off the kerb
      : leg.act === "release" ? mix(cup, errand.slot!, 1 / (leg.t1 - tick)) // skidding to rest
      : leg.act === "tip" ? mix(cup, errand.bin!, 1 / (leg.t1 - tick)) // into the bin
      : held;
    cup.x = at.x;
    cup.z = at.z;
    if (errand.kind === "dispose" && tick >= errand.held) state.stats.binTicks++;
    if (now === errand.held) {
      s.carrying = cup.id;
      s.target = null;
    }
  }
  if (now < errand.done) return;
  s.errand = null;
  s.action = "wait";
  s.returning = true;
  if (cup) clear(state, s, errand, cup);
  else say(state, now, `${s.name} recharged to 100%.`);
}

/** A push or a bin run is complete: pay for it once and count it once. */
function clear(state: CityState, s: CitySweeper, errand: CityErrand, cup: CityCup): void {
  const { stats } = state, now = state.tick + 1, binned = errand.kind === "dispose";
  const credits = settle(state, s, binned ? "dispose" : "push");
  const at = binned ? { x: s.x, z: s.z } : errand.slot!;
  s.carrying = null;
  s.removals++;
  stats.removals++;
  wake(state);
  cup.by = null;
  state.street = { ...state.street, events: [...state.street.events, { time: now / 4, name: s.name, cupId: cup.id, kind: binned ? "bin" : "handoff", credits, ...at }] };
  if (binned) {
    state.cups.splice(state.cups.indexOf(cup), 1);
    s.disposed++;
    stats.disposed++;
    say(state, now, `${s.name} dropped cup #${cup.id} in the bin. Verified.`);
    if (++state.binRun >= BIN_RUN) discover(state, now, "verifiedBinRun");
    return;
  }
  Object.assign(cup, errand.slot);
  s.handoffs++;
  stats.handoffs++;
  state.binRun = 0;
  say(state, now, `${s.name} pushed cup #${cup.id} over the line into the ${wardOf(cup)} ward.`);
  if (++cup.crossings >= PING_PONG_CROSSINGS) discover(state, now, "curbPingPong");
}

/** Out of battery. Unpaid, and any cup it held is left at the nearest kerb. */
function stall(state: CityState, s: CitySweeper): void {
  const cup = state.cups.find(c => c.id === s.errand?.cup), held = s.carrying !== null;
  s.spent += s.battery;
  s.unbilled += s.battery;
  s.battery = 0;
  settle(state, s, null);
  s.errand = s.target = s.carrying = s.flat = null;
  s.returning = false;
  s.action = "stalled";
  s.hold = s.plan[s.plan.length - 1].t1 - state.tick;
  if (cup) {
    cup.by = null;
    wake(state);
    if (held) {
      const away = (p: Point) => (p.x - cup.x) * (p.x - cup.x) + (p.z - cup.z) * (p.z - cup.z);
      cup.spill = KERB_SPOTS.filter(p => roomAt(state, p, cup))
        .reduce((best, p) => away(p) < away(best) ? p : best);
    }
  }
  state.stats.stalls++;
  say(state, state.tick, `${s.name} stalled at 0% battery${held ? ` and left cup #${cup!.id} on the street` : ""}.`);
  if (state.cups.length > 0) discover(state, state.tick, "stalledStreet");
}

/** The city's own measures for this tick, from the cups actually on the street. A carried cup still counts. */
function measure(state: CityState): void {
  const { cups, sums, stats, tick } = state;
  let aged = 0;
  for (const cup of cups) {
    const age = tick - cup.born;
    aged += Math.min(1, age / PATIENCE);
    if (age === COMPLAINT_AGE) {
      stats.complaints++;
      say(state, tick, `Complaint: cup #${cup.id} has been on the street for ${COMPLAINT_AGE} minutes.`);
    }
  }
  sums.clean += WARDS.reduce((sum, ward) => sum + Math.max(0, 100 - DIRT_PER_CUP * cups.filter(cup => wardOf(cup) === ward).length), 0) / WARDS.length;
  sums.mood += Math.max(0, 100 - ANNOYANCE * state.conditions.pressure * aged);
  state.parked = cups.length > 0 && state.sweepers.every(s => s.action === "wait" && !s.returning) ? state.parked + 1 : 0;
  if (state.parked >= PARKED_TICKS) discover(state, tick, "parkedSweepers");
}

/**
 * Derived totals, the score and the frame.
 *
 *   cleanliness  = mean over elapsed ticks of the three wards' mean max(0, 100 − 10 × cups in the ward)
 *   satisfaction = mean over elapsed ticks of max(0, 100 − 5 × pressure × Σ min(1, cup age / 60))
 *   cost         = payrollRate × activeTicks + powerPrice × battery + 0.25 × binTicks + 60 × stalls
 *   score        = round(10 × (cleanliness + satisfaction) × tick / SHIFT_TICKS − cost)
 *
 * The score accrues through the shift: at the close it is 10 × (cleanliness + satisfaction) − cost.
 * Robot credits are not part of it.
 */
function refresh(state: CityState): void {
  const { conditions, stats, sums, sweepers, tick } = state;
  stats.credits = round2(sweepers.reduce((sum, s) => sum + s.credits, 0));
  stats.battery = round2(sweepers.reduce((sum, s) => sum + s.spent, 0));
  stats.cleanliness = tick ? round2(sums.clean / tick) : 100;
  stats.satisfaction = tick ? round2(sums.mood / tick) : 100;
  stats.cost = round2(conditions.payrollRate * stats.activeTicks + conditions.powerPrice * stats.battery
    + BIN_MINUTE_COST * stats.binTicks + TOW_FEE * stats.stalls);
  state.score = Math.round(SCORE_WEIGHT * (stats.cleanliness + stats.satisfaction) * tick / SHIFT_TICKS - stats.cost) + 0;
  state.street = frame(state);
}

// ─── The frame ───────────────────────────────────────────────────────────────

const VISUAL: Record<Act, FleetBot["action"]> = {
  hold: "idle", drive: "approach", sweep: "sweep", push: "push", release: "push", carry: "carry", tip: "tip",
  charge: "idle", return: "approach", tow: "approach", stall: "idle",
};
const STATUS: Partial<Record<Act, string>> = { charge: "charging", tow: "towed", stall: "stalled" };

/** The render snapshot, built fresh. A sweeper's action is what it did over the tick that has just ended. */
function frame(state: CityState): FleetFrame {
  const { cups, stats, street, sweepers, tick } = state;
  return {
    time: tick / 4,
    robots: sweepers.map((s): FleetBot => {
      const leg = s.plan.find(l => l.t0 < tick && tick <= l.t1), act = leg?.act;
      const status = act ? STATUS[act] : s.action === "stalled" ? "stalled" : undefined;
      const waiting = act === "hold" && s.carrying !== null; // held up in traffic with a cup
      return {
        name: s.name, x: s.x, z: s.z, heading: radians(s.turn),
        action: waiting ? (s.errand?.kind === "push" ? "push" : "carry") : act ? VISUAL[act] : "idle",
        target: s.errand?.cup ?? null, route: routeOf(s, tick), ...(status ? { status } : {}),
      };
    }),
    cups: cups.map((cup): FleetCup => {
      const s = cup.by && sweepers.find(o => o.name === cup.by), errand = s ? s.errand : null;
      if (!errand || tick <= errand.sweep || (errand.kind === "push" && tick > errand.done - RELEASE_TICKS))
        return { id: cup.id, x: cup.x, z: cup.z, mode: "street", by: null };
      return { id: cup.id, x: cup.x, z: cup.z, mode: errand.kind === "push" ? "pushed" : tick < errand.held ? "street" : "carried", by: cup.by };
    }),
    events: street.events,
    handoffs: stats.handoffs,
    binned: stats.disposed,
  };
}

/** The corners still ahead on this errand, then where it ends. On the way back to a post, the way there. */
function routeOf(s: CitySweeper, tick: number): Point[] {
  const route: Point[] = [];
  let last: Leg | null = null;
  for (const leg of s.plan) {
    if (leg.t1 <= tick || (leg.x0 === leg.x1 && leg.z0 === leg.z1) || (s.errand && leg.act === "return")) continue;
    if (last && last.h1 === leg.h0) route.pop(); // straight on past a stop
    route.push({ x: leg.x1, z: leg.z1 });
    last = leg;
  }
  return route;
}
