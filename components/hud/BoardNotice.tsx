import { useEffect, useState } from "react";
import { BOARD_WINDOWS, type BoardTarget } from "./boardTarget";
import { clock } from "./model";
import { spanLabel } from "./ForecastModel";
import styles from "./discovery.module.css";

const deliveries = (n: number) => `${n} ${n === 1 ? "delivery" : "deliveries"}`;

export function BoardNotice({ target }: { target: BoardTarget }) {
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setDismissed(true), 6500);
    return () => window.clearTimeout(timer);
  }, []);
  if (dismissed) return null;
  const request = target.hit === undefined;
  const { morning, lunch } = BOARD_WINDOWS;
  return <aside className={styles.directive} aria-label="Board message">
    <div role="status">
      <small>From: The Board <span>· {clock(request ? lunch.start : lunch.end)}</span></small>
      <strong>{request ? `Need deliveries up 20% by ${clock(lunch.end)}.` : target.hit ? "Target hit — bonus badge 🏅" : "Missed."}</strong>
      <p>{request ? `Morning hour (${spanLabel(morning)}): ${deliveries(target.morningEnd! - target.morningStart!)}. Deliver ${target.required} this hour.` : `${target.actual} deliveries / target ${target.required}.`}</p>
    </div>
    <button type="button" aria-label="Dismiss board message" onClick={() => setDismissed(true)}>×</button>
  </aside>;
}
