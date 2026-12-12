import { HOURS, type Lane } from "./ForecastModel";
import styles from "./ForecastPanel.module.css";

/** One row per lane. Each row reads as text ("Rush 11:20–12:35", "No rain"); the bars show it visually.
 * Only the board's hours are printed on the track; rush and rain times are in the fact lines. */
export function ForecastTimeline({ lanes, labelledBy }: { lanes: Lane[]; labelledBy?: string }) {
  return <div>
    <ol className={styles.lanes} role="list" aria-labelledby={labelledBy}>
      {lanes.map(l => <li key={l.id} className={styles.lane} data-lane={l.id} data-empty={!l.segments.length || undefined}>
        <span className={styles.srOnly}>{l.text}</span>
        <span className={styles.laneName} aria-hidden>{l.name}</span>
        <span className={styles.laneBody} aria-hidden>
          {l.segments.length && l.detail ? <span className={styles.laneDetail}>{l.detail}</span> : null}
          <span className={styles.laneTrack}>
            {l.segments.length ? l.segments.map(s => <i key={s.start} style={{ left: `${s.left}%`, width: `${s.width}%` }} />) : l.detail}
          </span>
        </span>
      </li>)}
    </ol>
    <div className={styles.hours} aria-hidden>{HOURS.map(h => <span key={h}>{h}</span>)}</div>
  </div>;
}
