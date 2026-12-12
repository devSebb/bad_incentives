"use client";

import { useState } from "react";
import { LEVERS, LOOPHOLES, MAX_NOTCH, SHIFT_TICKS, type Incentives, type Memo } from "../../lib/sim/types";
import { DEPOT } from "../../lib/worlds/catalog";
import { useWorldBoard } from "../worlds-board/useWorldBoard";
import { cash, number } from "./model";
import { Histogram, type Distribution } from "./Histogram";
import insights from "./insights.module.css";
import styles from "./leaderboard.module.css";

type Row = {
  id: string;
  nickname: string;
  profit: number;
  robot_credits: number;
  loopholes: string[];
  /** Absent while submissions are open; at most the final memo after close. */
  memos?: Memo[];
  created_at: string;
};
type BoardData = {
  date: string;
  seed?: number;
  top: Row[];
  firstTry?: Row[];
  histogram?: Distribution;
  policiesHidden?: boolean;
  shame: Row[];
  totalRuns: number;
  loopholes: { loophole: string; runs: number }[];
};
type BoardState = { status: "loading" | "error" } | { status: "ready"; data: BoardData };
type Props = { highlightId?: string; youName?: string; youProfit?: number; compact?: boolean; date?: string };

function Fingerprint({ memos }: { memos?: Memo[] }) {
  const final = memos?.at(-1)?.incentives;
  if (!final) return <span role="img" aria-label="No policy recorded">—</span>;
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

export const rankingLabel = (firstOnly: boolean) => firstOnly ? "First filed shifts by company profit" : "Top ten shifts by company profit";

export function LeaderboardView({ state, compact, highlightId, youName, youProfit, onRetry }: Props & { state: BoardState; onRetry?: () => void }) {
  const [firstOnly, setFirstOnly] = useState(false);
  const data = state.status === "ready" ? state.data : undefined;
  const ranked = (firstOnly ? data?.firstTry : undefined) ?? data?.top ?? [];
  const isYou = (row: Row) => row.id === highlightId || row.nickname.toLowerCase() === youName?.toLowerCase();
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
    {state.status === "error" && <div role="status" className={styles.note}>Today&apos;s board couldn&apos;t be loaded.{" "}
      <button type="button" className={styles.retry} onClick={onRetry}>Try again</button></div>}
    {data && (data.totalRuns === 0 ? <p className={styles.note}>No shifts filed yet today. Be the first name on the board.</p> : <>
      {data.firstTry && <div className={insights.tabs} role="group" aria-label="Ranked shifts">
        <button type="button" aria-pressed={!firstOnly} onClick={() => setFirstOnly(false)}>Best shifts</button>
        <button type="button" aria-pressed={firstOnly} onClick={() => setFirstOnly(true)}>First filed</button>
      </div>}
      {data.policiesHidden && <p className={styles.note}>Policies stay hidden until submissions close.</p>}
      <table className={styles.ranking} aria-label={rankingLabel(firstOnly)}>
        <thead><tr><th scope="col">Rank</th><th scope="col">Dispatch</th><th scope="col">Policy</th><th scope="col">Profit / credits</th></tr></thead>
        <tbody>{ranked.slice(0, 10).map(row => <tr key={row.id} data-highlight={isYou(row)}>
          <td>#{ranked.findIndex(r => r.profit === row.profit) + 1}</td>
          <th scope="row"><span className={styles.name}>{row.nickname}</span>{isYou(row) && <small className={styles.you}>You</small>}
            <Dots ids={row.loopholes} /></th>
          <td>{data.policiesHidden ? <span role="img" aria-label="Policy hidden">—</span> : <Fingerprint memos={row.memos} />}</td>
          <td><strong className={styles.money} data-loss={row.profit < 0}>{cash(row.profit)}</strong><small className={styles.credits}>{number(row.robot_credits)} cr</small></td>
        </tr>)}</tbody>
      </table>
      {firstOnly && !ranked.length && <p className={styles.note}>No first filed shifts yet.</p>}
      {data.histogram && <Histogram data={data.histogram} you={youProfit} totalRuns={data.totalRuns} />}
      <section className={styles.group}><h4>Hall of shame</h4><p className={styles.sub}>Richest robots, poorest company</p>
        {data.shame.length ? <ul className={styles.shame}>{data.shame.map(row => <li key={row.id} data-highlight={isYou(row)}>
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

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isIntegerIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
const isNotch = (value: unknown): value is number => isIntegerIn(value, 0, MAX_NOTCH);

/** Builds all six levers from scratch, so unknown keys are dropped. */
function parseIncentives(value: unknown): Incentives | undefined {
  if (!isRecord(value)) return undefined;
  const { perDelivery, speedBonus, distancePay, damageFine, energyFine, lostFine } = value;
  if (!isNotch(perDelivery) || !isNotch(speedBonus) || !isNotch(distancePay)
    || !isNotch(damageFine) || !isNotch(energyFine) || !isNotch(lostFine)) return undefined;
  return { perDelivery, speedBonus, distancePay, damageFine, energyFine, lostFine };
}

function parseMemo(value: unknown): Memo | undefined {
  if (!isRecord(value)) return undefined;
  const { tick } = value;
  const incentives = parseIncentives(value.incentives);
  if (!isIntegerIn(tick, 0, SHIFT_TICKS - 1) || !incentives) return undefined;
  return { tick, incentives };
}

/** One bad memo rejects the whole list. */
function parseMemos(value: unknown): Memo[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const memos: Memo[] = [];
  for (const item of value) {
    const memo = parseMemo(item);
    if (!memo) return undefined;
    memos.push(memo);
  }
  return memos;
}

/** Accepts a Depot board row only if every field has the expected type. */
export function parseDepotRow(value: unknown): Row | undefined {
  if (!isRecord(value)) return undefined;
  const { id, nickname, profit, robot_credits, loopholes, memos, created_at } = value;
  if (typeof id !== "string" || typeof nickname !== "string" || typeof created_at !== "string") return undefined;
  if (!isFiniteNumber(profit) || !isFiniteNumber(robot_credits)) return undefined;
  if (!Array.isArray(loopholes) || !loopholes.every(l => typeof l === "string")) return undefined;
  const parsedMemos = memos === undefined ? undefined : parseMemos(memos);
  if (memos !== undefined && !parsedMemos) return undefined;
  return { id, nickname, profit, robot_credits, loopholes, ...(parsedMemos ? { memos: parsedMemos } : {}), created_at };
}

export default function Leaderboard({ compact = false, date, ...highlight }: Props) {
  // The shared board is CDN-cached. A newly filed shift needs a fresh copy.
  const { state, retry } = useWorldBoard(DEPOT, { date: date || undefined, parseRow: parseDepotRow, cacheBust: compact });
  const view: BoardState = state.status === "ready" ? { status: "ready", data: state.board } : state;
  return <LeaderboardView state={view} {...highlight} compact={compact} onRetry={retry} />;
}
