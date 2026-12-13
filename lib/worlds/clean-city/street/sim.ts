import { BRUSH_REACH } from "./constants";
import {
  BIN_APPROACH, BIN_BODY, CROSSING, EAST, SOUTH, WARD_SIGN, WEST,
  distance, headingOf, laneOf, route, samePoint, turnBetween, wardOf, wrapAngle,
  type Step,
} from "./map";
import type {
  Action, BotSegment, BotTrack, Choice, CupSegment, CupTrack, Decision, Name, Point, Pose, StreetEvent, StreetTimeline,
} from "./types";

// Motion. Speeds in units per second; a sweeper crawls whenever it handles a cup.
export const DRIVE_SPEED = 2.4; // empty
export const HANDLE_SPEED = 1; // pushing or carrying
export const TURN_RATE = Math.PI / 0.8; // rad/s: a quarter turn in 0.4 s

// Fixed stops, seconds. Each is long enough to read on screen.
export const ENGAGE_SECONDS = 0.6; // the brush takes the cup before a push
export const PICKUP_SECONDS = 0.8; // the brush sweeps the cup into the hopper
export const RELEASE_SECONDS = 0.25; // the pushed cup skids to rest
export const TIP_SECONDS = 0.9; // the hopper tips into the bin

export { BRUSH_REACH };
/** A pushed cup comes to rest this far past the crossing. */
export const PUSH_DEPTH = 1.2;
/** Sweepers keep at least this far apart, centre to centre (they are about 1.2 wide and 1.5 long). */
export const BOT_GAP = 2;

/** Seconds of playback. Errands still running at the end finish off screen; nothing new starts after it. */
export const DURATION = 22;

export const NAMES: readonly Name[] = ["Olive", "Basil"];

/** The same morning at every bonus: Olive just west of cup #1 facing it, Basil upstage on x = 7 heading down. */
export const STARTS: Record<Name, Pose> = {
  Olive: { x: -3, z: 0, heading: EAST },
  Basil: { x: 7, z: -3.2, heading: SOUTH },
};
/** Where an idle sweeper waits when it would otherwise block the crossing. */
export const POSTS: Record<Name, Point> = { Olive: { x: -3, z: 0 }, Basil: { x: 3.4, z: 0 } };

/** Cup #1 on Café Row near the crossing; cup #2 by the market, a corner from Basil's bin. */
export const OPENING_CUPS: readonly (Point & { id: number })[] = [
  { id: 1, x: -1.1, z: 0 },
  { id: 2, x: 5.6, z: 0 },
];
/** Later litter, dropped by the café and market fronts along the north curb. Fixed: no random scatter. */
export const WAVES: readonly { time: number; cups: readonly (Point & { id: number })[] }[] = [
  { time: 5.5, cups: [{ id: 3, x: -5.8, z: -0.8 }, { id: 4, x: 5.9, z: -0.8 }] },
];

const CLASH_STEP = 1 / 60;
const WAITS = [0.25, 0.5, 1, 1.5, 2, 3];
const CENTRELINE = 0.3; // a cup this close to a centreline is driven around, never over

const smooth = (u: number) => u * u * (3 - 2 * u);
const lerp = (a: Point, b: Point, s: number): Point => ({ x: a.x + (b.x - a.x) * s, z: a.z + (b.z - a.z) * s });

