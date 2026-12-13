"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ShiftReward } from "../garage/integration/shift";
import { palette } from "@/lib/design";
import { LEVERS, LOOPHOLES, SHIFT_TICKS, type Incentives, type SimEventKind, type SimState } from "@/lib/sim/types";
import { Board } from "./Board";
import { BoardNotice } from "./BoardNotice";
import { Console } from "./Console";
import { Discovery } from "./Discovery";
import { recordCases } from "./casebook";
import { Ledgers } from "./Ledgers";
import type { Filing } from "./player";
import { canIssuePolicy, cash, clock, MEMO_LIMIT, policyKey, snapshot, type HudSnapshot } from "./model";
import { HOURS, trackBands } from "./ForecastModel";
import styles from "./hud.module.css";

export interface HudProps {
  getState: () => SimState;
  speed: number;
  paused: boolean;
  onSpeed: (s: number) => void;
  onPause: (p: boolean) => void;
  onMemo: (inc: Incentives) => void;
  onRestart: () => void;
  onExit?: () => void;
  date?: string;
  reward?: ShiftReward;
  onSubmit: (nickname: string) => Promise<Filing>;
}

const dots: Record<SimEventKind, string> = {
  pickup: palette.parcel, delivered: palette.profit, deliveredDamaged: palette.loss, smashed: palette.construction,
  dumped: palette.canalDeep, stranded: palette.loss, charged: palette.charger, memo: palette.ink,
  loophole: palette.reward, rushStart: palette.gambler, rainStart: palette.canalDeep, rainEnd: palette.canalDeep, shiftEnd: palette.ink,
};
const percent = (tick: number) => `${Math.min(100, tick / SHIFT_TICKS * 100)}%`;

function Timeline({ s, speed, paused, onSpeed, onPause }: { s: HudSnapshot } & Pick<HudProps, "speed" | "paused" | "onSpeed" | "onPause">) {
  return <section className={`${styles.card} ${styles.timeline}`} aria-label="Shift timeline">
    <div className={styles.clockBox}><span className={styles.overline}>Fig. 4 — Shift clock</span><time>{clock(s.tick)}</time></div>
    <div className={styles.trackBox}>
      <div className={styles.track}>
        {s.conditions && trackBands(s.conditions).map(b => <i key={b.id} className={styles.band} data-lane={b.id} data-row={b.row}
          style={{ left: `${b.left}%`, width: `${b.width}%` }} title={`${b.name} ${b.label}`}>{b.caption && <span data-align={b.align}>{b.caption}</span>}</i>)}
        <div className={styles.elapsed} style={{ width: percent(s.tick) }} />
        {s.memoTicks.map((t, i) => <i key={`m${i}`} className={styles.memoPin} style={{ left: percent(t) }} title={`Memo ${i + 1} · ${clock(t)}`} />)}
        {Object.entries(s.pins).map(([id, t]) => <i key={id} className={styles.discoveryPin} style={{ left: percent(t) }} title={`${LOOPHOLES.find(l => l.id === id)?.name} · ${clock(t)}`} />)}
        <i className={styles.head} style={{ left: percent(s.tick) }} />
      </div>
      <div className={styles.hours}>{HOURS.map(h => <span key={h}>{h}</span>)}</div>
    </div>
    <div className={styles.transport}><button className={styles.pause} aria-label={paused ? "Resume shift" : "Pause shift"} aria-pressed={paused} onClick={() => onPause(!paused)}>
      <svg width="12" height="14" viewBox="0 0 12 14" fill="currentColor" aria-hidden>{paused ? <path d="M1 1l10 6-10 6z" /> : <path d="M1 1h3.5v12H1zm6.5 0H11v12H7.5z" />}</svg></button>
      <div className={styles.speeds} role="group" aria-label="Simulation speed">{[1, 2, 3].map(v => <button key={v} aria-label={`${v} times speed`} aria-pressed={speed === v} onClick={() => onSpeed(v)}>{v}×</button>)}</div>
    </div>
  </section>;
}

