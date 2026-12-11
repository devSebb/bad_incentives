export const SUBMISSION_LIMIT = 10;
export const IP_SUBMISSION_LIMIT = 40;

export function canUseNickname(playerHash: string | null, owner: string | null) {
  return owner === null || playerHash === owner;
}

export function rateLimited(recentCount: number, recentIpCount: number) {
  return recentCount >= SUBMISSION_LIMIT || recentIpCount >= IP_SUBMISSION_LIMIT;
}

export function isFirstAttempt(playerHash: string | null, hasEarlierRun: boolean) {
  return playerHash !== null && !hasEarlierRun;
}

/** Reference rule; file_run_v2 aggregates this in SQL to avoid an unbounded fetch. */
export function dedupedRank(nickname: string, profit: number, runs: readonly { nickname: string; profit: number }[]) {
  const own = nickname.toLowerCase();
  const higher = new Set(runs.filter(r => r.profit > profit).map(r => r.nickname.toLowerCase()));
  higher.delete(own);
  return higher.size + 1;
}

/** Percent of all filed runs (including this run) strictly below this profit. */
export function percentile(lowerRuns: number, totalRuns: number) {
  return totalRuns ? Math.round(100 * lowerRuns / totalRuns) : 0;
}

export function histogram(profits: readonly number[]) {
  const sorted = [...profits].sort((a, b) => a - b);
  const bins: { from: number; to: number; count: number }[] = [];
  if (!sorted.length) return { bins, median: null };
  const min = sorted[0], max = sorted[sorted.length - 1];
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  if (min === max) return { bins: [{ from: min, to: max, count: sorted.length }], median };
  const n = Math.min(20, sorted.length);
  let i = 0;
  for (let b = 0; b < n; b++) {
    const from = bins[b - 1]?.to ?? min;
    const to = b === n - 1 ? max : min + (max - min) * (b + 1) / n;
    const start = i;
    // Half-open intervals, except that the last bin includes the maximum.
    while (i < sorted.length && (sorted[i] < to || b === n - 1)) i++;
    bins.push({ from, to, count: i - start });
  }
  return { bins, median };
}
