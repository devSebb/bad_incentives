import { cash, number } from "./model";
import styles from "./insights.module.css";

export type Distribution = { bins: { from: number; to: number; count: number }[]; median: number | null };

export function histogramScale(bins: Distribution["bins"]) {
  const lo = bins[0]?.from ?? 0, hi = bins.at(-1)?.to ?? lo;
  const peak = Math.max(1, ...bins.map(b => b.count));
  return {
    x: (profit: number) => hi === lo ? 50 : Math.max(0, Math.min(100, 100 * (profit - lo) / (hi - lo))),
    height: (count: number) => 100 * count / peak,
  };
}

const filed = (n: number) => `${number(n)} filed ${n === 1 ? "shift" : "shifts"}`;

/** The bins hold at most 1,000 runs; say so when the board has more. */
export function sampleLabel(bins: Distribution["bins"], totalRuns?: number) {
  if (totalRuns == null) return undefined;
  const sample = bins.reduce((n, b) => n + b.count, 0);
  return totalRuns > sample ? `Sample: ${number(sample)} of ${filed(totalRuns)}` : `All ${filed(totalRuns)}`;
}

export function Histogram({ data: { bins, median }, you, totalRuns }: { data: Distribution; you?: number; totalRuns?: number }) {
  if (!bins.length) return null;
  const { x, height } = histogramScale(bins);
  const sample = sampleLabel(bins, totalRuns);
  return <figure className={styles.histogram}><figcaption>Shift profit distribution</figcaption>
    <div className={styles.plot} aria-hidden="true">
      {bins.map(b => <i key={b.from} style={{ height: `${height(b.count)}%` }} title={`${cash(b.from)} to ${cash(b.to)}: ${b.count} shifts`} />)}
      {median != null && <span className={styles.median} style={{ left: `${x(median)}%` }} />}
      {you != null && <span className={styles.you} style={{ left: `${x(you)}%` }} />}
    </div>
    <p>{median != null && <>Median {cash(median)}</>}{you != null && <b> · You {cash(you)}</b>}</p>
    {sample && <p>{sample}</p>}
  </figure>;
}
