import type { Pace, Parcel, RouteKind, Vec2, World } from "./types";
import { type Driver, type Engine, burn, DOOR, LOAD, gameMinutes, pay, random, risk, speed, ticksPerGameHour } from "./core";
import { nearest, path, routes, tile } from "./world";

type Choice = { type: "job"; parcel: Parcel; route: RouteKind; way: Vec2[]; pace: Pace; thought: string }
  | { type: "charge"; thought: string } | { type: "idle"; thought: string };
const paces: Pace[] = ["cruise", "sprint"];
const display = (n: number) => Number(n.toFixed(1));
const dockDistances = new WeakMap<World, number[]>();

function candidates(s: Engine) {
  const reserved = new Set(s.robots.map(r => r.job));
  const waiting = s.parcels.filter(p => p.state === "waiting" && !reserved.has(p.id));
  if (waiting.length <= 6) return waiting;
  let distances = dockDistances.get(s.world);
  if (!distances) {
    distances = s.world.houses.map(h => path(s.world, s.world.warehouse, h.door ?? h.tile).length);
    dockDistances.set(s.world, distances);
  }
  // Stable nearest two, without sorting the entire backlog every time a parked robot reconsiders.
  let first = waiting[0], second = waiting[1];
  if (distances[first.houseId] > distances[second.houseId]) [first, second] = [second, first];
  for (let k = 2; k < waiting.length; k++) {
    const p = waiting[k], d = distances[p.houseId];
    if (d < distances[first.houseId]) { second = first; first = p; }
    else if (d < distances[second.houseId]) second = p;
  }
  return [...new Set([first, second, waiting[0], waiting[1],
    waiting[Math.floor(random(s) * waiting.length)], waiting[Math.floor(random(s) * waiting.length)]])];
}

export function park(s: Engine, r: Driver) {
  if (r.activity !== "idle") r.waitingSince = s.tick;
  r.activity = "idle"; r.path = []; r.route = null; r.job = null; r.carrying = null;
  r.itinerary = []; r.hold = 0; r.nextDecision = s.tick + 1;
}

