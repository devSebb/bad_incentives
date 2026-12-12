import { useId, type ReactNode } from "react";
import { factsWithoutTitle, forecastLanes, type ForecastData } from "./ForecastModel";
import { ForecastTimeline } from "./ForecastTimeline";
import styles from "./ForecastPanel.module.css";

export type { ForecastData } from "./ForecastModel";

export function ForecastPanel({ date, conditions, facts, children }: ForecastData & { children?: ReactNode }) {
  const id = useId();
  return <section className={styles.panel} aria-labelledby={`${id}-title`}>
    <div className={styles.body} tabIndex={0} role="group" aria-label="Forecast details">
      <div className={styles.head}>
        <p className={styles.overline}><span>Fig. 0 — Forecast</span><span>09:00 · Depot opening</span></p>
        <h2 id={`${id}-title`} className={styles.title}>{conditions.title}</h2>
        <p className={styles.note}>Same for everyone on <time dateTime={date}>{date}</time> (UTC).</p>
      </div>
      <div className={styles.columns}>
        <div>
          <h3 id={`${id}-windows`} className={styles.heading}>Shift windows</h3>
          <ForecastTimeline lanes={forecastLanes(conditions)} labelledBy={`${id}-windows`} />
        </div>
        <div>
          <h3 id={`${id}-facts`} className={styles.heading}>Today&apos;s facts</h3>
          <ol className={styles.facts} role="list" aria-labelledby={`${id}-facts`}>
            {factsWithoutTitle(facts, conditions.title).map((fact, i) => <li key={i}>{fact}</li>)}
          </ol>
        </div>
      </div>
    </div>
    {children && <div className={styles.footer}>{children}</div>}
  </section>;
}
