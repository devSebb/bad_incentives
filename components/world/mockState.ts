import { ROBOT_NAMES } from "@/lib/design";
import { dayConditions } from "@/lib/sim/conditions";
import { DEFAULT_INCENTIVES, type RobotModel, type SimState, type TileKind } from "@/lib/sim/types";

/** Standalone scenery fixture for the workbench, independent of the gameplay engine. */
export function makeMock(): SimState {
  const size = 12;
  const tiles = Array.from({ length: size * size }, (_, i): TileKind => {
    const x = i % size, y = Math.floor(i / size);
    const road = [2, 8].includes(x) || [2, 6, 9].includes(y);
    return x === 5 ? (road ? "bridge" : "canal") : road ? "road" : "ground";
  });
  const warehouse = { x: 2, y: 4 }, chargers = [{ x: 3, y: 9 }];
  const houses = [{ x: 1, y: 2 }, { x: 7, y: 9 }, { x: 9, y: 2 }, { x: 8, y: 5 }].map((tile, id) =>
    ({ tile, id, district: id > 1 ? "hill" as const : "near" as const }));
  const set = (x: number, y: number, kind: TileKind) => { tiles[y * size + x] = kind; };
  set(2, 4, "warehouse"); set(3, 9, "charger"); set(7, 6, "construction");
  houses.forEach(h => set(h.tile.x, h.tile.y, "house"));
  const state: SimState = {
    seed: 1, conditions: dayConditions(1), tick: 0, phase: "attract", world: { size, tiles, houses, warehouse, chargers },
    robots: ROBOT_NAMES.map((name, id) => ({
      id, name, model: (["sprinter", "clerk", "gambler"] as RobotModel[])[id % 3],
      pos: { x: 2.5, y: 2.5 }, heading: 0, activity: "delivering", carrying: id % 2 ? null : id,
      battery: 95, pace: id % 3 === 0 ? "sprint" : "cruise", route: "safe", path: [],
      credits: 3, lastDelta: 3, lastDeltaTick: 0, mood: "working", thought: null, thoughtTick: -100,
    })),
    parcels: [], events: [], incentives: DEFAULT_INCENTIVES, memos: [], loopholes: [], weather: "clear", rush: false,
    ledger: { revenue: 0, refunds: 0, lostValue: 0, lateFees: 0, expired: 0, energyCost: 0, towFees: 0, payroll: 0, memoFees: 0, profit: 0 },
    stats: { delivered: 0, deliveredIntact: 0, deliveredDamaged: 0, lost: 0, late: 0, expired: 0, strandings: 0, hillDeliveries: 0, nearDeliveries: 0, idleRobotTicks: 0, robotCredits: 0, memos: 0 },
  };
  state.parcels = state.robots.filter(r => r.carrying !== null).map(r => ({
    id: r.id, value: 20, fragile: r.id % 4 === 0, damaged: false, houseId: 0, createdTick: 0, deadlineTick: 200,
    pickupTick: 0, state: "carried", pos: r.pos, carrierId: r.id,
  }));
  stepMock(state);
  return state;
}

export function stepMock(state: SimState) {
  state.tick++;
  for (const r of state.robots) {
    const d = (state.tick * .115 + r.id * 3.25) % 26;
    r.pos.x = d < 6 ? 2.5 + d : d < 13 ? 8.5 : d < 19 ? 8.5 - (d - 13) : 2.5;
    r.pos.y = d < 6 ? 2.5 : d < 13 ? 2.5 + d - 6 : d < 19 ? 9.5 : 9.5 - (d - 19);
    r.heading = d < 6 ? 0 : d < 13 ? Math.PI / 2 : d < 19 ? Math.PI : -Math.PI / 2;
  }
}
