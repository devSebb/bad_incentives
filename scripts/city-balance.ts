import { deepStrictEqual } from "node:assert/strict";
import { FLEET_NAMES } from "../lib/worlds/clean-city/fleet";
import { citySeed, createCity, replayCity, stepCity } from "../lib/worlds/clean-city/sim";
import { CASES, DEFAULT_POLICY, LEVERS, MAX_NOTCH, SHIFT_TICKS, SIM_VERSION } from "../lib/worlds/clean-city/types";

// pnpm exec tsx scripts/city-balance.ts [--days 3]
const args = process.argv.slice(2);
const days = args.length === 0 ? 31 : args[0] === "--days" && args.length === 2 ? Number(args[1]) : NaN;
if (!Number.isInteger(days) || days < 1 || days > 31) throw new Error("--days needs an integer from 1 to 31");
const dates = Array.from({ length: days }, (_, i) => new Date(Date.UTC(2026, 11, i + 1)).toISOString().slice(0, 10));
const baseline = LEVERS.map(({ id }) => DEFAULT_POLICY[id]).join("");
const strategies = [baseline, "2011", "2101", "2301", "1121", "2303"];
// Controls: park, max all, clearance only, verified disposal only, high energy fine.
const policies = [...new Set(["0000", ...strategies, String(MAX_NOTCH).repeat(LEVERS.length), "5000", "0500", "2005"])];

function run(date: string, digits: string, size: number) {
  const seed = citySeed(date);
  const policy = { ...DEFAULT_POLICY };
  for (const [i, { id }] of LEVERS.entries()) policy[id] = +digits[i];
  const city = createCity(seed, policy, undefined, size);
  let minGap = Infinity, closeTicks = 0, waiting = 0, down = 0;
  for (let tick = 0; tick < SHIFT_TICKS; tick++) {
    stepCity(city);
    const { robots } = city.street;
    let gap = Infinity;
    for (const [i, bot] of robots.entries()) {
      // A traffic hold can look like a push or carry in the frame. Count it as waiting, not work.
      if (bot.status) down++;
      else if (bot.action === "idle" || city.sweepers[i].plan.some(l => l.t0 <= tick && tick < l.t1 && l.act === "hold")) waiting++;
      for (let j = 0; j < i; j++) {
        gap = Math.min(gap, Math.hypot(bot.x - robots[j].x, bot.z - robots[j].z));
      }
    }
    minGap = Math.min(minGap, gap);
    if (gap < 1) closeTicks++;
  }

  // Time only the authoritative replay, not frame inspection, parity checks or reporting.
  const memos = [{ tick: 0, incentives: policy }];
  const start = performance.now();
  const replay = replayCity(seed, memos, undefined, size);
  const ms = performance.now() - start;
  deepStrictEqual(replay, city, `Replay mismatch: ${date} ${size} sweepers ${digits}`);
  return {
    date, forecast: city.conditions.name, score: city.score, ...city.stats, outstanding: city.cups.length,
    minGap, closeTicks, waiting, down, cases: city.cases, workload: city.sweepers.map(s => s.removals), ms,
  };
}

type Shift = ReturnType<typeof run>;
function report(digits: string, runs: Shift[], parked: Shift[], size: number) {
  const mean = (value: (r: Shift) => number) => runs.reduce((sum, r) => sum + value(r), 0) / runs.length;
  const pct = (ticks: number) => (100 * ticks / (SHIFT_TICKS * size)).toFixed(1);
  const waiting = mean(r => r.waiting), down = mean(r => r.down);
  const times = runs.map(r => r.ms).sort((a, b) => a - b);
  const wins = runs.filter((r, i) => r.score > parked[i].score).length;
  const losses = runs.filter((r, i) => r.score < parked[i].score).length;
  console.log([
    size, digits, ...(["score", "cost", "credits", "handoffs", "disposed", "stalls", "outstanding"] as const)
      .map(key => mean(r => r[key]).toFixed(1)),
    pct(size * SHIFT_TICKS - waiting - down), pct(waiting), pct(down), pct(mean(r => r.activeTicks)),
    Math.min(...runs.map(r => r.minGap)).toFixed(3), (100 * mean(r => r.closeTicks) / SHIFT_TICKS).toFixed(3),
    `${wins}/${losses}`, CASES.map(c => runs.filter(r => r.cases.includes(c.id)).length).join("/"),
    FLEET_NAMES.slice(0, size).map((_, i) => mean(r => r.workload[i]).toFixed(1)).join("/"),
    mean(r => r.ms).toFixed(1), times[Math.ceil(0.95 * times.length) - 1].toFixed(1),
  ].join("\t"));
}

function comparisons(results: Map<string, Shift[]>) {
  console.log("Strategy pairs: W/L/T for first policy; strongest dates on either side of a reversal (scores in pair order).");
  for (const [i, a] of strategies.entries()) for (const b of strategies.slice(i + 1)) {
    const other = results.get(b)!;
    const margins = results.get(a)!.map((r, j) => ({
      delta: r.score - other[j].score, example: `${r.date} ${r.forecast} ${r.score}/${other[j].score}`,
    })).sort((x, y) => x.delta - y.delta);
    const wins = margins.filter(m => m.delta > 0).length, losses = margins.filter(m => m.delta < 0).length;
    const reversal = wins && losses ? `  ${margins[days - 1].example} vs ${margins[0].example}` : "";
    console.log(`${a}/${b}  ${wins}/${losses}/${days - wins - losses}${reversal}`);
  }
}

console.log(`Clean City v${SIM_VERSION} · ${dates[0]} to ${dates[days - 1]} UTC · default ${baseline} · means per shift unless noted`);
console.log("Sweeper ticks: active includes returns; wait includes traffic holds; down = charging/stalled/towed. Payroll includes paid holds.");
console.log(`Minimum centre gap and % ticks with any pair <1 unit over post-step frames. W/L vs 0000. Case days: ${CASES.map(c => c.id).join("/")}`);
for (const size of [4, 6, 8]) {
  console.log(`\nMean clearances (handoffs + bins): ${FLEET_NAMES.slice(0, size).join("/")}`);
  console.log("size\tpolicy\tscore\tcost$\tcredits\thandoffs\tbins\tstalls\tleft\tactive%\twait%\tdown%\tpayroll%\tminGap\t<1%\tW/L\tcases\tclearances\treplayMs\tp95Ms");
  const results = new Map<string, Shift[]>();
  for (const digits of policies) {
    const runs = dates.map(date => run(date, digits, size));
    results.set(digits, runs);
    report(digits, runs, results.get("0000")!, size);
  }
  comparisons(results);
}
