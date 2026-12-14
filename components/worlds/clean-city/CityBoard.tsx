"use client";

import { useState } from "react";
import type { Board, BoardView } from "../../../lib/worlds/board";
import { CLEAN_CITY } from "../../../lib/worlds/catalog";
import { CASES, LEVERS, MAX_NOTCH, SHIFT_TICKS, type CityPolicy, type CityMemo } from "../../../lib/worlds/clean-city/types";
import { useWorldBoard } from "../../worlds-board/useWorldBoard";
import styles from "./CityBoard.module.css";

export type CityRow = {
  id: string;
  nickname: string;
  score: number;
  clearances: number;
  loopholes: string[];
  /** Absent while submissions are open; at most the final memo after close. */
  memos?: CityMemo[];
  created_at: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";
const isSafeInteger = (value: unknown): value is number => Number.isSafeInteger(value);
const isIntegerIn = (value: unknown, min: number, max: number): value is number => isSafeInteger(value) && value >= min && value <= max;
const isNotch = (value: unknown): value is number => isIntegerIn(value, 0, MAX_NOTCH);

/** Exactly the four Clean City levers, each an integer notch. */
function parsePolicy(value: unknown): CityPolicy | undefined {
  if (!isRecord(value) || Object.keys(value).length !== 4) return undefined;
  const { clearance, disposal, handoffFine, energyFine } = value;
  if (!isNotch(clearance) || !isNotch(disposal) || !isNotch(handoffFine) || !isNotch(energyFine)) return undefined;
  return { clearance, disposal, handoffFine, energyFine };
}

function parseMemo(value: unknown): CityMemo | undefined {
  if (!isRecord(value) || !isIntegerIn(value.tick, 0, SHIFT_TICKS - 1)) return undefined;
  const incentives = parsePolicy(value.incentives);
  return incentives && { tick: value.tick, incentives };
}

/** One bad memo invalidates the whole list. */
function parseMemos(value: unknown): CityMemo[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const memos: CityMemo[] = [];
  for (const item of value) {
    const memo = parseMemo(item);
    if (!memo) return undefined;
    memos.push(memo);
  }
  return memos;
}

/** Accepts a Clean City board row from the wire; invalid memos are dropped, the row is kept. */
export function parseCityRow(value: unknown): CityRow | undefined {
  if (!isRecord(value)) return undefined;
  const { id, nickname, profit, robot_credits, loopholes, memos, created_at } = value;
  if (!isString(id) || !isString(nickname) || !isString(created_at)) return undefined;
  if (!isSafeInteger(profit) || !isSafeInteger(robot_credits) || robot_credits < 0) return undefined;
  if (!Array.isArray(loopholes) || !loopholes.every(isString)) return undefined;
  const parsedMemos = memos === undefined ? undefined : parseMemos(memos);
  return {
    id, nickname, score: profit, clearances: robot_credits, loopholes: [...loopholes],
    ...(parsedMemos ? { memos: parsedMemos } : {}), created_at,
  };
}

/** Integer with comma grouping and a real minus sign. No Intl, so server and client agree. */
export function formatInteger(value: number): string {
  const digits = String(Math.abs(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return value < 0 ? `\u2212${digits}` : digits;
}

export const rankingLabel = (firstOnly: boolean) => `${firstOnly ? "First filed" : "Best"} shifts by ${CLEAN_CITY.scoreLabel}`;

const foundCases = (ids: string[]) => CASES.filter(card => ids.includes(card.id)).length;

function FinalPolicy({ memos }: { memos?: CityMemo[] }) {
  const final = parseMemo(memos?.at(-1))?.incentives;
  if (!final) return <span role="img" aria-label="No policy recorded" className={styles.muted}>No policy recorded</span>;
  const label = LEVERS.map(lever => `${lever.label} ${final[lever.id]} of ${MAX_NOTCH}`).join(", ");
  return <span role="img" aria-label={`Final policy: ${label}`} className={styles.policy}>
    {LEVERS.map(lever => <span key={lever.id} className={styles.lever}>
      <span className={styles.leverName}>{lever.label}</span>
      <span className={styles.meter}><i style={{ width: `${final[lever.id] * 100 / MAX_NOTCH}%` }} /></span>
      <span className={styles.notch}>{final[lever.id]}</span>
    </span>)}
  </span>;
}

function Rankings({ board, compact }: { board: Board<CityRow>; compact: boolean }) {
  const [firstTab, setFirstTab] = useState(false);
  const firstOnly = firstTab && board.firstTry !== undefined;
  const revealed = board.policiesHidden === false;
  const rows = ((firstOnly ? board.firstTry : board.top) ?? []).slice(0, compact ? 5 : 10);
  return <>
    {board.firstTry && <div role="group" aria-label="Ranked shifts" className={styles.tabs}>
      <button type="button" className={styles.tab} aria-pressed={!firstOnly} onClick={() => setFirstTab(false)}>Best shifts</button>
      <button type="button" className={styles.tab} aria-pressed={firstOnly} onClick={() => setFirstTab(true)}>First filed</button>
    </div>}
    {!revealed && <p className={styles.note}>Policies stay hidden until submissions close.</p>}
    {rows.length === 0
      ? <p className={styles.note}>{firstOnly ? "No first filed shifts yet." : "No ranked shifts to show."}</p>
      : <table className={styles.table} aria-label={rankingLabel(firstOnly)}>
        <thead><tr>
          <th scope="col">Rank</th>
          <th scope="col">City</th>
          <th scope="col">Policy</th>
          <th scope="col" className={styles.num}>{CLEAN_CITY.scoreLabel}</th>
          <th scope="col" className={styles.num}>{CLEAN_CITY.robotMetricLabel}</th>
        </tr></thead>
        <tbody>{rows.map(row => {
          const rank = 1 + rows.filter(other => other.score > row.score).length;
          const found = `${foundCases(row.loopholes)} of ${CASES.length} cases`;
          return <tr key={row.id}>
            <td data-label="Rank">{`#${rank}`}</td>
            <th scope="row" data-label="City">
              <span className={styles.name}>{row.nickname}</span>
              <span role="img" aria-label={`${found} found`} className={styles.cases}>{found}</span>
            </th>
            <td data-label="Policy" className={styles.policyCell}>
              {revealed ? <FinalPolicy memos={row.memos} /> : <span role="img" aria-label="Policy hidden" className={styles.muted}>Hidden</span>}
            </td>
            <td data-label={CLEAN_CITY.scoreLabel} className={styles.num}>
              <span className={row.score < 0 ? `${styles.score} ${styles.negative}` : styles.score}>{formatInteger(row.score)}</span>
            </td>
            <td data-label={CLEAN_CITY.robotMetricLabel} className={styles.num}>{formatInteger(row.clearances)}</td>
          </tr>;
        })}</tbody>
      </table>}
  </>;
}

export function CityBoardView({ state, compact = false, onRetry }: { state: BoardView<CityRow>; compact?: boolean; onRetry?: () => void }) {
  const board = state.status === "ready" ? state.board : undefined;
  return <section className={compact ? `${styles.board} ${styles.compact}` : styles.board}>
    <header className={styles.header}>
      <h3 className={styles.title}>City board</h3>
      {board && <p className={styles.meta}>
        <time dateTime={board.date}>{`${board.date} UTC`}</time>
        {board.totalRuns > 0 && <span>{`${formatInteger(board.totalRuns)} ${board.totalRuns === 1 ? "shift" : "shifts"} filed`}</span>}
      </p>}
    </header>
    {state.status === "loading" && <div role="status" aria-busy="true" aria-label="Loading City board" className={styles.skeleton}>
      <span className={styles.srOnly}>Loading City board</span>
      {[0, 1, 2].map(i => <span key={i} aria-hidden="true" className={styles.skeletonRow}><i /><i /><i /></span>)}
    </div>}
    {state.status === "error" && <div role="status" className={styles.offline}>
      <p>City rankings couldn’t load. You can still play.</p>
      <button type="button" className={styles.retry} onClick={onRetry}>Retry</button>
    </div>}
    {board && (board.totalRuns === 0
      ? <p className={styles.note}>No shifts filed for this day yet.</p>
      : <Rankings board={board} compact={compact} />)}
  </section>;
}

export default function CityBoard({ date, compact = false, cacheBust = false }: { date?: string; compact?: boolean; cacheBust?: boolean }) {
  const { state, retry } = useWorldBoard(CLEAN_CITY, { date, parseRow: parseCityRow, cacheBust });
  return <CityBoardView state={state} compact={compact} onRetry={retry} />;
}
