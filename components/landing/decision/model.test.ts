import { describe, expect, it } from "vitest";
import { createSim } from "../../../lib/sim";
import { type Engine, speed } from "../../../lib/sim/core";
import { decide, reconsider } from "../../../lib/sim/decide";
import { MAX_NOTCH, type RobotActivity } from "../../../lib/sim/types";
import { buildWorld, centre, parcelDock, routes } from "../../../lib/sim/world";
import { evaluate, options, rate, tour, trip, type Settings } from "./model";

// Run the production decision at the depot and, for an accepted job, its
// conditional settlement at the exact construction tile used in the forecast.
function engineWinner(settings: Settings) {
  const state = createSim(1, "running", {
    ...settings, perDelivery: 0, distancePay: 0, energyFine: 0,
  }) as Engine;
  state.world = buildWorld(() => 0);
  state.weather = "rain";
  const dock = parcelDock(state.world, 3);
  const parcel = { ...state.parcels[0], fragile: false, damaged: false, houseId: 6, pos: centre(dock) };
  state.parcels = [parcel];
  const robot = state.robots.find(r => r.model === "clerk")!;
  robot.pos = centre(dock);
  robot.battery = 100;
  decide(state, robot);
  if (robot.activity === "idle") return "idle";
  if (robot.route !== "shortcut") return robot.route;

  const shortcut = routes(state.world, state.world.houses[6], dock).find(route => route.kind === "shortcut")!;
  const breakAt = shortcut.breakAt!;
  robot.activity = "delivering";
  robot.pos = shortcut.path[breakAt - 1];
  robot.path = shortcut.path.slice(breakAt);
  parcel.pickupTick = 0;
  parcel.damaged = true;
  state.tick = breakAt / speed(robot.pace);
  reconsider(state, robot, parcel);
  return (robot.activity as RobotActivity) === "dumping" ? "canal" : "shortcut";
}

describe("the decision bench", () => {
  it("uses the real route lengths and construction tiles for the representative trip", () => {
    const world = buildWorld(() => 0);
    const ways = routes(world, world.houses[6], parcelDock(world, 3));
    const safe = ways.find(route => route.kind === "safe")!;
    const shortcut = ways.find(route => route.kind === "shortcut")!;
    expect(trip).toEqual({ safe: safe.path.length, shortcut: shortcut.path.length,
      rough: shortcut.rough, breakAt: shortcut.breakAt, toBank: shortcut.toBank });
  });
  it("quotes the expected credits per expected tick, including the shorter conditional canal trip", () => {
    const quotes = tour.map(settings => {
      const { winner, scores } = evaluate(settings);
      return [winner, rate(scores[winner])];
    });
    expect(quotes).toEqual([["shortcut", "+0.11"], ["canal", "+0.08"], ["idle", "0.00"]]);
  });

  it("picks the same policy as a Clerk for every combination of the three knobs", () => {
    for (let speedBonus = 0; speedBonus <= MAX_NOTCH; speedBonus++) {
      for (let damageFine = 0; damageFine <= MAX_NOTCH; damageFine++) {
        for (let lostFine = 0; lostFine <= MAX_NOTCH; lostFine++) {
          const settings = { speedBonus, damageFine, lostFine };
          const { scores, winner } = evaluate(settings);
          expect(winner, JSON.stringify(settings)).toBe(engineWinner(settings));
          expect(scores[winner]).toBe(Math.max(...options.map(option => scores[option])));
        }
      }
    }
  });
});
