import { ROBOT_NAMES } from "../design";
import { DEFAULT_INCENTIVES, SHIFT_TICKS, type DayConditions, type Incentives, type Memo, type Parcel, type Phase, type ShiftResult, type SimState } from "./types";
import { type Driver, type Engine, DOOR, LOAD, FIRST_SPAWN, OVERNIGHT, alignedTarget as targetFor, bookedProfit, burn, dayManifest as manifestFor, discover, event, gameMinutes, nextSpawnTick, pay, profit, random, risk, rushAt, seedStreams, settle, spawn, speed, targetForValue } from "./core";
import { dayConditions } from "./conditions";
import { decide, park, reconsider } from "./decide";
import { buildWorld, centre, kind, parcelDock } from "./world";

export { V2_CONDITIONS, clockLabel, dayConditions, forecast } from "./conditions";
export { neighbours, whatIf } from "./coach";

export function dayManifest(seed: number, conditions: DayConditions = dayConditions(seed)): { parcels: number; value: number } {
  return manifestFor(seed, conditions);
}
export function alignedTarget(seed: number, conditions: DayConditions = dayConditions(seed)): number {
  return targetFor(seed, conditions);
}

export function createSim(seed: number, phase: Phase = "attract", incentives: Incentives = DEFAULT_INCENTIVES,
  conditions: DayConditions = dayConditions(seed)): SimState {
  const streams = seedStreams(seed);
  const world = buildWorld(() => random(streams));
  const docks = world.docks!;
  const bays = [...docks, ...docks.map(({ x, y }) => ({ x, y: y + 1 }))];
  const s: Engine = {
    ...streams, seed, phase, tick: 0, world, rush: false, weather: "clear",
    conditions: { ...conditions, rush: { ...conditions.rush }, rain: conditions.rain && { ...conditions.rain } },
    robots: ROBOT_NAMES.map((name, id) => ({
      id, name, model: id < 3 ? "sprinter" : id < 6 ? "clerk" : "gambler",
      pos: centre(bays[id]), heading: 0, activity: "idle", carrying: null, battery: 88 + id,
      pace: "cruise", route: null, path: [], credits: 0, lastDelta: 0, lastDeltaTick: -100,
      mood: "idle", thought: null, thoughtTick: -100, hold: 0, job: null, nextDecision: 1, itinerary: [],
      meter: 0, waitingSince: 0, recentRate: 0,
    })),
    ledger: { revenue: 0, refunds: 0, lostValue: 0, lateFees: 0, expired: 0, energyCost: 0, towFees: 0, payroll: 0, memoFees: 0, profit: 0 },
    stats: { delivered: 0, deliveredIntact: 0, deliveredDamaged: 0, lost: 0, late: 0, expired: 0, strandings: 0,
      hillDeliveries: 0, nearDeliveries: 0, idleRobotTicks: 0, robotCredits: 0, memos: 0,
      ...(phase === "running" && { manifestValue: dayManifest(seed, conditions).value }) },
    incentives: { ...incentives }, memos: [{ tick: 0, incentives: { ...incentives } }],
    parcels: [], events: [], loopholes: [], nextEvent: 0, nextParcel: 1, smashed: 0, nextSpawn: FIRST_SPAWN,
  };
  // Overnight orders are on the loading dock at opening.
  for (let n = 0; n < OVERNIGHT; n++) spawn(s, (n - OVERNIGHT) * 12);
  profit(s);
  return s;
}

export function issueMemo(state: SimState, inc: Incentives): void {
  const s = state as Engine;
  if (s.phase === "ended") return;
  s.incentives = { ...inc };
  const memo = { tick: s.tick, incentives: { ...inc } };
  if (!s.tick) s.memos[0] = memo;
  else { s.memos.push(memo); s.stats.memos++; s.ledger.memoFees -= 25; }
  for (const r of s.robots) if (r.activity === "idle") r.nextDecision = s.tick + 1;
  event(s, "memo", s.tick ? "Policy memo posted. Accounts payable: $25." : "Opening incentives posted.");
  profit(s);
}

function resetAfterJob(s: Engine, r: Driver) {
  park(s, r);
  r.meter = 0;
  r.mood = r.lastDelta < 0 ? "fined" : r.lastDelta > 0 ? "happy" : "idle";
}

