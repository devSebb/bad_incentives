import { useEffect, useState } from "react";
import type { BoardTarget } from "./boardTarget";
import styles from "./discovery.module.css";

export function BoardNotice({ target }: { target: BoardTarget }) {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setDismissed(true), 6500);
    return () => window.clearTimeout(timer);
  }, []);
  if (dismissed) return null;
  const request = target.hit === undefined;
  return <aside className={styles.directive} aria-label="Board message">
    <div role="status">
      <small>From: The Board <span>· {request ? "12:00" : "13:00"}</span></small>
      <strong>{request ? "Need deliveries up 20% by 13:00." : target.hit ? "Target hit — bonus badge 🏅" : "Missed."}</strong>
      <p>{request ? `Morning hour: ${target.morningEnd! - target.morningStart!}. Deliver ${target.required} this hour.` : `${target.actual} deliveries / target ${target.required}.`}</p>
    </div>
    <button type="button" aria-label="Dismiss board message" onClick={() => setDismissed(true)}>×</button>
  </aside>;
}
