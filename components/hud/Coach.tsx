import { useMemo } from "react";
import { neighbours } from "../../lib/sim";
import { LEVERS, type Memo } from "../../lib/sim/types";
import { cash } from "./model";
import styles from "./insights.module.css";

export function Coach({ seed, memos }: { seed: number; memos: Memo[] }) {
  const best = useMemo(() => neighbours(seed, memos).filter(n => n.gain > 0).slice(0, 2), [seed, memos]);
  return <section className={styles.coach}><h3>Policy coach</h3>
    <p>We re-ran the same day, changing one notch throughout your shift.</p>
    {best.length ? <ul>{best.map(({ lever, delta, gain }) => <li key={`${lever}:${delta}`}>
      {LEVERS.find(l => l.id === lever)?.label} {delta > 0 ? "+1" : "−1"} notch → +{cash(gain)}
    </li>)}</ul> : <p>No single-notch change beats this shift — try two.</p>}
  </section>;
}