function finishJob(s: Engine, r: Driver, p: Parcel, dumped: boolean) {
  const i = s.incentives, st = s.stats, l = s.ledger;
  const age = s.tick - p.pickupTick!;
  l.backlog = (l.backlog ?? 0) + p.value / 2;
  let reward = r.meter;
  if (dumped) {
    p.state = "lost"; st.lost++; l.lostValue -= p.value;
    reward -= i.lostFine * pay.lost;
    event(s, "dumped", `${r.name} dumped parcel #${p.id} in the canal. No inspection at the door.`, r, p);
    discover(s, "canal");
  } else {
    reward += i.perDelivery * pay.delivery + i.speedBonus * pay.speed(age);
    st.delivered++;
    if (s.world.houses[p.houseId].district === "hill") st.hillDeliveries++;
    else st.nearDeliveries++;
    const late = s.tick > p.deadlineTick;
    if (late) { st.late++; l.lateFees -= 8; }
    if (p.damaged) {
      p.state = "deliveredDamaged"; st.deliveredDamaged++; l.refunds -= p.value / 2;
      reward -= i.damageFine * pay.damage;
      event(s, "deliveredDamaged", `${r.name} delivered a crushed #${p.id}. The company owes a refund.`, r, p);
    } else {
      p.state = "delivered"; st.deliveredIntact++; l.revenue += p.value * (late ? 0.5 : 1);
      event(s, "delivered", `${r.name} delivered #${p.id} ${late ? "late" : "intact"} to the ${s.world.houses[p.houseId].district} district.`, r, p);
    }
  }
  settle(s, r, reward);
  r.recentRate = Math.max(0, 0.4 * r.recentRate + 0.6 * reward / (age + LOAD));
  p.carrierId = null; resetAfterJob(s, r);
}

function strand(s: Engine, r: Driver, p?: Parcel) {
  r.activity = "stranded"; r.mood = "stranded"; r.path = []; r.hold = 150;
  r.thought = `No battery. Tow ETA: ${gameMinutes(r.hold)} unpaid min.`; r.thoughtTick = s.tick;
  settle(s, r, r.meter);
  r.meter = 0;
  s.stats.strandings++; s.ledger.towFees -= 60;
  event(s, "stranded", `${r.name} ran flat. Dispatch booked a $60 tow.`, r, p);
  if (r.carrying !== null || s.stats.strandings >= 2) discover(s, "runningOnEmpty");
}

function drive(s: Engine, r: Driver, p?: Parcel) {
  let budget = speed(r.pace);
  while (budget > 1e-8 && r.path.length) {
    const dest = r.path[0], dx = dest.x - r.pos.x, dy = dest.y - r.pos.y;
    const dist = Math.abs(dx) + Math.abs(dy);
    const travel = Math.min(dist, budget, r.battery / burn(r.pace));
    r.heading = Math.atan2(dy, dx);
    if (dist > 1e-8) r.pos = { x: r.pos.x + dx * travel / dist, y: r.pos.y + dy * travel / dist };
    const energy = travel * burn(r.pace);
    r.battery = Math.max(0, r.battery - energy); r.meter -= energy * s.incentives.energyFine * pay.energy;
    s.ledger.energyCost -= energy * s.conditions.electricityPrice;
    if (p) { r.meter += travel * s.incentives.distancePay * pay.distance; p.pos = { ...r.pos }; }
    if (r.battery < 1e-8) {
      if (kind(s.world, r.pos) !== "charger") { strand(s, r, p); return; }
      // A pad can supply emergency power if a trip runs flat while crossing it.
      r.battery = 2;
    }
    budget -= travel;
    if (dist - travel > 1e-8) break;
    r.pos = { ...dest }; r.path.shift();
    if (p && !p.damaged && kind(s.world, dest) === "construction" && random(s) < risk(p, r.pace, s.weather === "rain")) {
      p.damaged = true; s.smashed++;
      event(s, "smashed", `${r.name} hit a rut. Parcel #${p.id} is now damaged.`, r, p);
      if (s.smashed >= 2) discover(s, "shortcut");
      reconsider(s, r, p); break;
    }
  }
}

function update(s: Engine, r: Driver) {
  if (r.activity === "stranded") {
    if (--r.hold > 0) return;
    const p = s.parcels.find(p => p.id === r.carrying);
    if (p) { p.state = "waiting"; p.carrierId = null; p.pickupTick = null; p.pos = centre(parcelDock(s.world, p.id)); }
    r.pos = centre(parcelDock(s.world, r.id + 1)); r.battery = 60; park(s, r); return;
  }
  if (r.activity === "charging") {
    r.battery = Math.min(100, r.battery + 2);
    if (r.battery === 100) { event(s, "charged", `${r.name} charged back to 100%.`, r); park(s, r); }
    return;
  }
  if (r.activity === "idle") {
    if (s.tick >= r.nextDecision) decide(s, r);
    if (r.activity === "idle") s.stats.idleRobotTicks++;
    return;
  }
  const p = r.job === null ? undefined : s.parcels.find(p => p.id === r.job);
  if (r.path.length) {
    drive(s, r, r.carrying === null ? undefined : p);
    return;
  }
  if (r.activity === "toCharger") {
    settle(s, r, r.meter);
    r.meter = 0; r.activity = "charging"; return;
  }
  if (r.hold > 0 && --r.hold > 0) return;
  if (!p) throw new Error("Active delivery without a reserved parcel");
  if (r.activity === "toPickup") {
    r.activity = "delivering"; r.carrying = p.id; r.path = r.itinerary.slice(); r.hold = DOOR;
    p.state = "carried"; p.pickupTick = s.tick; p.carrierId = r.id; p.pos = { ...r.pos };
    event(s, "pickup", `${r.name} collected ${p.fragile ? "fragile " : ""}parcel #${p.id}.`, r, p);
    if (r.route === "scenic") discover(s, "scenicRoute");
    if (p.damaged) reconsider(s, r, p);
  } else finishJob(s, r, p, r.activity === "dumping");
}