export function Hud({ getState, onMemo, onSubmit, onRestart, onExit, date, reward, ...transport }: HudProps) {
  const [s, setSnapshot] = useState(() => snapshot(getState()));
  const [open, setOpen] = useState<"policy" | "ledger" | null>(null);
  const [caseIndex, setCaseIndex] = useState(0);
  const autoPaused = useRef(false);
  const resumeTimer = useRef(0);
  const discovery = s.loopholes[caseIndex];
  const holdForStamp = useEffectEvent(() => {
    if (s.phase !== "running" || (transport.paused && !autoPaused.current)) return;
    window.clearTimeout(resumeTimer.current);
    autoPaused.current = true;
    transport.onPause(true);
    resumeTimer.current = window.setTimeout(() => {
      if (autoPaused.current) { autoPaused.current = false; transport.onPause(false); }
    }, 1200);
  });
  // Keep the short transport hold independent of the four-second card: early
  // dismissal doesn't shorten it; a chained discovery starts its own hold.
  useEffect(() => { if (discovery) holdForStamp(); }, [discovery]);
  useEffect(() => () => window.clearTimeout(resumeTimer.current), []);
  const saveDiscoveries = useEffectEvent(() => recordCases(s.loopholes, date || new Date().toISOString().slice(0, 10)));
  useEffect(() => {
    if (s.phase !== "attract" && s.loopholes.length) saveDiscoveries();
  }, [s.seed, s.phase, s.loopholes.length, date]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const live = getState();
      setSnapshot(prev => prev.tick === live.tick && prev.phase === live.phase && prev.seed === live.seed && prev.memoTicks.length === live.memos.length && prev.loopholes.length === live.loopholes.length &&
        LEVERS.every(l => prev.incentives[l.id] === live.incentives[l.id]) ? prev : snapshot(live, prev));
    }, 100);
    return () => window.clearInterval(timer);
  }, [getState]);
  if (s.phase === "attract") return null;
  const opening = s.phase === "running" && s.tick === 0;
  const commitPolicy = (inc: Incentives) => {
    const live = getState();
    // Check the live clock/log as a click can occur between two HUD polls.
    if (!canIssuePolicy(live, opening)) return;
    onMemo(inc);
    setSnapshot(prev => snapshot(getState(), prev));
  };
  return <div className={`${styles.root} font-sans tabular-nums`}>
    <header className={styles.brand}><span className={styles.brandMark} aria-hidden>gd<span>.</span></span><div><b>Goal Diggers</b><span className={styles.overline}>Dispatch operations</span></div></header>
    <section className={`${styles.card} ${styles.console}`} data-open={open === "policy"} aria-label="Incentive console">
      <div className={styles.consoleHead}><div className={styles.overline}>Fig. 2 — Incentives</div><h2>Policy console</h2>
        <div className={styles.grille} aria-hidden /></div>
      <Console key={opening ? "opening" : policyKey(s)} active={s.incentives} opening={opening}
        atLimit={s.memoTicks.length >= MEMO_LIMIT} onMemo={commitPolicy} />
    </section>
    <div className={styles.rightRail} data-open={open === "ledger"}>
      <section className={`${styles.card} ${styles.events}`} aria-label="Dispatch events"><div className={styles.statusLine}>
        <div className={styles.overline}>Fig. 1 — Dispatch wire</div><span className={styles.live}>{transport.paused ? "Paused" : "Live"}</span></div>
        <ol>{s.events.length ? s.events.map(e => <li key={e.id} title={e.text}><i style={{ background: dots[e.kind] }} /><time>{clock(e.tick)}</time><span>{e.text}</span></li>) :
          <li><i style={{ background: palette.inkLo }} /><time>09:00</time><span>Listening for fleet activity…</span></li>}</ol>
      </section>
      <Ledgers s={s} />
    </div>
    <div className={styles.mobileTabs}><button aria-expanded={open === "policy"} onClick={() => setOpen(open === "policy" ? null : "policy")}>Policy console <span>{open === "policy" ? "−" : "+"}</span></button>
      <button aria-expanded={open === "ledger"} onClick={() => setOpen(open === "ledger" ? null : "ledger")}>Ledger <span>{cash(s.ledger.profit)}</span></button></div>
    <Timeline s={s} {...transport} onPause={p => { autoPaused.current = false; transport.onPause(p); }} />
    {s.phase === "running" && s.boardTarget.required !== undefined &&
      <BoardNotice key={s.boardTarget.hit === undefined ? "request" : "result"} target={s.boardTarget} />}
    {discovery && <Discovery key={discovery} id={discovery} quote={s.quotes[discovery]} count={caseIndex + 1}
      onDismiss={() => setCaseIndex(i => i + 1)} />}
    {s.phase === "ended" && !discovery && <Board s={s} onSubmit={onSubmit} onRestart={onRestart} onExit={onExit} date={date} reward={reward} />}
  </div>;
}

export default Hud;
