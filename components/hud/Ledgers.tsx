import { useEffect, useRef, useState } from "react";
import { palette } from "@/lib/design";
import type { Ledger } from "@/lib/sim/types";
import { cash, number, type HudSnapshot } from "./model";
import { breakdown } from "./breakdown";
import { Aligned } from "./Aligned";
import styles from "./hud.module.css";

function Count({ value }: { value: number }) {
  const current = useRef(value);
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    const start = performance.now(), from = current.current;
    let id = 0;
    const update = (t: number) => {
      const progress = Math.min(1, (t - start) / 240);
      current.current = from + (value - from) * (1 - (1 - progress) ** 3);
      setDisplay(Math.round(current.current));
      if (progress < 1) id = requestAnimationFrame(update);
    };
    id = requestAnimationFrame(update);
    return () => cancelAnimationFrame(id);
  }, [value]);
  return <>{number(display)}</>;
}

export function Breakdown({ ledger }: { ledger: Ledger }) {
  return <dl className={styles.breakdown}>{breakdown(ledger).map(({ key, name, amount }) => <div key={key}>
    <dt>{name}</dt><dd>{cash(amount)}</dd>
  </div>)}</dl>;
}

export function Ledgers({ s }: { s: HudSnapshot }) {
  const credits = s.stats.robotCredits, profit = s.ledger.profit;
  const history = [...s.history.map(p => p.value), credits];
  const min = Math.min(...history), range = Math.max(1, Math.max(...history) - min);
  const points = history.map((v, i) => `${2 + i / Math.max(1, history.length - 1) * 64},${21 - 18 * (v - min) / range}`).join(" ");
  const scale = Math.max(1, Math.abs(credits), Math.abs(profit));
  const moneyColor = profit >= 0 ? palette.profit : palette.loss;
  return <section className={`${styles.card} ${styles.ledger}`}>
    <div className={styles.overline}>Fig. 3 — Dual ledger</div>
    <p className={styles.metricLabel}>What your robots see</p>
    <div className={styles.metric} style={{ color: palette.reward }}>
      <span><Count value={credits} /> <small>cr</small></span>
      <svg width="68" height="25" viewBox="0 0 68 25" role="img" aria-label="Recent robot credit trend">
        <path d="M1 23H67" stroke="currentColor" opacity=".25" strokeDasharray="2 3" />
        <polyline points={points} stroke="currentColor" strokeWidth="1.8" fill="none" /></svg>
    </div>
    <div className={styles.divider} />
    <p className={styles.metricLabel}>What you actually get</p>
    <div className={styles.metric} style={{ color: moneyColor }}><span>{cash(profit)}</span><small>profit</small></div>
    <Aligned seed={s.seed} profit={profit} />
    <div className={styles.gap} aria-label={`Robot credits ${number(credits)}, company profit ${cash(profit)}`}>
      <span className={styles.tag}>Reward / return</span>
      {[credits, profit].map((v, i) => <div key={i} className={styles.bar}><i style={{ width: `${Math.abs(v) / scale * 50}%`, left: v >= 0 ? "50%" : `${50 - Math.abs(v) / scale * 50}%`, background: i ? moneyColor : palette.reward }} /></div>)}
    </div>
    <details className={styles.details}><summary>Company breakdown <span aria-hidden>＋</span></summary><Breakdown ledger={s.ledger} /></details>
  </section>;
}
