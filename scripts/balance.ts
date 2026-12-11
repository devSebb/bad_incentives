import { alignedTarget, dailySeed, runShift } from "../lib/sim";
import { LEVERS, LOOPHOLES, type Incentives } from "../lib/sim/types";

// Same sample on every date: any change of winner is down to the day, not the draw.
const anchors = ["000000", "300000", "200110"];
const policies = Array.from({ length: 6 ** LEVERS.length }, (_, i) => i.toString(6).padStart(6, "0"));
function sample(size: number): string[] {
  const pool = policies.filter(p => !anchors.includes(p));
  let state = 0xdec2026;
  for (let i = 0; i < size; i++) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const j = i + Math.floor(state / 2 ** 32 * (pool.length - i));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, size);
}

const args = process.argv.slice(2);
const full = args.includes("--full");
const days = full ? 1 : args.includes("--days") ? Number(args[args.indexOf("--days") + 1]) : 7;
if (!Number.isSafeInteger(days) || days <= 0) throw new Error("--days needs a positive integer");
const sampled = full ? policies : sample(2000);
const evaluated = full ? sampled : [...sampled, ...anchors];
const winners = new Set<string>();
const rates = [];
const dollars = (n: number) => n.toFixed(2);
for (let d = 0; d < days; d++) {
  const date = new Date(Date.UTC(2026, 11, 1 + d)).toISOString().slice(0, 10);
  const seed = dailySeed(date), target = alignedTarget(seed);
  const totals = LEVERS.map(() => Array.from({ length: 6 }, () => ({ sum: 0, n: 0 })));
  const counts = new Map<string, number>();
  const anchorProfits: Record<string, string> = {};
  let best = "", max = -Infinity;
  for (const [i, digits] of evaluated.entries()) {
    const incentives = Object.fromEntries(LEVERS.map(({ id }, k) => [id, +digits[k]])) as Incentives;
    const { ledger: { profit }, loopholes } = runShift(seed, [{ tick: 0, incentives }]);
    if (anchors.includes(digits)) anchorProfits[digits] = dollars(profit);
    if (profit > max) { best = digits; max = profit; }
    if (i >= sampled.length) continue; // anchors compete for best but don't bias sample statistics
    for (const key of loopholes) counts.set(key, (counts.get(key) ?? 0) + 1);
    LEVERS.forEach(({ id }, k) => {
      const bin = totals[k][incentives[id]]; bin.n++; bin.sum += profit;
    });
  }
  winners.add(best);
  console.log(`${date}  best ${best}: $${dollars(max)}  target $${target}  anchors ${anchors.map(a => `${a}: ${anchorProfits[a]}`).join(", ")}`);
  console.log("Mean profit ($), sample only:\nlever\\notch\t0\t1\t2\t3\t4\t5");
  LEVERS.forEach(({ id }, k) => console.log(`${id}\t${totals[k].map(b => dollars(b.sum / b.n)).join("\t")}`));
  rates.push([date, ...LOOPHOLES.map(({ id }) => ((counts.get(id) ?? 0) * 100 / sampled.length).toFixed(2))].join("\t"));
}
console.log(`Loophole rates (% of ${sampled.length} policies)\ndate\t${LOOPHOLES.map(l => l.id).join("\t")}\n${rates.join("\n")}`);
console.log(`Distinct per-day winners: ${winners.size} (${[...winners].join(", ")})`);
