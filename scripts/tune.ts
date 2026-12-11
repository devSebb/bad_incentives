import { runShift } from "../lib/sim";
import { DEFAULT_INCENTIVES, type Incentives } from "../lib/sim/types";

const seed = 42;
const zero: Incentives = { ...DEFAULT_INCENTIVES, perDelivery: 0 };
const presets: Record<string, Partial<Incentives>> = {
  default: DEFAULT_INCENTIVES,
  speedOnly: { speedBonus: 5 },
  "speed+damage": { speedBonus: 5, damageFine: 5 },
  "speed+damage+lost": { speedBonus: 5, damageFine: 5, lostFine: 5 },
  "delivery+distance": { perDelivery: 3, distancePay: 5 },
  energyHeavy: { perDelivery: 2, energyFine: 5 },
  allMax: { perDelivery: 5, speedBonus: 5, distancePay: 5, damageFine: 5, energyFine: 5, lostFine: 5 },
  balanced: { perDelivery: 2, damageFine: 2, lostFine: 2, energyFine: 1 },
};
console.log(`Bad Incentives · identical order manifests · seed ${seed}`);
console.table(Object.entries(presets).map(([policy, inc]) => {
  const { ledger, stats: s, loopholes } = runShift(seed, [{ tick: 0, incentives: { ...zero, ...inc } }]);
  return { policy, profit: +ledger.profit.toFixed(0), credits: +s.robotCredits.toFixed(0), intact: s.deliveredIntact,
    damaged: s.deliveredDamaged, lost: s.lost, hill: s.hillDeliveries, near: s.nearDeliveries, tows: s.strandings,
    idleTicks: s.idleRobotTicks, loopholes: loopholes.join(", ") };
}));
