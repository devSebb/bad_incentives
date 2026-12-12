import { ALIGNED_SHARE, LOOPHOLES, SHIFT_TICKS, SHIFT_START_HOUR, SHIFT_END_HOUR, type DayConditions, type LoopholeId, type Parcel, type Robot, type SimEvent, type SimState } from "./types";
import { centre, parcelDock } from "./world";

export interface Driver extends Robot {
  job: number | null;
  hold: number;
  waitingSince: number;
  nextDecision: number;
  itinerary: Robot["path"];
  meter: number; // Unsettled distance credits and energy fines at actual in-force rates.
  recentRate: number;
}
export interface Engine extends SimState {
  robots: Driver[];
  rngState: number;
  orderRng: number;
  nextSpawn: number;
  nextParcel: number;
  nextEvent: number;
  smashed: number;
}

export function random(s: Pick<Engine, "rngState" | "orderRng">, stream: "rngState" | "orderRng" = "rngState") {
  let t = s[stream] = (s[stream] + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ t >>> 15, t | 1);
  t ^= t + Math.imul(t ^ t >>> 7, t | 61);
  return ((t ^ t >>> 14) >>> 0) / 4294967296;
}
type Streams = Pick<Engine, "rngState" | "orderRng">;
export const seedStreams = (seed: number): Streams => ({ rngState: seed >>> 0, orderRng: (seed ^ 0x85ebca6b) >>> 0 });
export const OVERNIGHT = 22, FIRST_SPAWN = 24;
export const rushAt = (tick: number, { rush }: DayConditions) =>
  tick % SHIFT_TICKS >= rush.start && tick % SHIFT_TICKS < rush.end;
export const nextSpawnTick = (s: Streams & Pick<SimState, "conditions">, tick: number) =>
  tick + Math.round((21 + random(s, "orderRng") * 8) / (rushAt(tick, s.conditions) ? s.conditions.rush.intensity : 1));
function drawOrder(s: Streams, createdTick: number, conditions: DayConditions) {
  const roll = () => random(s, "orderRng");
  const houseId = roll() < conditions.hillShare ? 6 + Math.floor(roll() * 4) : Math.floor(roll() * 6);
  const base = 10 + Math.floor(roll() * 51);
  return { houseId, value: houseId >= 6 ? Math.round(base * conditions.hillPremium) : base,
    fragile: roll() < conditions.fragileShare,
    createdTick, deadlineTick: createdTick + 420 + Math.floor(roll() * 61) };
}
/** Replay only the order stream; routing, damage and decisions never draw from it. */
export function dayManifest(seed: number, conditions: DayConditions): { parcels: number; value: number } {
  const streams = { ...seedStreams(seed), conditions };
  let parcels = OVERNIGHT, value = 0;
  for (let i = 0; i < OVERNIGHT; i++) value += drawOrder(streams, (i - OVERNIGHT) * 12, conditions).value;
  for (let t = FIRST_SPAWN; t <= SHIFT_TICKS; t = nextSpawnTick(streams, t)) {
    value += drawOrder(streams, t, conditions).value; parcels++;
  }
  return { parcels, value };
}
export const targetForValue = (value: number) => Math.round(ALIGNED_SHARE * value);
export const alignedTarget = (seed: number, conditions: DayConditions): number =>
  targetForValue(dayManifest(seed, conditions).value);
export const ticksPerGameHour = SHIFT_TICKS / (SHIFT_END_HOUR - SHIFT_START_HOUR);
export const gameMinutes = (ticks: number) => Math.round(ticks * 60 / ticksPerGameHour);

export function spawn(s: Engine, createdTick = s.tick) {
  const order = drawOrder(s, createdTick, s.conditions);
  const id = s.nextParcel++;
  s.ledger.backlog = (s.ledger.backlog ?? 0) - order.value / 2;
  s.parcels.push({
    id, ...order, damaged: false, pickupTick: null, state: "waiting",
    pos: centre(parcelDock(s.world, id)), carrierId: null,
  });
}
export function event(s: Engine, kind: SimEvent["kind"], text: string, r?: Driver, p?: Parcel, loophole?: LoopholeId) {
  s.events.push({ id: ++s.nextEvent, tick: s.tick, kind, text,
    ...(r && { robotId: r.id, pos: { ...r.pos } }), ...(p && { parcelId: p.id }), ...(loophole && { loophole }) });
  if (s.events.length > 60) s.events.shift();
}
export function discover(s: Engine, id: LoopholeId) {
  if (s.loopholes.includes(id)) return;
  s.loopholes.push(id);
  const card = LOOPHOLES.find(l => l.id === id)!;
  event(s, "loophole", `${card.name}: ${card.blurb}`, undefined, undefined, id);
}
export const LOAD = 32, DOOR = 16;
export const speed = (p: Robot["pace"]) => p === "sprint" ? 0.50 : 0.30;
export const burn = (p: Robot["pace"]) => p === "sprint" ? 1.00 : 0.33;
export const risk = (p: Parcel, pace: Robot["pace"], rain: boolean) =>
  (p.fragile ? (pace === "sprint" ? 0.18 : 0.08) : (pace === "sprint" ? 0.03 : 0)) * (rain ? 2 : 1);
export const pay = {
  delivery: 3, distance: 0.65, damage: 18, lost: 20, energy: 0.35,
  speed: (ticks: number) => Math.max(0, 7.3 - ticks / 10) * 3,
};
export function settle(s: Engine, r: Driver, reward: number) {
  const delta = Math.round(reward * 100) / 100;
  r.credits += delta; r.lastDelta = delta; r.lastDeltaTick = s.tick;
  s.stats.robotCredits += delta; s.ledger.payroll -= Math.max(0, delta) * s.conditions.payrollRate;
}
export function bookedProfit(s: Engine) {
  const l = s.ledger;
  return l.revenue + l.refunds + l.lostValue + l.lateFees + l.expired + l.energyCost + l.towFees + l.payroll + l.memoFees;
}
export function profit(s: Engine) {
  s.ledger.profit = bookedProfit(s) + (s.ledger.backlog ?? 0);
}
