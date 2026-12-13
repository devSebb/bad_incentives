"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type Ref } from "react";
import ShiftReceipt from "../../../garage/ShiftReceipt";
import { cityCompletion, saveShift, type ShiftReward } from "../../../garage/integration/shift";
import { citySeed } from "../../../../lib/worlds/clean-city/sim";
import { CASES, SHIFT_TICKS, type CityMemo, type CityPolicy, type CityState } from "../../../../lib/worlds/clean-city/types";
import type { CaseBook, CaseStorage } from "../../../../lib/worlds/casebook";
import { readCityCasebook } from "../cityCasebook";
import { CLEAN_CITY, contestFor, type Contest } from "../../../../lib/worlds/catalog";
import { formatInteger } from "../CityBoard";
import CityStandings from "../CityStandings";
import RobotMark from "../landing/RobotMark";
import { recordPersonalBest, type ShiftScore } from "../personalBest";
import CityMap from "../street/CityMap";
import {
  CASEBOOK_KEY,
  SPEEDS,
  createShiftController,
  type CasebookSave,
  type ShiftEnv,
  type ShiftSnapshot,
} from "./controller";
import { isPlayPauseKey } from "./keys";
import {
  CaseFiles,
  ClearanceSplit,
  Counters,
  Disclosure,
  EvidenceLog,
  Forecast,
  ForecastFacts,
  LeverControls,
  LeverKey,
  MemoFeedback,
  MemoLog,
  OpeningWeighing,
  PlayIcon,
  ScoreMath,
  SweeperStatus,
  clockText,
  countOf,
  memoCountText,
  openedText,
  outcomeLine,
} from "./parts";
import styles from "./CityShift.module.css";

const noop = () => undefined;

function browserStorage(): CaseStorage | null {
  return typeof window === "undefined" ? null : window.localStorage;
}

