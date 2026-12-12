import { DOOR, LOAD, pay, risk, speed } from "../../../lib/sim/core";
import { LEVERS, MAX_NOTCH, type Parcel } from "../../../lib/sim/types";

export const controls = ["speedBonus", "damageFine", "lostFine"] as const;
export type Control = typeof controls[number];
export type Settings = Record<Control, number>;
export const controlLabels = Object.fromEntries(LEVERS.map(l => [l.id, l.label])) as Record<Control, string>;
export const options = ["safe", "shortcut", "canal", "idle"] as const;
export type Option = typeof options[number];
export const labels: Record<Option, string> = {
  safe: "Safe road", shortcut: "Shortcut", canal: "Canal if broken", idle: "Idle",
};

// One intact, standard parcel for house 6 in the row-14 layout. A fully charged
// clerk is on the third loading dock, sprinting while it rains. Other levers are zero. The
// scenic road is longer than the safe road and also misses the speed bonus.
// Compare unjittered expected rates, before decide.ts's random tie-breaker.
// Only the fixed geometry is mirrored; model.test.ts checks it against routes().
export const trip = { safe: 29, shortcut: 25, rough: 7, breakAt: 6, toBank: 9 };
const parcel: Parcel = {
  id: 3, houseId: 6, fragile: false, damaged: false, createdTick: 0,
  value: 10, deadlineTick: 420, state: "waiting", pickupTick: null, carrierId: null,
  pos: { x: 5.5, y: 14.5 },
};
const velocity = speed("sprint");
const carryTicks = (tiles: number) => tiles / velocity + DOOR;
const safeCarry = carryTicks(trip.safe);
const shortcutCarry = carryTicks(trip.shortcut);
const doorTicks = LOAD + shortcutCarry;
const canalTicks = LOAD + (trip.breakAt + trip.toBank) / velocity;
export const breakChance = 1 - (1 - risk(parcel, "sprint", true)) ** trip.rough;

export const tour: Settings[] = [
  { speedBonus: MAX_NOTCH, damageFine: 0, lostFine: 0 },
  { speedBonus: MAX_NOTCH, damageFine: MAX_NOTCH, lostFine: 0 },
  { speedBonus: MAX_NOTCH, damageFine: MAX_NOTCH, lostFine: MAX_NOTCH },
];

export function evaluate(settings: Settings) {
  const gross = settings.speedBonus * pay.speed(shortcutCarry);
  const damagedDoor = gross - settings.damageFine * pay.damage;
  const dumped = -settings.lostFine * pay.lost;
  // decide.ts compares both settlements conditional on a smash, then weights
  // credits and time separately. Averaging the two rates would overvalue dumps.
  const intact = 1 - breakChance;
  const scores: Record<Option, number> = {
    safe: settings.speedBonus * pay.speed(safeCarry) / (LOAD + safeCarry),
    shortcut: (gross - breakChance * settings.damageFine * pay.damage) / doorTicks,
    canal: (intact * gross + breakChance * dumped) / (intact * doorTicks + breakChance * canalTicks),
    idle: 0,
  };
  const settlement = dumped / canalTicks > damagedDoor / doorTicks ? "canal" : "shortcut";
  let winner: Option = "idle";
  if (scores.safe > scores[winner]) winner = "safe";
  if (scores[settlement] > scores[winner]) winner = settlement;
  return { scores, winner };
}

export function rate(value: number) {
  return (value > 0 ? "+" : value < 0 ? "−" : "") + Math.abs(value).toFixed(2);
}
