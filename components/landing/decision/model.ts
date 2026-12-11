import { DOOR, LOAD, pay, risk, speed } from "@/lib/sim/core";
import { LEVERS, MAX_NOTCH, type Parcel } from "@/lib/sim/types";
import { buildWorld, routes } from "@/lib/sim/world";

export const controls = ["speedBonus", "damageFine", "lostFine"] as const;
export type Control = typeof controls[number];
export type Settings = Record<Control, number>;
export const controlLabels = Object.fromEntries(LEVERS.map(l => [l.id, l.label])) as Record<Control, string>;
export const options = ["safe", "shortcut", "canal", "idle"] as const;
export type Option = typeof options[number];
export const labels: Record<Option, string> = {
  safe: "Safe road", shortcut: "Shortcut", canal: "Canal if broken", idle: "Idle",
};

// One intact, fragile parcel for house 6 in the row-9 layout. A fully charged
// clerk is at the warehouse, sprinting in rain. Other levers are zero. The
// scenic road is longer than the safe road and also misses the speed bonus.
// Compare unjittered expected rates, before decide.ts's random tie-breaker.
const city = buildWorld(() => 0);
const house = city.houses[6];
const ways = routes(city, house);
const safe = ways.find(r => r.kind === "safe")!;
const shortcut = ways.find(r => r.kind === "shortcut")!;
const parcel: Parcel = {
  id: 1, houseId: house.id, fragile: true, damaged: false, createdTick: 0,
  value: 10, deadlineTick: 420, state: "waiting", pickupTick: null, carrierId: null,
  pos: city.warehouse,
};
const velocity = speed("sprint");
const carryTicks = (tiles: number) => tiles / velocity + DOOR;
const safeCarry = carryTicks(safe.path.length);
const shortcutCarry = carryTicks(shortcut.path.length);
const doorTicks = LOAD + shortcutCarry;
const canalTicks = LOAD + (shortcut.breakAt! + shortcut.toBank!) / velocity;
export const breakChance = 1 - (1 - risk(parcel, "sprint", true)) ** shortcut.rough;
export const trip = { safe: safe.path.length, shortcut: shortcut.path.length, rough: shortcut.rough };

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
