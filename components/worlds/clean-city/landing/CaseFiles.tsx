"use client";

import { useMemo, useSyncExternalStore } from "react";
import { closedCases, readBenchCases, type BenchCasebook } from "./bench";
import styles from "../CityLanding.module.css";

const noopSubscribe = () => () => {};

/**
 * Every case file. `null` means this browser's casebook has not been read yet (the server
 * render and the first client render), so no case is shown as opened or locked until it is.
 */
export function CaseFilesView({ casebook }: { casebook: BenchCasebook | null }) {
  const ready = casebook?.status === "ready";
  const cases = casebook?.status === "ready" ? casebook.cases : closedCases();
  const opened = cases.filter(entry => entry.opened).length;

  return (
    <div className={styles.cases}>
      {ready && <p className={`${styles.mono} ${styles.caseCount}`}>{`${opened} of ${cases.length} opened`}</p>}
      <div className={styles.caseList}>
        {cases.map(entry => {
          const state = !ready ? "unknown" : entry.opened ? "opened" : "locked";
          return (
            <details key={entry.id} className={styles.caseFile} data-state={state}>
              <summary>
                <span className={styles.caseTitle}>{entry.title}</span>
                {entry.opened
                  ? <span className={styles.caseStatus}>Opened <time dateTime={entry.opened}>{entry.opened}</time></span>
                  : state === "locked" && <span className={styles.caseStatus}>Locked</span>}
              </summary>
              <p>{entry.opened ? entry.description : entry.hint}</p>
              {entry.plazaOpened && <p>Plaza rules: <time dateTime={entry.plazaOpened}>{entry.plazaOpened}</time></p>}
            </details>
          );
        })}
      </div>
      <p className={styles.benchCalm}>
        {casebook?.status === "unavailable"
          ? "This browser is blocking site storage, so opened dates can't be shown."
          : "Opened dates are kept in this browser only."}
      </p>
    </div>
  );
}

export default function CaseFiles() {
  // Read on the client only, after hydration, so the first render matches the server markup.
  const mounted = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const casebook = useMemo(() => (mounted ? readBenchCases() : null), [mounted]);
  return <CaseFilesView casebook={casebook} />;
}
