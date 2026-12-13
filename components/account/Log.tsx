import { useEffect, useId, useRef } from "react";
import type { HistoryItem, Profile } from "../../lib/account/types";
import { LOOPHOLES } from "../../lib/sim/types";
import { DEPOT, RELEASED_WORLDS } from "../../lib/worlds/catalog";
import { CASES } from "../../lib/worlds/clean-city/types";
import type { Session, SessionView } from "./session";
import { Failure } from "./fields";
import styles from "./Account.module.css";

export const PAGE = 20;

const names: Record<string, Map<string, string>> = {
  depot: new Map(LOOPHOLES.map(entry => [entry.id, entry.name])),
  "clean-city": new Map(CASES.map(entry => [entry.id, entry.title])),
};

export function scoreText({ contest, score }: Pick<HistoryItem, "contest" | "score">) {
  const digits = Math.abs(Math.round(score)).toLocaleString("en-US");
  return `${Math.round(score) < 0 ? "−" : ""}${contest.world === DEPOT.id ? "$" : ""}${digits}`;
}

function savedText(savedAt: string) {
  const at = new Date(savedAt);
  return Number.isNaN(at.getTime()) ? null : at.toISOString().slice(0, 10);
}

function Row({ item }: { item: HistoryItem }) {
  const { contest, ranked, firstFiled, savedAt } = item;
  const world = RELEASED_WORLDS.find(entry => entry.id === contest.world);
  // An older shift can hold a case this build no longer names.
  const cases = item.cases.flatMap(id => names[contest.world]?.get(id) ?? []);
  const saved = savedText(savedAt);
  return (
    <>
      <tr>
        <th scope="row" rowSpan={cases.length ? 2 : 1}><time dateTime={contest.date}>{contest.date}</time></th>
        <td>{world?.name ?? contest.world} <span className={styles.rules}>v{contest.simVersion}</span></td>
        <td className={styles.score}>{scoreText(item)}</td>
        <td><span className={styles.stamp} data-filed={ranked}>{ranked ? firstFiled ? "First filed" : "Filed" : "Private"}</span></td>
        <td className={styles.saved}>{saved ? <time dateTime={savedAt}>{saved}</time> : "—"}</td>
      </tr>
      {cases.length > 0 && <tr className={styles.cases}><td colSpan={4}>{cases.join(" · ")}</td></tr>}
    </>
  );
}

export default function Log({ profile, view, session }: { profile: Profile; view: SessionView; session: Pick<Session, "send"> }) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const { offset, busy } = view;
  const { history, total } = profile;
  const last = offset + history.length;

  // A new page starts at its top. The button that asked for it may have just been switched off.
  const shown = useRef(offset);
  useEffect(() => {
    if (shown.current !== offset) heading.current?.focus();
    shown.current = offset;
  }, [offset]);

  const turn = (to: number) => void session.send({ action: "history", offset: to });
  return (
    <section className={styles.log} aria-labelledby={id}>
      <h2 id={id} ref={heading} tabIndex={-1}>Shift log</h2>
      <p className={styles.note}>
        Only you can see this log. <strong>Filed</strong> means a confirmed public submission. Saving as <strong>Private</strong> doesn’t publish a score.
      </p>
      {total === 0 ? (
        <p className={styles.empty}>No shifts yet. Finish one in either world, then choose <strong>Save privately</strong>.</p>
      ) : (
        <table aria-labelledby={id} aria-busy={busy === "history"}>
          <thead>
            <tr>
              <th scope="col">UTC day</th><th scope="col">World</th><th scope="col" className={styles.score}>Score</th>
              <th scope="col">Record</th><th scope="col" className={styles.saved}>Saved</th>
            </tr>
          </thead>
          <tbody>{history.map((item, i) => <Row key={offset + i} item={item} />)}</tbody>
        </table>
      )}
      <Failure view={view} act="history" />
      {total > PAGE && (
        <nav className={styles.pages} aria-label="Shift log pages">
          <button type="button" disabled={offset === 0} aria-disabled={busy !== null} onClick={() => turn(Math.max(0, offset - PAGE))}>
            <span aria-hidden="true">←</span> Newer
          </button>
          <p aria-live="polite">{busy === "history" ? "Loading…" : `${history.length ? offset + 1 : offset}–${last} of ${total}`}</p>
          <button type="button" disabled={last >= total || !history.length} aria-disabled={busy !== null} onClick={() => turn(offset + PAGE)}>
            Older <span aria-hidden="true">→</span>
          </button>
        </nav>
      )}
    </section>
  );
}