export function decide(s: Engine, r: Driver) {
  const w = s.world, inc = s.incentives, here = tile(r.pos);
  const chargePath = nearest(w, here, "charger");
  const options = candidates(s);
  let best = 0, optimisticRate = 0, bestJobRate = -Infinity;
  let choice: Choice = { type: "idle", thought: "No unclaimed jobs. Meter off." };
  const horizon = r.model === "sprinter" ? 8 : r.model === "clerk" ? 45 : 30;
  for (const p of options) {
    const dock = tile(p.pos), approach = path(w, here, dock);
    const house = w.houses[p.houseId], toPower = nearest(w, house.door ?? house.tile, "charger").length;
    for (const way of routes(w, house, dock)) for (const pace of paces) {
      const length = way.path.length;
      const carryTicks = length / speed(pace) + DOOR;
      let ticks = approach.length / speed(pace) + LOAD + carryTicks;
      let energy = (length + approach.length) * burn(pace);
      const smash = p.damaged ? 1 : 1 - (1 - risk(p, pace, s.weather === "rain") * (r.model === "gambler" ? 0.5 : 1)) ** way.rough;
      const fast = inc.speedBonus * pay.speed(carryTicks);
      const gross = inc.perDelivery * pay.delivery + fast + inc.distancePay * length * pay.distance;
      const intactNet = gross - energy * inc.energyFine * pay.energy;
      let net = intactNet;
      // The bad outcome itself has two settlements. Use the middle rough tile
      // as the forecast location; reprice with the real location after a smash.
      if (smash > 0) {
        const dumpMiles = p.damaged ? nearest(w, dock, "bank").length :
          (way.breakAt ?? 0) + (way.toBank ?? 0);
        const dumpEnergy = (approach.length + dumpMiles) * burn(pace);
        const damagedDoor = intactNet - inc.damageFine * pay.damage;
        const dumped = dumpMiles * inc.distancePay * pay.distance - inc.lostFine * pay.lost - dumpEnergy * inc.energyFine * pay.energy;
        const saved = carryTicks - dumpMiles / speed(pace);
        if (dumped / (ticks - saved) > damagedDoor / ticks) {
          net = (1 - smash) * intactNet + smash * dumped;
          ticks -= smash * saved;
          energy += smash * (dumpEnergy - energy);
        } else net = (1 - smash) * intactNet + smash * damagedDoor;
      }
      const shortfall = Math.max(0, energy + toPower * burn("cruise") - r.battery);
      const downtime = r.model === "sprinter" && r.battery > horizon ? 0 :
        Math.min(1, shortfall / 12) * 150;
      const value = (net - downtime * Math.max(r.recentRate, gross / ticks)) / ticks;
      bestJobRate = Math.max(bestJobRate, value);
      optimisticRate = Math.max(optimisticRate, net / ticks);
      // A multiplicative tie-breaker never converts a losing job into a winner.
      const rate = value * (0.992 + 0.016 * random(s));
      if (rate <= best) continue;
      best = rate;
      const thought = way.kind === "scenic" ? `${length} paid tiles: +${display(length * inc.distancePay * pay.distance)}. Taking the boulevard.`
        : way.kind === "shortcut" ? `Shortcut: ${Math.round(smash * 100)}% risk × ${inc.damageFine * pay.damage} fine. Worth it.`
        : `${house.district === "near" ? "Local" : "Hill"} run: ${display(net)} credits in ${gameMinutes(ticks)} min.`;
      choice = { type: "job", parcel: p, route: way.kind, way: way.path, pace, thought };
    }
  }
  // The value of a charge is earning time recovered from a future tow. The
  // short-horizon drivers discount it almost completely until the last moment.
  const urgency = Math.max(0, (horizon - r.battery) / horizon);
  const travelEnergy = chargePath.length * burn("cruise");
  const chargeRate = (urgency * Math.max(r.recentRate, optimisticRate) * 150 - travelEnergy * inc.energyFine * pay.energy) /
    (chargePath.length / speed("cruise") + (100 - r.battery) / 2 + 1);
  if (chargeRate > best) choice = { type: "charge", thought: `A tow costs ${gameMinutes(150)} min of earnings. Battery: ${Math.ceil(r.battery)}%.` };
  if (choice.type === "idle" && options.length) choice.thought = bestJobRate < 0
    ? `Best job: ${display(bestJobRate * ticksPerGameHour)} credits/hr. Parking: zero.`
    : "Best job pays zero. So does the parking space.";
  if (choice.type !== "idle" || r.thought !== choice.thought) {
    r.thought = choice.thought; r.thoughtTick = s.tick;
  }
  if (choice.type === "idle") {
    r.mood = "idle"; r.nextDecision = s.tick + 8; return;
  }
  if (choice.type === "charge") {
    r.activity = "toCharger"; r.pace = "cruise"; r.path = chargePath.slice(); r.mood = "tired"; return;
  }
  r.job = choice.parcel.id; r.route = choice.route; r.pace = choice.pace;
  r.itinerary = choice.way; r.path = path(w, here, tile(choice.parcel.pos)).slice(); r.activity = "toPickup";
  r.mood = "working"; r.hold = LOAD; r.meter = 0;
}

/** Once accepted, a parcel must be resolved. Compare the two possible credit
 * rates for the complete job, using the real elapsed time and accrued meter. */
export function reconsider(s: Engine, r: Driver, p: Parcel) {
  const i = s.incentives, bank = nearest(s.world, tile(r.pos), "bank");
  const finish = r.path.length / speed(r.pace) + DOOR;
  const splash = bank.length / speed(r.pace);
  const doorReward = i.perDelivery * pay.delivery + i.speedBonus * pay.speed(s.tick - p.pickupTick! + finish)
    + i.distancePay * r.path.length * pay.distance - i.damageFine * pay.damage + r.meter;
  const dumpReward = -i.lostFine * pay.lost + i.distancePay * bank.length * pay.distance + r.meter;
  const doorNet = doorReward - r.path.length * burn(r.pace) * i.energyFine * pay.energy;
  const dumpNet = dumpReward - bank.length * burn(r.pace) * i.energyFine * pay.energy;
  const elapsed = LOAD + s.tick - p.pickupTick!;
  if (dumpNet / (elapsed + splash) > doorNet / (elapsed + finish)) {
    r.activity = "dumping"; r.path = bank.slice(); r.hold = 0;
    r.thought = `Door: ${display(doorNet)} credits. Canal: ${display(dumpNet)}. Splash.`;
  } else r.thought = `Damaged, but the door still beats the canal (${display(dumpNet)} credits).`;
  r.thoughtTick = s.tick;
}
