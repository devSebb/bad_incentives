import { runShift } from "./index";
import { DEFAULT_INCENTIVES, LEVERS, MAX_NOTCH, type Incentives, type LeverId, type Memo, type ShiftResult } from "./types";

const openingLog = (memos: Memo[]) => memos.length ? memos : [{ tick: 0, incentives: DEFAULT_INCENTIVES }];

/** Post-shift debrief only: showing counterfactuals before a shift would solve the puzzle.
 * Replace the specified notches in every memo, preserving all memo ticks and fees. */
export function whatIf(seed: number, memos: Memo[], patch: Partial<Incentives>): ShiftResult {
  return runShift(seed, openingLog(memos).map(({ tick, incentives }) => ({ tick, incentives: { ...incentives, ...patch } })));
}

/** Post-shift debrief only. Shift one lever throughout the log; compare final company profit. */
export function neighbours(seed: number, memos: Memo[]): { lever: LeverId; delta: 1 | -1; profit: number; gain: number }[] {
  const log = openingLog(memos), baseline = runShift(seed, log).ledger.profit;
  const results = [];
  for (const { id: lever } of LEVERS) for (const delta of [-1, 1] as const) {
    if (!log.some(({ incentives }) => delta > 0 ? incentives[lever] < MAX_NOTCH : incentives[lever] > 0)) continue;
    const variant = log.map(({ tick, incentives }) => ({ tick, incentives: {
      ...incentives, [lever]: Math.min(MAX_NOTCH, Math.max(0, incentives[lever] + delta)),
    } }));
    const profit = runShift(seed, variant).ledger.profit;
    results.push({ lever, delta, profit, gain: profit - baseline });
  }
  return results.sort((a, b) => b.gain - a.gain);
}
