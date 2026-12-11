import { useState } from "react";
import { LEVERS, MAX_NOTCH, type Incentives } from "../../lib/sim/types";
import styles from "./hud.module.css";

export function Console({ active, opening, atLimit, onMemo }: { active: Incentives; opening: boolean; atLimit: boolean; onMemo: (inc: Incentives) => void }) {
  const [draft, setDraft] = useState(active);
  const changed = !opening && LEVERS.some(l => draft[l.id] !== active[l.id]);
  return <>
    <div className={styles.levers}>
      {LEVERS.map((l, i) => <div className={styles.lever} data-kind={l.kind} key={l.id}>
        <div className={styles.leverName}>
          <span className={styles.index}>{String(i + 1).padStart(2, "0")}</span>
          <strong>{l.label}</strong>
          <output className={styles.notchValue}>{changed && active[l.id] !== draft[l.id] && <small>{active[l.id]} → </small>}{draft[l.id] ? l.kind === "fine" ? "−" : "+" : ""}{draft[l.id]}</output>
        </div>
        <p>{l.measures}</p>
        <div className={styles.notches} role="group" aria-label={l.label}>
          {Array.from({ length: MAX_NOTCH + 1 }, (_, n) => <button key={n} type="button"
            aria-label={`${l.label}: ${n}`} aria-pressed={n === draft[l.id]}
            data-filled={n > 0 && n <= draft[l.id]} data-selected={n === draft[l.id]}
            data-original={changed && active[l.id] !== draft[l.id] && n === active[l.id]}
            onClick={() => {
              const next = { ...draft, [l.id]: n };
              setDraft(next);
              if (opening) onMemo(next);
            }}>{n}</button>)}
        </div>
      </div>)}
    </div>
    <footer className={styles.policyFooter}>
      <div className={styles.statusLine}><span className={styles.tag}>{changed ? "● Draft policy" : "● Policy in force"}</span>
        <button className={styles.textBtn} disabled={!changed} onClick={() => setDraft(active)}>Reset draft</button></div>
      <button className={styles.primary} disabled={opening || atLimit || !changed} onClick={() => onMemo({ ...draft })}>
        {opening ? "Opening policy · free" : <>Issue memo · $25 <span aria-hidden>↗</span></>}
      </button>
      <p>{opening ? "Free until the depot opens." : atLimit ? "Memo limit reached for this shift." : "Robots reconsider at their next decision."}</p>
    </footer>
  </>;
}
