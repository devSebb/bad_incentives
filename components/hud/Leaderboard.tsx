"use client";

import { useEffect, useState } from "react";
import { LEVERS, LOOPHOLES, MAX_NOTCH, type Memo } from "../../lib/sim/types";
import { cash, number } from "./model";
import styles from "./leaderboard.module.css";

type Row = {
  id: string;
  nickname: string;
  profit: number;
  robot_credits: number;
  loopholes: string[];
  memos: Memo[];
  created_at: string;
};
type BoardData = {
  date: string;
  seed: number;
  top: Row[];
  shame: Row[];
  totalRuns: number;
  loopholes: { loophole: string; runs: number }[];
};
type BoardState = { status: "loading" | "error" } | { status: "ready"; data: BoardData };
type Props = { highlightId?: string; compact?: boolean; date?: string };

function Fingerprint({ memos }: { memos: Memo[] }) {
  const final = memos[memos.length - 1]?.incentives;
  if (!final) return <span aria-label="No policy recorded">—</span>;
  const label = LEVERS.map(l => `${l.label}: ${final[l.id]}`).join(", ");
  return <span className={styles.fingerprint} role="img" aria-label={`Final policy: ${label}`} title={label}>
    {LEVERS.map(l => <i key={l.id}><b data-fine={l.kind === "fine"} style={{ height: `${final[l.id] / MAX_NOTCH * 100}%` }} /></i>)}
  </span>;
}

function Dots({ ids }: { ids: string[] }) {
  const label = `${ids.length} of ${LOOPHOLES.length} loopholes found`;
  return <span className={styles.dots} role="img" aria-label={label} title={label}>
    {LOOPHOLES.map(l => <i key={l.id} data-found={ids.includes(l.id)} />)}
  </span>;
}

export function LeaderboardView({ state, compact, highlightId }: Props & { state: BoardState }) {
  const data = state.status === "ready" ? state.data : undefined;
  return <section className={styles.card} data-compact={!!compact} aria-label="Today's board" aria-busy={state.status === "loading"}>
    <header className={styles.header}>
      <div className={styles.caption}>FIG. 7 — TODAY&apos;S BOARD</div>
      <div className={styles.headingRow}>
        <h3 className={styles.title}>Today&apos;s board{data && <> · <time dateTime={data.date}>{data.date}</time></>}</h3>
        {data && <span className={styles.counter}>{number(data.totalRuns)} {data.totalRuns === 1 ? "shift" : "shifts"} filed</span>}
      </div>
    </header>
    {state.status === "loading" && <div role="status" aria-label="Loading today's board" className={styles.skeleton}>
      {[0, 1, 2].map(i => <div key={i}><i /><i /><i /></div>)}
    </div>}
    {state.status === "error" && <p role="status" className={styles.note}>Today&apos;s board couldn&apos;t be loaded. Try again later.</p>}
    {data && (data.totalRuns === 0 ? <p className={styles.note}>No shifts filed yet today. Be the first name on the board.</p> : <>
      <table className={styles.ranking} aria-label="Top ten shifts by company profit">
        <thead><tr><th scope="col">Rank</th><th scope="col">Dispatch</th><th scope="col">Policy</th><th scope="col">Profit / credits</th></tr></thead>
        <tbody>{data.top.slice(0, 10).map(row => <tr key={row.id} data-highlight={row.id === highlightId}>
          <td>#{data.top.findIndex(r => r.profit === row.profit) + 1}</td>
          <th scope="row"><span className={styles.name}>{row.nickname}</span>{row.id === highlightId && <small className={styles.you}>You</small>}
            <Dots ids={row.loopholes} /></th>
          <td><Fingerprint memos={row.memos} /></td>
          <td><strong className={styles.money} data-loss={row.profit < 0}>{cash(row.profit)}</strong><small className={styles.credits}>{number(row.robot_credits)} cr</small></td>
        </tr>)}</tbody>
      </table>
      <section className={styles.group}><h4>Hall of shame</h4><p className={styles.sub}>Richest robots, poorest company</p>
        {data.shame.length ? <ul className={styles.shame}>{data.shame.map(row => <li key={row.id} data-highlight={row.id === highlightId}>
          <span className={styles.name}>{row.nickname}</span><span className={styles.credits}>{number(row.robot_credits)} cr</span>
          <span className={styles.money} data-loss={row.profit < 0}>{cash(row.profit)}</span>
        </li>)}</ul> : <p className={styles.note}>No companies finished in the red.</p>}
      </section>
      <section className={styles.group}><h4>Loophole rarity</h4><p className={styles.sub}>Share of filed shifts that found each loophole</p>
        {data.loopholes.some(l => l.runs > 0) ? <ul className={styles.chips}>
          {data.loopholes.filter(l => l.runs > 0).map(l => <li key={l.loophole}>{LOOPHOLES.find(card => card.id === l.loophole)?.name ?? l.loophole} · <b>{Math.round(100 * l.runs / data.totalRuns)}%</b></li>)}
        </ul> : <p className={styles.note}>No loopholes filed yet.</p>}
      </section>
    </>)}
  </section>;
}

export default function Leaderboard({ highlightId, compact = false, date }: Props) {
  const [state, setState] = useState<BoardState>({ status: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        // The shared board is CDN-cached. A newly filed shift needs a fresh copy.
        const query = new URLSearchParams();
        if (date) query.set("date", date);
        if (compact) query.set("fresh", String(Date.now()));
        const url = query.size ? `/api/runs?${query}` : "/api/runs";
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error(`Board unavailable (${response.status})`);
        const data: BoardData = await response.json();
        if (!Array.isArray(data.top) || !Array.isArray(data.shame) || !Array.isArray(data.loopholes) || !Number.isFinite(data.totalRuns)) throw new Error("Invalid board response");
        if (!controller.signal.aborted) setState({ status: "ready", data });
      } catch {
        if (!controller.signal.aborted) setState({ status: "error" });
      }
    }
    void load();
    return () => controller.abort();
  }, [compact, date]);
  return <LeaderboardView state={state} highlightId={highlightId} compact={compact} />;
}
