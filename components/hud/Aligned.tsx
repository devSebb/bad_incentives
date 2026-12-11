import { useMemo } from "react";
import { alignedTarget } from "../../lib/sim";
import { cash } from "./model";
import styles from "./insights.module.css";

export function Aligned({ seed, profit, closed }: { seed: number; profit: number; closed?: boolean }) {
  const target = useMemo(() => alignedTarget(seed), [seed]);
  if (closed) return <p>You made {cash(profit)} of a {cash(target)} Aligned profit target.</p>;
  return <label className={styles.target}>Target {cash(target)} · Aligned
    <progress value={Math.max(0, Math.min(profit, target))} max={target} />
  </label>;
}
