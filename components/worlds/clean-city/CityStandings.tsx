"use client";

import { useId, useState, useSyncExternalStore } from "react";
import { utcDate, watchUtcDate } from "../../../lib/worlds/board";
import { CLEAN_CITY, CLEAN_CITY_FILING_OPEN, contestFor, contestKey, type Contest } from "../../../lib/worlds/catalog";
import CityBoard, { formatInteger } from "./CityBoard";
import { isCityContest, personalBest, readStoredText, type PersonalBest, type ShiftScore } from "./personalBest";
import styles from "./CityStandings.module.css";

const today = () => utcDate(new Date());
const noDate = () => undefined;
const noWatch = () => () => {};
const notRead = () => undefined;
const readBrowser = () => readStoredText();

/** Another tab can finish a shift, and a page restored from the back/forward cache missed those events. */
function watchStorage(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener("pageshow", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("pageshow", onChange);
  };
}

const plural = (count: number, one: string) => `${formatInteger(count)} ${count === 1 ? one : `${one}s`}`;

/** How a finished shift compares with the best it was just measured against. */
const against = (shift: ShiftScore, best: ShiftScore) =>
  shift.score === best.score ? "This shift reached it." : `This shift came in ${formatInteger(best.score - shift.score)} below it.`;

function LocalBest({ saved, shift }: { saved: PersonalBest; shift?: ShiftScore }) {
  if (shift && saved.status === "unread") return <p className={styles.note}>Checking this browser’s best score…</p>;
  // A finished shift is stored before it is shown. If it can't be read back, whatever is stored isn't the best.
  if (shift && (saved.status !== "ready" || saved.best.score < shift.score)) {
    return <p className={styles.note}>This browser couldn’t save this shift’s score, so your best isn’t shown.</p>;
  }
  if (saved.status === "blocked") return <p className={styles.note}>This browser is blocking site storage, so your best score can’t be kept.</p>;
  if (saved.status === "damaged") return <p className={styles.note}>The best score saved in this browser can’t be read. Your next finished shift replaces it.</p>;
  // Also what the server renders, so it must be true before this browser's storage has been read.
  if (saved.status !== "ready") return <p className={styles.note}>Finish a shift and your best score for the UTC day is kept here, in this browser.</p>;
  const { best } = saved;
  return <>
    <p className={styles.best}>
      <span className={styles.label}>{`Your best ${CLEAN_CITY.scoreLabel}`}</span>
      <strong className={styles.score}>{formatInteger(best.score)}</strong>
      <span className={styles.counts}>{`${plural(best.handoffs, "handoff")} · ${formatInteger(best.binned)} binned`}</span>
    </p>
    <p className={styles.note}>{shift && `${against(shift, best)} `}{CLEAN_CITY_FILING_OPEN ? "Saved in this browser." : "Saved in this browser only, not in the public rankings."}</p>
  </>;
}

export function CityStandingsView({ contest, saved, shift, boardVersion = 0 }: {
  /** Undefined until the browser's UTC date is known. */
  contest?: Contest;
  saved: PersonalBest;
  shift?: ShiftScore;
  boardVersion?: number;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return <section className={styles.standings}>
    <header className={styles.header}>
      <h3 className={styles.title}>City board</h3>
      {contest && <time className={styles.date} dateTime={contest.date}>{`${contest.date} UTC`}</time>}
    </header>
    <div className={styles.body}>
      <div className={styles.local}><LocalBest saved={saved} shift={shift} /></div>
      {contest && <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        Public rankings <span aria-hidden="true">{open ? "−" : "+"}</span>
      </button>}
    </div>
    <div id={panelId} className={styles.panel} hidden={!open}>
      {open && contest && <CityBoard key={boardVersion} date={contest.date} compact cacheBust={boardVersion > 0} />}
    </div>
  </section>;
}

/**
 * This browser's best shift for one UTC day, with the public City board behind a button. The board is requested
 * only when somebody asks for it. With `contest` the day is a shift's frozen one; without it, the day follows the
 * UTC date.
 */
export default function CityStandings({ contest: frozen, shift, boardVersion }: { contest?: Contest; shift?: ShiftScore; boardVersion?: number }) {
  const date = useSyncExternalStore(frozen ? noWatch : watchUtcDate, frozen ? noDate : today, noDate);
  const stored = useSyncExternalStore(watchStorage, readBrowser, notRead);
  const contest = frozen ?? (date === undefined ? undefined : contestFor(CLEAN_CITY, date));
  // CityBoard takes a date, not a full contest. Never silently substitute its rules for a different game.
  if (contest && !isCityContest(contest)) return null;

  // Each UTC day starts closed, even if the clock moves back to a previously opened day.
  return <CityStandingsView
    key={contest && contestKey(contest)}
    contest={contest}
    saved={personalBest(stored, contest)}
    shift={shift}
    boardVersion={boardVersion}
  />;
}
