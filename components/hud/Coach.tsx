import { useId, useState } from "react";
import { neighbours } from "../../lib/sim";
import { LEVERS, type Memo } from "../../lib/sim/types";
import { cash } from "./model";
import styles from "./insights.module.css";

/** Re-runs the whole day per variant. Only call from an explicit user request. */
export const topGains = (seed: number, memos: Memo[]) => neighbours(seed, memos).filter(n => n.gain > 0).slice(0, 2);

export function Coach({ seed, memos }: { seed: number; memos: Memo[] }) {
  const id = useId();
  const [best, setBest] = useState<ReturnType<typeof topGains> | null>(null);
  const [open, setOpen] = useState(false);
  const toggle = () => {
    if (!best) setBest(topGains(seed, memos));
    setOpen(!open);
  };
  return <section className={styles.coach} aria-labelledby={`${id}-title`}><h3 id={`${id}-title`}>Policy coach</h3>
    <p>Optional: test whether a one-notch change would have earned more. It re-runs the day, so it may take a moment.</p>
    <button type="button" aria-expanded={open} aria-controls={`${id}-results`} onClick={toggle}>
      {open ? "Hide analysis" : best ? "Show analysis" : "Analyse this policy"}
    </button>
    <div id={`${id}-results`} hidden={!open}>
      {best && <>
        <p>We re-ran the same day, changing one notch throughout your shift.</p>
        {best.length ? <ul>{best.map(({ lever, delta, gain }) => <li key={`${lever}:${delta}`}>
          {LEVERS.find(l => l.id === lever)?.label} {delta > 0 ? "+1" : "−1"} notch → +{cash(gain)}
        </li>)}</ul> : <p>No single-notch change beats this shift — try two.</p>}
      </>}
    </div>
  </section>;
}