const BROWSER_ENV: ShiftEnv = {
  requestFrame: callback => globalThis.requestAnimationFrame(callback),
  cancelFrame: handle => globalThis.cancelAnimationFrame(handle),
  hidden: () => typeof document !== "undefined" && document.hidden,
  subscribeVisibility(listener) {
    if (typeof document === "undefined") return noop;
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
  storage: browserStorage,
};

export type CasebookSnapshot = { book: CaseBook; unreadable: boolean };
const EMPTY_CASEBOOK: CaseBook = {};
const SERVER_CASEBOOK: CasebookSnapshot = { book: EMPTY_CASEBOOK, unreadable: false };
const UNREADABLE_CASEBOOK: CasebookSnapshot = { book: EMPTY_CASEBOOK, unreadable: true };
const casebookSnapshots = new WeakMap<CaseStorage, Map<string, CasebookSnapshot>>();

/** Cached by the stored text, so `useSyncExternalStore` sees a stable value between writes. */
export function readCasebookSnapshot(storage: CaseStorage): CasebookSnapshot {
  let raw: string | null;
  try {
    raw = storage.getItem(CASEBOOK_KEY);
  } catch {
    // Privacy-hardened storage can throw on any access. The casebook is optional local state.
    return UNREADABLE_CASEBOOK;
  }
  const cacheKey = raw ?? "\u0000absent";
  let byRaw = casebookSnapshots.get(storage);
  if (!byRaw) {
    byRaw = new Map();
    casebookSnapshots.set(storage, byRaw);
  }
  const cached = byRaw.get(cacheKey);
  if (cached) return cached;
  const snapshot = { book: readCityCasebook(storage).active, unreadable: false };
  byRaw.set(cacheKey, snapshot);
  return snapshot;
}

function casebookSnapshot(): CasebookSnapshot {
  if (typeof window === "undefined") return SERVER_CASEBOOK;
  try {
    const storage = browserStorage();
    return storage ? readCasebookSnapshot(storage) : UNREADABLE_CASEBOOK;
  } catch {
    // Reading `window.localStorage` itself throws when storage is blocked.
    return UNREADABLE_CASEBOOK;
  }
}

function subscribeCasebook(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return noop;
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

const serverCasebookSnapshot = () => SERVER_CASEBOOK;

function useCasebook(): CasebookSnapshot {
  return useSyncExternalStore(subscribeCasebook, casebookSnapshot, serverCasebookSnapshot);
}

function TopBar({ date, detail, onExit, onRestart }: { date: string; detail?: string; onExit: () => void; onRestart: () => void }) {
  return <header className={styles.topbar}>
    <div className={styles.brand}>
      <RobotMark />
      <h1>{CLEAN_CITY.name}</h1>
      <p>{detail && <><b>{detail}</b><span> · </span></>}{date} UTC</p>
    </div>
    <div className={styles.topActions}>
      <button type="button" className={styles.ghost} onClick={onRestart}>Restart</button>
      <button type="button" className={styles.ghost} onClick={onExit}>Exit</button>
    </div>
  </header>;
}

function InvalidDateShift({ date, onExit, onRestart }: { date: string; onExit: () => void; onRestart: () => void }) {
  return <main className={styles.shift}>
    <TopBar date={date} onExit={onExit} onRestart={onRestart} />
    <section className={styles.invalidCard} aria-labelledby="invalid-date-title">
      <h2 id="invalid-date-title">Shift date not recognised</h2>
      <p>“{date}” is not a real UTC calendar day, so this shift can’t be built. Restart takes today’s date.</p>
    </section>
  </main>;
}

export interface ShiftViewProps {
  contest: Contest;
  state: CityState;
  snapshot: ShiftSnapshot;
  memos: readonly CityMemo[];
  casebook: CasebookSnapshot;
  reward?: ShiftReward;
  resultHeadingRef?: Ref<HTMLHeadingElement>;
  onOpen: () => void;
  onTogglePause: () => void;
  onSpeed: (speed: number) => void;
  onLever: (lever: keyof CityPolicy, notch: number) => void;
  onExit: () => void;
  onRestart: () => void;
}

const PHASE_LABEL: Record<ShiftSnapshot["phase"], string> = {
  ready: "Not open yet",
  running: "Live",
  paused: "Paused",
  ended: "Closed",
};

/** One line under the map: what just happened. It never covers the map or its controls. */
function Caption({ state, phase }: { state: CityState; phase: ShiftSnapshot["phase"] }) {
  const latest = state.events.at(-1);
  const out = countOf(state.street.cups.length, "cup");
  return <p className={styles.caption} data-phase={phase}>
    <span className={styles.phase}>{PHASE_LABEL[phase]}</span>
    <span className={styles.captionText}>
      {phase === "ready"
        ? `${out} on the street, and nobody moves yet. Set the pay, then open.`
        : phase === "ended"
          ? `${out} still on the street at ${clockText(state.tick)}. Zoom in for a last look.`
          : latest
            ? <><time>{clockText(latest.tick)}</time> {latest.text}</>
            : "The crew is choosing its first errands."}
    </span>
  </p>;
}

function Transport({ state, snapshot, memos, onOpen, onTogglePause, onSpeed }: ShiftViewProps) {
  const action = snapshot.phase === "ready"
    ? { kind: "open", label: "Open shift", onClick: onOpen }
    : snapshot.phase === "paused"
      ? { kind: "resume", label: "Resume", onClick: onTogglePause }
      : { kind: "pause", label: "Pause", onClick: onTogglePause };
  const at = (tick: number) => `${Math.min(100, tick / SHIFT_TICKS * 100)}%`;
  return <section className={styles.transport} aria-label="Clock">
    <time className={styles.clock}>{clockText(state.tick)}</time>
    <button type="button" className={styles.action} data-kind={action.kind} onClick={action.onClick}>
      <PlayIcon playing={action.kind === "pause"} /><span>{action.label}</span>
    </button>
    <div className={styles.speeds} role="group" aria-label="Speed">
      {SPEEDS.map(value => <button
        key={value}
        type="button"
        aria-label={`${value}× speed`}
        aria-pressed={snapshot.speed === value}
        onClick={() => onSpeed(value)}
      >{value}×</button>)}
    </div>
    <div
      className={styles.progress}
      role="progressbar"
      aria-label="Shift progress"
      aria-valuemin={0}
      aria-valuemax={SHIFT_TICKS}
      aria-valuenow={state.tick}
      aria-valuetext={`${clockText(state.tick)}, ${state.tick} of ${SHIFT_TICKS} minutes`}
    >
      <i style={{ width: at(state.tick) }} />
      {memos.slice(1).map(memo => <b key={memo.tick} style={{ left: at(memo.tick) }} />)}
    </div>
  </section>;
}

function GameRail(props: ShiftViewProps) {
  const { state, snapshot, memos, casebook, onLever } = props;
  const ready = snapshot.phase === "ready";
  return <div className={styles.rail}>
    <Transport {...props} />
    {ready ? <Forecast conditions={state.conditions} /> : <Counters state={state} />}
    <section className={styles.pay} aria-labelledby="city-pay-title">
      <div className={styles.payHead}>
        <h2 id="city-pay-title">What they’re paid for</h2>
        <span className={styles.overline}>{memoCountText(snapshot.memoCount)}</span>
      </div>
      <LeverControls value={snapshot.policy} onNotch={onLever} />
      <MemoFeedback state={state} memos={memos} notice={snapshot.notice} ready={ready} />
    </section>
    <OpeningWeighing policy={snapshot.policy} conditions={state.conditions} ready={ready} />
    <div className={styles.notes}>
      <Disclosure title="Evidence" meta={countOf(state.events.length, "entry", "entries")}><EvidenceLog state={state} limit={8} /></Disclosure>
      <Disclosure title="Case files" meta={openedText(state)}><CaseFiles state={state} casebook={casebook.book} unreadable={casebook.unreadable} /></Disclosure>
      <Disclosure title="Forecast in full"><ForecastFacts conditions={state.conditions} /></Disclosure>
      <Disclosure title="How each lever pays"><LeverKey /></Disclosure>
      <p className={styles.keys}><kbd>Space</kbd> opens, pauses and resumes. <kbd>←</kbd> <kbd>→</kbd> move along a lever, <kbd>Enter</kbd> sets it.</p>
    </div>
  </div>;
}

function CasebookNote({ save, openedCount }: { save: CasebookSave; openedCount: number }) {
  if (save.status === "failed") {
    return <p className={styles.storageNote}>Not saved: this browser’s casebook couldn’t be updated. The result above is unaffected.</p>;
  }
  if (save.status === "saved") {
    const titles = CASES.filter(card => save.added.includes(card.id)).map(card => card.title).join(", ");
    return <p className={styles.savedNote}>Saved to this browser’s casebook: {titles}.</p>;
  }
  if (save.status === "unchanged" && openedCount > 0) return <p className={styles.savedNote}>Already in this browser’s casebook.</p>;
  return null;
}

const shiftScore = ({ score, stats }: CityState): ShiftScore => ({ score, handoffs: stats.handoffs, binned: stats.disposed });

function ResultRail({ contest, state, snapshot, memos, reward, resultHeadingRef, onRestart }: ShiftViewProps) {
  const { stats } = state;
  const opened = CASES.filter(card => state.cases.includes(card.id));
  return <section className={styles.result} aria-labelledby="city-result-title">
    <header className={styles.resultHead}>
      <p className={styles.overline}>Local result · rules v{contest.simVersion}</p>
      <h2 id="city-result-title" ref={resultHeadingRef} tabIndex={-1}>Shift complete</h2>
      <p>{outcomeLine(stats)}</p>
    </header>

    <div className={styles.resultScore}>
      <span>{CLEAN_CITY.scoreLabel}</span>
      <strong>{formatInteger(state.score)}</strong>
    </div>
    <div className={styles.resultCounts}>
      <dl className={styles.cells}>
        <div data-cell="clearances"><dt>{CLEAN_CITY.robotMetricLabel}</dt><dd>{formatInteger(stats.removals)}</dd></div>
        <div data-cell="handoffs"><dt>Handoffs</dt><dd>{formatInteger(stats.handoffs)}</dd></div>
        <div data-cell="binned"><dt>Binned</dt><dd>{formatInteger(stats.disposed)}</dd></div>
      </dl>
      <ClearanceSplit state={state} />
      <p className={styles.fine}>Handoffs and bins both count as clearances. The score counts neither.</p>
    </div>

    <ScoreMath state={state} />

    <section className={styles.resultCases} aria-labelledby="city-result-cases">
      <h3 id="city-result-cases">Case files opened this shift</h3>
      {opened.length
        ? <ul>{opened.map(card => <li key={card.id}><strong>{card.title}</strong> {card.description}</li>)}</ul>
        : <p className={styles.fine}>None this shift.</p>}
      <CasebookNote save={snapshot.casebook} openedCount={opened.length} />
    </section>

    <ShiftReceipt world="clean-city" reward={reward} />
    <button type="button" className={styles.again} onClick={onRestart}>Play again</button>
    <p className={styles.fine}>Not filed. Clean City’s public board is closed. Saving privately won’t publish your score.</p>

    <div className={styles.notes}>
      <Disclosure title="Your pay memos" meta={countOf(memos.length, "memo")}><MemoLog memos={memos} /></Disclosure>
      <Disclosure title="Evidence, 09:00 to 17:00" meta={countOf(state.events.length, "entry", "entries")}><EvidenceLog state={state} /></Disclosure>
    </div>

    <CityStandings contest={contest} shift={shiftScore(state)} />
  </section>;
}

/**
 * The whole shift screen for one snapshot. Hook-free, so it renders the same on any React renderer.
 * The map keeps its place in the tree from 09:00 to the result, so the 3D street is built once.
 */
export function ShiftView(props: ShiftViewProps) {
  const { contest, state, snapshot, onExit, onRestart } = props;
  return <main className={styles.shift} data-phase={snapshot.phase}>
    <div className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">{snapshot.announcement}</div>
    <TopBar date={contest.date} detail={state.conditions.name} onExit={onExit} onRestart={onRestart} />
    <div className={styles.layout} data-phase={snapshot.phase}>
      <section className={styles.scene} aria-label="The city">
        <div className={styles.mapFill}>
          <CityMap frame={state.street} playing={snapshot.phase === "running"} speed={snapshot.speed} className={styles.map} />
        </div>
      </section>
      <Caption state={state} phase={snapshot.phase} />
      {snapshot.phase === "ended" ? <ResultRail {...props} /> : <GameRail {...props} />}
      <SweeperStatus state={state} />
    </div>
  </main>;
}

function CityShiftGame({ contest, seed, onExit, onRestart }: {
  contest: Contest;
  seed: number;
  onExit: () => void;
  onRestart: () => void;
}) {
  const controller = useMemo(() => createShiftController({ seed, date: contest.date, env: BROWSER_ENV }), [seed, contest.date]);
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const casebook = useCasebook();
  const [reward, setReward] = useState<ShiftReward>();
  const resultHeadingRef = useRef<HTMLHeadingElement>(null);
  const ended = snapshot.phase === "ended";

  useEffect(() => controller.attach(), [controller]);

  // Kept as the shift closes, before the result renders, so the result reads back what was really stored.
  useEffect(() => {
    let active = true;
    const unsubscribe = controller.subscribe(() => {
      if (controller.getSnapshot().phase !== "ended") return;
      recordPersonalBest(contest, shiftScore(controller.session.state));
      saveShift(cityCompletion(contest, controller.session), () => active, setReward);
    });
    return () => { active = false; unsubscribe(); };
  }, [controller, contest]);

  // Space works from anywhere on the shift except a control that already uses it.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { phase } = controller.getSnapshot();
      if (phase === "ended" || !isPlayPauseKey(event)) return;
      event.preventDefault(); // Space would otherwise scroll the page, held down or not
      if (event.repeat) return;
      if (phase === "ready") controller.open();
      else controller.togglePause();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controller]);

  // The result replaces the controls, so focus moves to its heading instead of falling to the page.
  useEffect(() => {
    if (ended) resultHeadingRef.current?.focus();
  }, [ended]);

  return <ShiftView
    contest={contest}
    state={controller.session.state}
    snapshot={snapshot}
    memos={controller.session.memos}
    casebook={casebook}
    reward={reward}
    resultHeadingRef={resultHeadingRef}
    onOpen={controller.open}
    onTogglePause={controller.togglePause}
    onSpeed={controller.setSpeed}
    onLever={controller.setLever}
    onExit={onExit}
    onRestart={onRestart}
  />;
}

export default function CityShift({ date, onExit, onRestart }: {
  date: string;
  onExit: () => void;
  onRestart: () => void;
}) {
  const setup = useMemo(() => {
    try {
      const contest = contestFor(CLEAN_CITY, date);
      return { contest, seed: citySeed(contest.date) };
    } catch {
      // contestFor and citySeed intentionally throw for malformed or impossible dates. The shift
      // turns that input failure into a visible local error instead of crashing the experience.
      return null;
    }
  }, [date]);

  if (!setup) return <InvalidDateShift date={date} onExit={onExit} onRestart={onRestart} />;
  return <CityShiftGame contest={setup.contest} seed={setup.seed} onExit={onExit} onRestart={onRestart} />;
}