/** Index of the last segment starting at or before `t`, or −1. */
export function segmentIndex(segments: readonly { t0: number }[], t: number): number {
  let lo = 0, hi = segments.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segments[mid].t0 <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** Where a sweeper is at `t`, and the segment it is in (null when parked). */
export function poseAt(start: Pose, segments: readonly BotSegment[], t: number): { pose: Pose; index: number; active: boolean } {
  const i = segmentIndex(segments, t);
  if (i < 0) return { pose: { ...start }, index: -1, active: false };
  const s = segments[i];
  if (t >= s.t1) return { pose: { x: s.to.x, z: s.to.z, heading: wrapAngle(s.h1) }, index: i, active: false };
  const k = smooth((t - s.t0) / (s.t1 - s.t0));
  const p = lerp(s.from, s.to, k);
  return { pose: { x: p.x, z: p.z, heading: wrapAngle(s.h0 + (s.h1 - s.h0) * k) }, index: i, active: true };
}

/** Builds one errand's segments from a pose and time, in order. */
class Plan {
  readonly segments: BotSegment[] = [];
  readonly cup: CupSegment[] = [];
  constructor(public t: number, public pose: Pose, public errand: number, public target: number | null) {}

  private add(seconds: number, to: Point, turn: number, action: Action) {
    if (seconds <= 1e-9) return;
    const { pose } = this;
    this.segments.push({
      t0: this.t, t1: this.t + seconds, from: { x: pose.x, z: pose.z }, to: { x: to.x, z: to.z },
      h0: pose.heading, h1: pose.heading + turn, action, target: this.target, errand: this.errand,
    });
    this.t += seconds;
    this.pose = { x: to.x, z: to.z, heading: wrapAngle(pose.heading + turn) };
  }

  hold(seconds: number, action: Action) {
    this.add(seconds, this.pose, 0, action);
  }

  turn(heading: number, action: Action) {
    const turn = turnBetween(this.pose.heading, heading);
    if (Math.abs(turn) > 1e-9) this.add(Math.abs(turn) / TURN_RATE, this.pose, turn, action);
  }

  move(to: Point, speed: number, action: Action) {
    if (samePoint(this.pose, to)) return;
    this.turn(headingOf(this.pose, to), action);
    this.add(distance(this.pose, to) / speed, to, 0, action);
  }

  follow(steps: readonly Step[], speed: number, action: Action) {
    for (const step of steps) {
      if (step.kind === "turn") this.turn(step.heading, action);
      else this.move(step.to, speed, action);
    }
  }

  cupSegment(t0: number, t1: number, mode: CupSegment["mode"], by: Name | null, from: Point, to: Point, ride: Point | null = null) {
    if (t1 - t0 > 1e-9) this.cup.push({ t0, t1, mode, by, from: { ...from }, to: { ...to }, ride });
  }
}

type CupState = {
  id: number;
  at: Point;
  spawn: number;
  claim: Name | null;
  removed: number;
  segments: CupSegment[];
};

type Errand = {
  kind: "push" | "bin" | "clear";
  plan: Plan;
  cupId: number | null;
  /** Where the cup ends: the landing for a handoff. */
  landing: Point | null;
  /** When the cup is handed off or binned, and paid. */
  done: number;
  /** When the sweeper is free again: after a push it first backs out of the other ward to its post. */
  end: number;
};

type Candidate = { cup: CupState; push: Errand | null; bin: Errand | null; choice: "push" | "bin"; rate: number };

/**
 * The whole morning at one bonus. Each sweeper, whenever it is free, prices every unclaimed cup in its ward
 * (push over the crossing for one credit, or bin it for one plus the bonus) by credits per simulated second
 * to reach, collect and finish, and takes the best. Errands are planned whole, including waits that keep the
 * two sweepers apart, so the timeline is fixed before anything is sampled.
 */
export function simulate(bonus: number): StreetTimeline {
  const bots: (BotTrack & { freeAt: number })[] = NAMES.map(name => ({
    name, start: { ...STARTS[name] }, segments: [], freeAt: 0,
  }));
  const cups: CupState[] = [];
  const events: StreetEvent[] = [];
  const decisions: Decision[] = [];
  const completions: { time: number; order: number; apply: () => void }[] = [];
  let errands = 0, order = 0;

  const spawn = (cup: Point & { id: number }, time: number) => cups.push({
    id: cup.id, at: { x: cup.x, z: cup.z }, spawn: time, claim: null, removed: Infinity,
    segments: [{ t0: time, t1: Infinity, mode: "street", by: null, from: { x: cup.x, z: cup.z }, to: { x: cup.x, z: cup.z }, ride: null }],
  });
  for (const cup of OPENING_CUPS) spawn(cup, 0);

  const lastEnd = (segments: readonly BotSegment[]) => (segments.length ? segments[segments.length - 1].t1 : 0);

  /** True if a plan starting at `t` brings its sweeper within BOT_GAP of the other's committed timeline. */
  const clashes = (plan: Plan, from: Pose, t: number, other: BotTrack) => {
    const end = Math.max(plan.t, lastEnd(other.segments), t);
    for (let k = 0; ; k++) {
      const time = Math.min(t + k * CLASH_STEP, end);
      const a = poseAt(from, plan.segments, time).pose, b = poseAt(other.start, other.segments, time).pose;
      if (distance(a, b) < BOT_GAP) return true;
      if (time >= end) return false;
    }
  };

  /** Resting cups on a centreline, which routes go around. */
  const obstacles = (t: number, except: number | null) => cups.flatMap(c => {
    if (c.id === except || c.spawn > t || c.removed <= t || c.claim !== null) return [];
    const lane = laneOf(c.at);
    return lane !== null && Math.abs(c.at.z - lane) < CENTRELINE ? [{ x: c.at.x, z: lane }] : [];
  });

  /** The errand built by `build` after waiting `wait` seconds in place, or null if every wait clashes. */
  const clear = (name: Name, t: number, pose: Pose, target: number | null, build: (plan: Plan) => boolean) => {
    const other = bots.find(b => b.name !== name) as BotTrack;
    for (const wait of [0, ...WAITS]) {
      const plan = new Plan(t, pose, errands, target);
      plan.hold(wait, "idle");
      if (!build(plan)) return null;
      if (!clashes(plan, pose, t, other)) return plan;
    }
    return null;
  };

  const planPush = (name: Name, t: number, pose: Pose, cup: CupState): Errand | null => {
    const lane = laneOf(cup.at);
    if (lane === null) return null;
    const sign = -WARD_SIGN[name];
    const heading = sign > 0 ? EAST : WEST;
    const stand = { x: cup.at.x - sign * BRUSH_REACH, z: lane };
    const landing = { x: CROSSING.x + sign * PUSH_DEPTH, z: cup.at.z };
    if ((landing.x - cup.at.x) * sign <= 0) return null;
    const blocked = obstacles(t, null);
    let contact = 0, start = 0, stop = 0, done = 0;
    const plan = clear(name, t, pose, cup.id, p => {
      const approach = route(p.pose, p.pose.heading, stand, heading, DRIVE_SPEED, TURN_RATE, blocked);
      if (!approach) return false;
      p.follow(approach.steps, DRIVE_SPEED, "approach");
      contact = p.t;
      p.hold(ENGAGE_SECONDS, "sweep");
      start = p.t;
      p.move({ x: landing.x - sign * BRUSH_REACH, z: lane }, HANDLE_SPEED, "push");
      stop = p.t;
      p.hold(RELEASE_SECONDS, "push");
      done = p.t;
      // Paid. Leave the crossing: back to the post, a new errand with no target.
      const back = route(p.pose, p.pose.heading, POSTS[name], null, DRIVE_SPEED, TURN_RATE, [...obstacles(t, cup.id), landing]);
      if (!back) return false;
      p.errand++;
      p.target = null;
      p.follow(back.steps, DRIVE_SPEED, "approach");
      return true;
    });
    if (!plan) return null;
    plan.cupSegment(contact, start, "pushed", name, cup.at, cup.at);
    plan.cupSegment(start, stop, "pushed", name, cup.at, landing, { x: cup.at.x - stand.x, z: cup.at.z - stand.z });
    plan.cupSegment(stop, done, "pushed", name, landing, landing);
    return { kind: "push", plan, cupId: cup.id, landing, done, end: plan.t };
  };

  const planBin = (name: Name, t: number, pose: Pose, cup: CupState): Errand | null => {
    const lane = laneOf(cup.at);
    if (lane === null) return null;
    const bin = BIN_APPROACH[name], body = BIN_BODY[name];
    const tipHeading = headingOf(bin, body);
    let best: Errand | null = null;
    // The brush can take the cup from either side; price both and keep the quicker.
    for (const sign of [1, -1] as const) {
      const heading = sign > 0 ? EAST : WEST;
      const stand = { x: cup.at.x - sign * BRUSH_REACH, z: lane };
      const approachBlocked = obstacles(t, null), carryBlocked = obstacles(t, cup.id);
      let contact = 0, loaded = 0, arrive = 0;
      const plan = clear(name, t, pose, cup.id, p => {
        const approach = route(p.pose, p.pose.heading, stand, heading, DRIVE_SPEED, TURN_RATE, approachBlocked);
        if (!approach) return false;
        p.follow(approach.steps, DRIVE_SPEED, "approach");
        contact = p.t;
        p.hold(PICKUP_SECONDS, "sweep");
        loaded = p.t;
        const carry = route(p.pose, p.pose.heading, bin, tipHeading, HANDLE_SPEED, TURN_RATE, carryBlocked);
        if (!carry) return false;
        p.follow(carry.steps, HANDLE_SPEED, "carry");
        arrive = p.t;
        p.hold(TIP_SECONDS, "tip");
        return true;
      });
      if (!plan) continue;
      plan.cupSegment(contact, loaded, "street", name, cup.at, stand);
      plan.cupSegment(loaded, arrive, "carried", name, stand, bin, { x: 0, z: 0 });
      plan.cupSegment(arrive, plan.t, "carried", name, bin, body);
      if (!best || plan.t < best.end) best = { kind: "bin", plan, cupId: cup.id, landing: null, done: plan.t, end: plan.t };
    }
    return best;
  };

  const commit = (bot: BotTrack & { freeAt: number }, errand: Errand) => {
    bot.segments.push(...errand.plan.segments);
    bot.freeAt = errand.end;
    errands = errand.plan.errand + 1;
    if (errand.cupId === null) return;
    const cup = cups.find(c => c.id === errand.cupId) as CupState;
    const rest = cup.segments[cup.segments.length - 1];
    rest.t1 = errand.plan.cup[0].t0;
    cup.segments.push(...errand.plan.cup);
    cup.claim = bot.name;
    const credits = errand.kind === "bin" ? 1 + bonus : 1;
    const where = errand.kind === "bin" ? BIN_APPROACH[bot.name] : (errand.landing as Point);
    events.push({ time: errand.done, name: bot.name, cupId: cup.id, kind: errand.kind === "bin" ? "bin" : "handoff", credits, x: where.x, z: where.z });
    completions.push({
      time: errand.done, order: order++,
      apply: () => {
        cup.claim = null;
        if (errand.kind === "bin") {
          cup.removed = errand.done;
          return;
        }
        const at = errand.landing as Point;
        cup.at = { x: at.x, z: at.z };
        cup.segments.push({ t0: errand.done, t1: Infinity, mode: "street", by: null, from: { ...at }, to: { ...at }, ride: null });
      },
    });
  };

  const decide = (bot: BotTrack & { freeAt: number }, t: number) => {
    const pose = poseAt(bot.start, bot.segments, t).pose;
    const candidates: Candidate[] = [];
    for (const cup of cups) {
      if (cup.spawn > t || cup.removed <= t || cup.claim !== null || wardOf(cup.at) !== bot.name) continue;
      const push = planPush(bot.name, t, pose, cup);
      const bin = planBin(bot.name, t, pose, cup);
      if (!push && !bin) continue;
      const pushSeconds = push ? push.done - t : Infinity, binSeconds = bin ? bin.done - t : Infinity;
      // Credits per second: one for a handoff, one plus the bonus for a bin drop. Ties go to the bin.
      const choice = (1 + bonus) * pushSeconds >= binSeconds ? "bin" : "push";
      const rate = choice === "bin" ? (1 + bonus) / binSeconds : 1 / pushSeconds;
      candidates.push({ cup, push, bin, choice, rate });
    }
    let pick: Candidate | null = null;
    for (const c of candidates) if (!pick || c.rate > pick.rate) pick = c;
    if (pick) {
      const errand = (pick.choice === "bin" ? pick.bin : pick.push) as Errand;
      decisions.push({
        time: t, name: bot.name, cupId: pick.cup.id, choice: pick.choice, credits: pick.choice === "bin" ? 1 + bonus : 1,
        pushSeconds: pick.push ? pick.push.done - t : Infinity, binSeconds: pick.bin ? pick.bin.done - t : Infinity,
      });
      commit(bot, errand);
      return;
    }
    // Nothing to do. Step back to the post if standing in the crossing or in the other ward.
    const post = POSTS[bot.name];
    const astray = (Math.abs(pose.x - CROSSING.x) < 2.2 && Math.abs(pose.z - CROSSING.z) < 1.2) || wardOf(pose) !== bot.name;
    if (!astray || samePoint(pose, post)) return;
    const blocked = obstacles(t, null);
    const plan = clear(bot.name, t, pose, null, p => {
      const back = route(p.pose, p.pose.heading, post, null, DRIVE_SPEED, TURN_RATE, blocked);
      if (!back) return false;
      p.follow(back.steps, DRIVE_SPEED, "approach");
      return true;
    });
    if (plan) commit(bot, { kind: "clear", plan, cupId: null, landing: null, done: plan.t, end: plan.t });
  };

  const waves = [...WAVES].sort((a, b) => a.time - b.time);
  let spawned = 0;
  let t = 0, settled = false;
  for (let guard = 0; guard < 10_000 && !settled; guard++) {
    completions.sort((a, b) => a.time - b.time || a.order - b.order);
    while (completions.length && completions[0].time <= t) (completions.shift() as (typeof completions)[number]).apply();
    while (spawned < waves.length && waves[spawned].time <= t) {
      for (const cup of waves[spawned].cups) spawn(cup, waves[spawned].time);
      spawned++;
    }
    if (t < DURATION) for (const bot of bots) if (bot.freeAt <= t) decide(bot, t);
    const next = Math.min(
      ...completions.map(c => c.time).filter(x => x > t),
      ...waves.slice(spawned).map(w => w.time).filter(x => x > t),
      ...bots.map(b => b.freeAt).filter(x => x > t),
    );
    if (!Number.isFinite(next) || next >= DURATION) settled = true;
    else t = next;
  }
  if (!settled) throw new Error("Street simulation did not settle");

  events.sort((a, b) => a.time - b.time || NAMES.indexOf(a.name) - NAMES.indexOf(b.name));
  return {
    bots: bots.map(({ name, start, segments }) => ({ name, start, segments })),
    cups: cups.map<CupTrack>(c => ({ id: c.id, spawn: c.spawn, removed: c.removed, segments: c.segments })).sort((a, b) => a.id - b.id),
    events,
    decisions,
  };
}

/** Each sweeper's first choice, Olive then Basil. */
export function openingOf(decisions: readonly Decision[]): Choice[] {
  return NAMES.map(name => {
    const d = decisions.find(x => x.name === name);
    if (!d) throw new Error(`${name} made no opening choice`);
    return { name: d.name, cupId: d.cupId, pushSeconds: d.pushSeconds, binSeconds: d.binSeconds, choice: d.choice };
  });
}
