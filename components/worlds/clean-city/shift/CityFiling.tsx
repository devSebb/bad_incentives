"use client";

import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { getPlayerId, type Filing } from "../../../hud/player";
import { CLEAN_CITY_FILING_OPEN, sameContest, type Contest } from "../../../../lib/worlds/catalog";
import type { CityMemo } from "../../../../lib/worlds/clean-city/types";
import { submitFiling } from "../../depot/filing";
import { NAME_NEEDED, NETWORK_ERROR, NICKNAME_MAX, filingOutcome, formatInteger, type FilingOutcome } from "./CityFiling.helpers";
import styles from "./CityFiling.module.css";

type Shift = { contest: Contest; memos: readonly CityMemo[]; score: number };
type CityFilingProps = Shift & { onFiled?: () => void };

type Phase = { kind: "idle"; reopened?: boolean } | { kind: "pending" } | { kind: "skipped" } | FilingOutcome;
const IDLE: Phase = { kind: "idle" };
const PENDING: Phase = { kind: "pending" };
const SKIPPED: Phase = { kind: "skipped" };

function statusText(phase: Phase, date: string) {
  switch (phase.kind) {
    case "pending": return "Filing this shift…";
    case "filed": return `Filed. This shift is on the Clean City board for ${date} UTC, ranked #${phase.rank}.`;
    case "error": return phase.message;
    case "skipped": return "Not filed. Your results stay on this page.";
    default: return "";
  }
}

/** One result: filed at most once, and only while it is still the result on screen. */
function FilingForm({ contest, memos, score, onFiled }: CityFilingProps) {
  // New results arrive as new props; the form is then idle for them, whatever happened to the last ones.
  const [shift, setShift] = useState<Shift>(() => ({ contest, memos, score }));
  if (!sameContest(shift.contest, contest) || shift.memos !== memos || shift.score !== score) setShift({ contest, memos, score });
  const [record, setRecord] = useState<{ shift: Shift; phase: Phase } | null>(null);
  const phase = record?.shift === shift ? record.phase : IDLE;
  const [nickname, setNickname] = useState("");

  // `generation` changes with every result and on unmount, so a late answer for an earlier one is dropped.
  // `busy` is the synchronous guard: set before the first await, it stops a second press before any re-render.
  const live = useRef({ generation: 0, busy: false });
  useLayoutEffect(() => {
    const current = live.current;
    return () => {
      current.generation += 1;
      current.busy = false;
    };
  }, [shift]);

  const titleId = useId(), inputId = useId(), hintId = useId(), disclosureId = useId();
  const pending = phase.kind === "pending", filed = phase.kind === "filed";

  async function file(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const current = live.current;
    if (current.busy) return;
    const name = nickname.trim();
    if (!name) {
      setRecord({ shift, phase: { kind: "error", message: NAME_NEEDED } });
      return;
    }
    current.busy = true;
    const generation = current.generation;
    const isCurrentShift = () => current.generation === generation;
    setRecord({ shift, phase: PENDING });
    let filing: Filing;
    try {
      filing = await submitFiling(shift.contest, name, shift.memos, getPlayerId(), isCurrentShift);
    } catch {
      filing = { error: NETWORK_ERROR };
    }
    if (!isCurrentShift()) return;
    const outcome = filingOutcome(shift.contest, shift.score, filing);
    // A filed shift keeps the guard set: these results never file twice.
    current.busy = outcome.kind === "filed";
    setRecord({ shift, phase: outcome });
    if (outcome.kind === "filed") onFiled?.();
  }

  return <section className={styles.filing} aria-labelledby={titleId}>
    <header className={styles.header}>
      <h3 id={titleId} className={styles.title}>File this shift</h3>
      <time className={styles.date} dateTime={contest.date}>{`${contest.date} UTC`}</time>
    </header>
    <p className={styles.result}>
      <span className={styles.label}>City score</span>
      <strong className={styles.score}>{formatInteger(score)}</strong>
    </p>
    {phase.kind === "skipped"
      ? <button type="button" className={styles.secondary} autoFocus onClick={() => setRecord({ shift, phase: { kind: "idle", reopened: true } })}>
        File it after all
      </button>
      : <form className={styles.form} aria-labelledby={titleId} aria-describedby={disclosureId} noValidate onSubmit={event => void file(event)}>
        <p id={disclosureId} className={styles.disclosure}>
          {`Filing puts your nickname and this shift on the public Clean City board for ${contest.date} UTC: its City score, ward clearances and cases found. `}
          Your final policy stays hidden while filing for that day is open, and is shown after it closes.
          Future weekly boards may group this browser’s scores under your latest nickname that week.
        </p>
        <fieldset className={styles.fields} disabled={filed}>
          <label htmlFor={inputId} className={styles.fieldLabel}>Nickname</label>
          <input
            id={inputId}
            name="nickname"
            type="text"
            className={styles.input}
            value={nickname}
            onChange={event => setNickname(event.target.value)}
            maxLength={NICKNAME_MAX}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="send"
            required
            readOnly={pending}
            autoFocus={phase.kind === "idle" && phase.reopened}
            aria-describedby={hintId}
          />
          <p id={hintId} className={styles.hint}>{`Up to ${NICKNAME_MAX} letters, numbers and simple punctuation.`}</p>
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={pending || filed} aria-busy={pending} aria-describedby={disclosureId}>
              File this shift
            </button>
            {!filed && <button type="button" className={styles.secondary} disabled={pending} onClick={() => setRecord({ shift, phase: SKIPPED })}>
              Not now
            </button>}
          </div>
        </fieldset>
      </form>}
    <p role="status" aria-live="polite" className={styles.status} data-tone={phase.kind}>{statusText(phase, contest.date)}</p>
  </section>;
}

/**
 * Names a finished Clean City shift on the public board, on an explicit press only. Closed until the catalog opens
 * Clean City filing: until then nothing renders, nothing is read and nothing is sent.
 */
export function CityFiling(props: CityFilingProps) {
  if (!CLEAN_CITY_FILING_OPEN) return null;
  return <FilingForm {...props} />;
}
