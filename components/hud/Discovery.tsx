import { useEffect, useEffectEvent } from "react";
import { LOOPHOLES, type LoopholeId } from "../../lib/sim/types";
import styles from "./discovery.module.css";

export function Discovery({ id, quote, count, onDismiss }: {
  id: LoopholeId; quote?: string; count: number; onDismiss: () => void;
}) {
  const dismiss = useEffectEvent(onDismiss);
  useEffect(() => {
    const dismissTimer = window.setTimeout(dismiss, 4000);
    return () => clearTimeout(dismissTimer);
  }, [id]);
  const index = LOOPHOLES.findIndex(c => c.id === id);
  const card = LOOPHOLES[index];
  return <aside className={styles.discovery} aria-label="Case file unlocked">
    <div aria-live="polite" aria-atomic="true">
      <h2 className={styles.imprint}><span>Case file {String(index + 1).padStart(2, "0")} ·</span> {card.name}</h2>
      <div className={styles.paper}>
        <p className={styles.blurb}>{card.blurb}</p>
        <p className={styles.twin}>Real-world twin: <strong>{card.twin}</strong></p>
        <blockquote><small>Robot&apos;s reasoning</small>{quote ?? "No individual robot statement was recorded."}</blockquote>
      </div>
    </div>
    <footer><small>Loopholes found {count}/{LOOPHOLES.length}</small><button type="button" onClick={onDismiss}>Dismiss ×</button></footer>
  </aside>;
}
