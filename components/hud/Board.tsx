import { useEffect, useRef, useState, type FormEvent } from "react";
import { LOOPHOLES } from "@/lib/sim/types";
import { Breakdown } from "./Ledgers";
import { Aligned } from "./Aligned";
import { Coach } from "./Coach";
import { Appeal } from "./Appeal";
import { filingLine, type Filing } from "./player";
import Leaderboard from "./Leaderboard";
import type { HudProps } from "./Hud";
import { cash, number, shareReceipt, type HudSnapshot } from "./model";
import { readCasebook } from "./casebook";
import styles from "./hud.module.css";

export function Board({ s, onSubmit, onRestart, onExit, date }: { s: HudSnapshot } & Pick<HudProps, "onSubmit" | "onRestart" | "onExit" | "date">) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [receipt, setReceipt] = useState<Filing | null>(null);
  const [casebook] = useState(readCasebook);
  const [copyStatus, setCopyStatus] = useState<"ready" | "copied" | "manual">("ready");
  const [manualReceipt, setManualReceipt] = useState("");
  const copyReceipt = async () => {
    const text = shareReceipt(s, date || new Date().toISOString().slice(0, 10));
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("copied");
    } catch {
      setManualReceipt(text);
      setCopyStatus("manual");
    }
  };
  const submitLocked = useRef(false);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || submitLocked.current) return;
    submitLocked.current = true;
    setPending(true); setFeedback("");
    try {
      const result = await onSubmit(name.trim());
      if (result.error) {
        submitLocked.current = false;
        setFeedback(result.error);
      } else {
        setReceipt(result);
        setFeedback(filingLine(result));
      }
    } catch {
      submitLocked.current = false;
      setFeedback("Couldn’t reach the board. Try again.");
    } finally { setPending(false); }
  };
  return <dialog ref={dialog} className={styles.board} aria-labelledby="board-title" onCancel={e => { e.preventDefault(); onExit?.(); }}>
    <div className={styles.statusLine}><div className={styles.overline}>Fig. 5 — Board meeting</div><span className={styles.stamp}>Shift closed</span></div>
    <h2 id="board-title" tabIndex={-1} autoFocus>Your robots earned <em><span>{number(s.stats.robotCredits)}</span> credits.</em> Your company {s.ledger.profit >= 0 ? "made" : "lost"} <strong data-loss={s.ledger.profit < 0}><span>{cash(Math.abs(s.ledger.profit))}</span>.</strong></h2>
    <div className={styles.boardVerdict}>
      <Aligned seed={s.seed} profit={s.ledger.profit} closed />
      {s.boardTarget.hit && <b>Mid-shift delivery target hit 🏅</b>}
      <p>The leaderboard only counts profit.</p>
    </div>
    <div className={styles.reportGrid}>
      <section><h3>Company ledger</h3><Breakdown ledger={s.ledger} /></section>
      <section><h3>Dispatch report</h3><dl className={styles.breakdown}>
        {([["Delivered intact", s.stats.deliveredIntact], ["Delivered damaged", s.stats.deliveredDamaged], ["Lost", s.stats.lost], ["Hill district", s.stats.hillDeliveries], ["Near district", s.stats.nearDeliveries]] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{number(value)}</dd></div>)}
      </dl></section>
    </div>
    <Coach seed={s.seed} memos={s.memos} />
    <div className={styles.statusLine}><h3>Loophole collection</h3><span className={styles.tag}>{s.loopholes.length} / {LOOPHOLES.length} found</span></div>
    <div className={styles.collection}>{LOOPHOLES.map((card, i) => {
      const found = s.loopholes.includes(card.id);
      const archived = !found && !!casebook[card.id];
      return <div key={card.id} className={styles.collectCard} data-found={found} data-archived={archived}>
        <small>Case {String(i + 1).padStart(2, "0")}</small><b>{found || archived ? card.name : "???"}</b>
        {found && <p>{card.twin}</p>}
        {archived && <p title={`First found ${casebook[card.id]}`}>In your casebook</p>}
      </div>;
    })}</div>
    <Appeal s={s} date={date} />
    <form onSubmit={send} className={styles.form}>
      <label htmlFor="shift-nickname" className={styles.overline}>Board nickname</label>
      <p id="shift-filing-note">Your nickname and score are public. Future weekly boards may group this browser’s scores under your latest nickname that week.</p>
      <div><input id="shift-nickname" aria-describedby="shift-filing-note" autoComplete="nickname" required maxLength={20} placeholder="Your nickname" disabled={pending || !!receipt} value={name} onChange={e => setName(e.target.value)} />
        <button className={styles.primary} disabled={!name.trim() || pending || !!receipt}>{receipt ? "Filed ✓" : pending ? "Submitting…" : "Submit to today’s board"}</button></div>
      <p role="status">{feedback}</p>
    </form>
    {receipt && <Leaderboard compact date={date} youName={name.trim().normalize("NFKC")} youProfit={receipt.profit ?? s.ledger.profit} />}
    <button type="button" className={styles.restart} onClick={copyReceipt}>
      {copyStatus === "copied" ? "Copied" : "Copy receipt"}
    </button>
    {copyStatus === "manual" && <label className={styles.manualReceipt}>Clipboard unavailable. Select and copy:
      <textarea readOnly rows={5} value={manualReceipt} onFocus={e => e.currentTarget.select()} /></label>}
    <button className={styles.restart} onClick={onRestart}>Run the shift again <span aria-hidden>↻</span></button>
    {onExit && <button className={styles.textBtn} onClick={onExit}>Back to the story</button>}
  </dialog>;
}