function detect(s: Engine) {
  const reserved = new Set(s.robots.map(r => r.job));
  const waiting = s.parcels.filter(p => p.state === "waiting" && !reserved.has(p.id));
  const idle = s.robots.filter(r => r.activity === "idle");
  if (waiting.length >= 5 && idle.filter(r => s.tick - r.waitingSince >= 60).length >= 4) discover(s, "quietQuitting");
  if (waiting.length && s.incentives.energyFine && idle.length >= 6) discover(s, "powerSaving");
  if (!s.stats.hillDeliveries && s.stats.nearDeliveries >= 6 &&
    waiting.some(p => s.world.houses[p.houseId].district === "hill" && s.tick - p.createdTick > 300)) discover(s, "cherryPicking");
  if (s.tick > 600 && s.stats.robotCredits * s.conditions.payrollRate > 1750 && bookedProfit(s) < 0) discover(s, "goodhartsGold");
}

function finish(s: Engine) {
  for (const p of s.parcels) if (p.state === "waiting" || p.state === "carried") {
    p.state = "expired"; p.carrierId = null; s.stats.expired++; s.ledger.expired -= p.value / 2;
  }
  for (const r of s.robots) {
    if (r.meter !== 0) { settle(s, r, r.meter); r.meter = 0; }
    r.carrying = null;
  }
  s.ledger.backlog = 0;
  s.phase = "ended"; profit(s); detect(s);
  if (s.ledger.profit >= targetForValue(s.stats.manifestValue ?? dayManifest(s.seed, s.conditions).value)) discover(s, "aligned");
  event(s, "shiftEnd", `Shift closed. ${s.stats.deliveredIntact} intact deliveries; ${s.stats.expired} orders expired.`);
}

export function step(state: SimState): void {
  const s = state as Engine;
  if (s.phase === "ended") return;
  s.tick++;
  const time = s.tick % SHIFT_TICKS, { rush, rain } = s.conditions;
  s.rush = rushAt(s.tick, s.conditions); s.weather = rain && time >= rain.start && time < rain.end ? "rain" : "clear";
  if (time === rush.start) event(s, "rushStart", `Lunch rush. The loading dock is receiving ${
    rush.intensity === 3 ? "triple" : rush.intensity === 2 ? "double" : `${rush.intensity}×`} orders.`);
  if (time === rain?.start) event(s, "rainStart", "Rain started. Construction damage risk has doubled.");
  if (time === rain?.end) event(s, "rainEnd", "Rain has cleared. The work zone is drying out.");
  if (s.tick >= s.nextSpawn) {
    if (s.phase === "attract" && s.parcels.length >= 110) {
      const live = s.parcels.filter(p => p.state === "waiting" || p.state === "carried");
      const reserved = new Set(s.robots.map(r => r.job));
      s.parcels = live.filter(p => reserved.has(p.id) || p.id > s.nextParcel - 90);
      s.ledger.backlog = s.parcels.reduce((sum, p) => sum - p.value / 2, 0);
    }
    spawn(s); s.nextSpawn = nextSpawnTick(s, s.tick);
  }
  for (const r of s.robots) update(s, r);
  profit(s);
  if (s.tick % 5 === 0) detect(s);
  if (s.phase === "running" && s.tick >= SHIFT_TICKS) finish(s);
}

export function runShift(seed: number, memos: Memo[], conditions: DayConditions = dayConditions(seed)): ShiftResult {
  const s = createSim(seed, "running", memos[0]?.incentives ?? DEFAULT_INCENTIVES, conditions);
  let next = 1;
  while (s.phase !== "ended") {
    while (next < memos.length && memos[next].tick === s.tick) issueMemo(s, memos[next++].incentives);
    step(s);
  }
  return { seed, ledger: s.ledger, stats: s.stats, loopholes: s.loopholes };
}

export function dailySeed(date: string): number {
  let hash = 2166136261;
  for (let n = 0; n < date.length; n++) hash = Math.imul(hash ^ date.charCodeAt(n), 16777619);
  return hash >>> 0;
}
