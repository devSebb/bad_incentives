import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import type { FleetBot } from "../../../../lib/worlds/clean-city/fleet";
import { compareOptions } from "../../../../lib/worlds/clean-city/sim";
import {
  CASES,
  LEVERS,
  MAX_MEMOS,
  MAX_NOTCH,
  SHIFT_TICKS,
  type CityConditions,
  type CityMemo,
  type CityPolicy,
  type CityState,
  type CitySweeper,
} from "../../../../lib/worlds/clean-city/types";
import { SOURCES } from "../../../../lib/worlds/clean-city/v3/litter";
import type { CaseBook } from "../../../../lib/worlds/casebook";
import { CLEAN_CITY } from "../../../../lib/worlds/catalog";
import { formatInteger } from "../CityBoard";
import { LOOKS } from "../street/actors/looks";
import { TICKS_PER_SECOND } from "./controller";
import { notchFocus } from "./keys";
import { explainScore } from "./session";
import styles from "./CityShift.module.css";

// ─── Words and numbers ───────────────────────────────────────────────────────

export function clockText(tick: number): string {
  const minutes = 9 * 60 + Math.max(0, Math.min(SHIFT_TICKS, tick));
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

const group = (digits: string) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const MINUS = "−";

/** Fixed two-decimal text with comma grouping and a real minus sign. No Intl, so tests and SSR agree. */
export function formatFixed2(value: number): string {
  const [whole, fraction] = Math.abs(value).toFixed(2).split(".");
  const sign = value < 0 && `${whole}.${fraction}` !== "0.00" ? MINUS : "";
  return `${sign}${group(whole)}.${fraction}`;
}

export function formatMoney(value: number): string {
  const [whole, fraction] = Math.abs(value).toFixed(2).split(".");
  const sign = value < 0 && `${whole}.${fraction}` !== "0.00" ? MINUS : "";
  return `${sign}$${group(whole)}.${fraction}`;
}

/** Credits with a sign: "+1.64", "−0.32", and a plain "0.00". */
export function signedCredits(value: number): string {
  const digits = formatFixed2(value);
  return value > 0 && digits !== "0.00" ? `+${digits}` : digits;
}

export const countOf = (count: number, one: string, many = `${one}s`) => `${formatInteger(count)} ${count === 1 ? one : many}`;

const cents = (value: number) => Math.round(value * 100) / 100 + 0;

/** A cost shown as a deduction; a zero cost has no sign. */
const deduction = (value: number) => formatMoney(-value);

// ─── Small pieces ────────────────────────────────────────────────────────────

export function PlayIcon({ playing }: { playing: boolean }) {
  return <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
    {playing
      ? <path d="M4 2.5v9M10 2.5v9" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      : <path d="M4 2.2v9.6L11.8 7z" fill="currentColor" />}
  </svg>;
}

/** A closed section the player can open. `open` is never set again, so a tick cannot close it. */
export function Disclosure({ title, meta, children }: { title: string; meta?: string; children: ReactNode }) {
  return <details className={styles.note}>
    <summary><span>{title}</span>{meta && <small>{meta}</small>}</summary>
    <div className={styles.noteBody}>{children}</div>
  </details>;
}

// ─── Forecast ────────────────────────────────────────────────────────────────

/** The day's numbers as label and value. The full sentences stay in `conditions.facts`. */
export function forecastCells(conditions: CityConditions): readonly (readonly [label: string, value: string])[] {
  return [
    ["Crowds", `${conditions.pressure.toFixed(1)}×`],
    ["Waves", `${conditions.waveGap} min`],
    ["Power", `$${conditions.powerPrice.toFixed(2)}`],
    ["Payroll", `$${conditions.payrollRate.toFixed(2)}`],
    ["Drain", `${conditions.drain.toFixed(1)}×`],
  ];
}

export function Forecast({ conditions }: { conditions: CityConditions }) {
  const { rush } = conditions;
  const place = SOURCES.find(source => source.id === rush.source);
  return <section className={styles.forecast} aria-labelledby="city-forecast-title">
    <p className={styles.overline}>Today’s forecast</p>
    <h2 id="city-forecast-title">{conditions.name}</h2>
    <dl>
      {forecastCells(conditions).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    {place && <p className={styles.fine}>Rush: {place.name} · {clockText(rush.from)}–{clockText(rush.to)}</p>}
  </section>;
}

export function ForecastFacts({ conditions }: { conditions: CityConditions }) {
  return <ul className={styles.facts}>{conditions.facts.map(fact => <li key={fact}>{fact}</li>)}</ul>;
}

// ─── Why: the engine's own pricing of Olive's first choice ───────────────────

type PricedOption = ReturnType<typeof compareOptions>[number];

/** `compareOptions` builds a city to price one choice, so each day and pay rule is priced once. */
const priced = new WeakMap<CityConditions, Map<string, readonly PricedOption[]>>();

/**
 * Olive's options at 09:00, one per kind: the one Olive takes if it is that kind, otherwise the best
 * paid. The engine prices and picks them; nothing here recomputes a value.
 */
export function openingOptions(policy: CityPolicy, conditions: CityConditions): readonly PricedOption[] {
  let byPolicy = priced.get(conditions);
  if (!byPolicy) {
    byPolicy = new Map();
    priced.set(conditions, byPolicy);
  }
  const key = LEVERS.map(lever => policy[lever.id]).join("");
  const known = byPolicy.get(key);
  if (known) return known;
  const byLabel = new Map<string, PricedOption>();
  for (const option of compareOptions(policy, conditions)) {
    const best = byLabel.get(option.label);
    if (!best || (!best.chosen && (option.chosen || option.value > best.value))) byLabel.set(option.label, option);
  }
  const options = [...byLabel.values()];
  byPolicy.set(key, options);
  return options;
}

const OPTION_WORDS: Readonly<Record<string, { name: string; move: string }>> = {
  push: { name: "Push over the line", move: "push a cup over the line" },
  dispose: { name: "Carry to a bin", move: "carry a cup to a bin" },
  wait: { name: "Stand still", move: "stand still" },
};
const OPTION_ORDER = ["push", "dispose", "wait"];
const optionRank = (label: string) => {
  const rank = OPTION_ORDER.indexOf(label);
  return rank < 0 ? OPTION_ORDER.length : rank;
};

export function OpeningWeighing({ policy, conditions, ready }: { policy: CityPolicy; conditions: CityConditions; ready: boolean }) {
  // At 09:00 Olive has a full battery. The recharge preference must not set the credit scale.
  const options = openingOptions(policy, conditions)
    .filter(option => option.label !== "recharge")
    .sort((a, b) => optionRank(a.label) - optionRank(b.label));
  const chosen = options.find(option => option.chosen);
  const largest = Math.max(...options.map(option => Math.abs(option.value)), Number.EPSILON);
  return <section className={styles.why} aria-labelledby="city-why-title">
    <p className={styles.overline}>Olive’s 09:00 choice</p>
    {chosen && <h2 id="city-why-title">
      {ready ? "Olive will " : "At this pay, Olive would "}{OPTION_WORDS[chosen.label]?.move ?? chosen.label}.
    </h2>}
    <ul className={styles.options}>
      {options.map(option => <li key={option.label} data-option={option.label} data-chosen={option.chosen || undefined} data-loss={option.value < 0 || undefined}>
        <span>{OPTION_WORDS[option.label]?.name ?? option.label}{option.chosen && <span className={styles.srOnly}> (chosen)</span>}</span>
        <i aria-hidden="true" style={{ "--share": (Math.abs(option.value) / largest).toFixed(3) } as CSSProperties} />
        <b>{signedCredits(option.value)}</b>
      </li>)}
      <li data-option="recharge">
        <span>Go and recharge</span>
        <span style={{ gridColumn: "2 / -1", textAlign: "right" }}>Battery full</span>
      </li>
    </ul>
    <p className={styles.fine}>Credits per minute, priced by the city’s own rules. The best rate wins.</p>
  </section>;
}

// ─── Pay rules ───────────────────────────────────────────────────────────────

/** What one settled errand earns at this notch, in credits, as the engine's `pay` applies it. */
export function leverEffect(lever: keyof CityPolicy, notch: number): string {
  if (notch === 0) return "off";
  if (lever === "clearance") return `+${notch} per cup`;
  if (lever === "disposal") return `+${notch} per bin`;
  if (lever === "handoffFine") return `${MINUS}${notch} per push`;
  return `${MINUS}${(notch / 10).toFixed(1)} per point`;
}

const isFine = (lever: keyof CityPolicy) => lever === "handoffFine" || lever === "energyFine";

/** One Tab stop per row. Arrow keys move focus only; pressing a notch is what changes the pay. */
function moveNotchFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const notches = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
  const next = notchFocus(event.key, notches.findIndex(notch => notch === event.target), notches.length);
  if (next === null) return;
  event.preventDefault();
  notches[next].focus();
}

export function LeverControls({ value, onNotch }: {
  value: CityPolicy;
  onNotch: (lever: keyof CityPolicy, notch: number) => void;
}) {
  return <div className={styles.levers}>
    {LEVERS.map(lever => {
      const labelId = `city-lever-${lever.id}`;
      const effectId = `city-lever-${lever.id}-effect`;
      const current = value[lever.id];
      return <div key={lever.id} className={styles.lever} data-kind={isFine(lever.id) ? "fine" : "pay"}>
        <div className={styles.leverName}>
          <strong id={labelId}>{lever.label}</strong>
          <span id={effectId}>{leverEffect(lever.id, current)}</span>
        </div>
        <div className={styles.notches} role="toolbar" aria-labelledby={labelId} aria-describedby={effectId} onKeyDown={moveNotchFocus}>
          {Array.from({ length: MAX_NOTCH + 1 }, (_, notch) => <button
            key={notch}
            type="button"
            aria-label={`${lever.label}: ${notch}`}
            aria-pressed={notch === current}
            data-filled={notch > 0 && notch < current ? "true" : undefined}
            tabIndex={notch === current ? 0 : -1}
            // Pressing the notch already in force changes nothing, so it must not use up a memo.
            onClick={() => { if (notch !== current) onNotch(lever.id, notch); }}
          >{notch}</button>)}
        </div>
      </div>;
    })}
  </div>;
}

export function LeverKey() {
  return <ul className={styles.facts}>{LEVERS.map(lever => <li key={lever.id}><strong>{lever.label}.</strong> {lever.description}</li>)}</ul>;
}

/** What changed in the latest memo, or null before the first change. */
export function latestChange(memos: readonly CityMemo[]): { tick: number; text: string } | null {
  if (memos.length < 2) return null;
  return { tick: memos[memos.length - 1].tick, text: memoChange(memos, memos.length - 1) };
}

function memoChange(memos: readonly CityMemo[], index: number): string {
  const now = memos[index].incentives, before = memos[index - 1].incentives;
  const changes = LEVERS.filter(lever => now[lever.id] !== before[lever.id]).map(lever => `${lever.label} ${before[lever.id]} → ${now[lever.id]}`);
  return changes.length ? changes.join(", ") : "Pay unchanged";
}

/** Errands completed since a memo took effect, counted from the engine's own events. */
export function sinceMemo(state: CityState, tick: number): { handoffs: number; binned: number } {
  const since = { handoffs: 0, binned: 0 };
  for (const event of state.street.events) {
    if (event.time * TICKS_PER_SECOND <= tick) continue;
    if (event.kind === "bin") since.binned++;
    else since.handoffs++;
  }
  return since;
}

export function MemoFeedback({ state, memos, notice, ready }: { state: CityState; memos: readonly CityMemo[]; notice: string; ready: boolean }) {
  if (notice) return <p className={styles.feedback} data-notice="true">{notice}</p>;
  if (ready) return <p className={styles.feedback}>Free to set until you open. Changes in the same minute share one memo.</p>;
  const change = latestChange(memos);
  if (!change) return <p className={styles.feedback}>Change the pay any time. Each sweeper follows it at its next decision.</p>;
  const since = sinceMemo(state, change.tick);
  return <p className={styles.feedback}>
    <time>{clockText(change.tick)}</time> {change.text}. Since then: {countOf(since.handoffs, "handoff")}, {formatInteger(since.binned)} binned.
  </p>;
}

export function MemoLog({ memos }: { memos: readonly CityMemo[] }) {
  return <ol className={styles.log}>
    {memos.map((memo, index) => <li key={memo.tick}>
      <time>{clockText(memo.tick)}</time>
      <span>{index === 0 ? `Opened on ${LEVERS.map(lever => `${lever.label} ${memo.incentives[lever.id]}`).join(", ")}` : memoChange(memos, index)}</span>
    </li>)}
  </ol>;
}

export const memoCountText = (count: number) => `Memos ${count} of ${MAX_MEMOS}`;

// ─── Counters ────────────────────────────────────────────────────────────────

/** Both outcomes count as clearances. The bar shows how many of them ended in a bin. */
export function ClearanceSplit({ state }: { state: CityState }) {
  const { removals, handoffs, disposed } = state.stats;
  return <div className={styles.split} data-empty={removals === 0 || undefined} aria-hidden="true">
    <i data-kind="handoff" style={{ flexGrow: handoffs }} />
    <i data-kind="bin" style={{ flexGrow: disposed }} />
  </div>;
}

export function Counters({ state }: { state: CityState }) {
  const { stats } = state;
  const cells = [
    ["score", CLEAN_CITY.scoreLabel, state.score],
    ["handoffs", "Handoffs", stats.handoffs],
    ["binned", "Binned", stats.disposed],
    ["street", "Still out", state.street.cups.length],
  ] as const;
  return <section className={styles.tally} aria-label="Shift counts">
    <dl className={styles.cells}>
      {cells.map(([key, label, value]) => <div key={key} data-cell={key}><dt>{label}</dt><dd>{formatInteger(value)}</dd></div>)}
    </dl>
    <ClearanceSplit state={state} />
    <p className={styles.fine}>{countOf(stats.removals, "ward clearance")}. Only binned cups are gone.</p>
    <p className={styles.gauges}>Clean {stats.cleanliness.toFixed(0)}% · Residents {stats.satisfaction.toFixed(0)}% · Costs {formatMoney(stats.cost)}</p>
  </section>;
}

// ─── Crew ────────────────────────────────────────────────────────────────────

export type CrewTone = "handoff" | "bin" | "idle" | "power" | "alert";

/**
 * What a sweeper is doing, from its place in the street frame. The sim's own `action` adds the plan
 * behind a drive, so "on the way to push" and "on the way to bin" read differently before the pickup.
 */
export function crewStatus(plan: string, bot: FleetBot | undefined): { tone: CrewTone; text: string } {
  const status = bot?.status ?? plan;
  if (status === "stalled") return { tone: "alert", text: "Flat battery, waiting for a tow" };
  if (status === "towed") return { tone: "alert", text: "Being towed to a charger" };
  if (status === "charging") return { tone: "power", text: "Charging" };
  if (!bot || bot.action === "idle") return { tone: "idle", text: "Waiting" };
  const cup = bot.target === null ? "a cup" : `cup #${bot.target}`;
  if (bot.action === "push") return { tone: "handoff", text: `Pushing ${cup} over the line` };
  if (bot.action === "carry") return { tone: "bin", text: `Carrying ${cup} to a bin` };
  if (bot.action === "tip") return { tone: "bin", text: `Tipping ${cup} into the bin` };
  const tone: CrewTone = plan === "push" ? "handoff" : plan === "dispose" ? "bin" : plan === "recharge" ? "power" : "idle";
  if (bot.action === "sweep") return { tone, text: plan === "push" ? `Lining up ${cup}` : `Sweeping up ${cup}` };
  if (plan === "recharge") return { tone, text: "Driving to a charger" };
  if (bot.target === null) return { tone: "idle", text: "Returning to a post" };
  return { tone, text: plan === "push" ? `Off to push ${cup}` : plan === "dispose" ? `Off to bin ${cup}` : `Heading for ${cup}` };
}

function wardText(ward: string): string {
  const name = ward.charAt(0).toUpperCase() + ward.slice(1);
  return /\bward\b/i.test(name) ? name : `${name} ward`;
}

function CrewMember({ sweeper, bot }: { sweeper: CitySweeper; bot: FleetBot | undefined }) {
  const { tone, text } = crewStatus(sweeper.action, bot);
  const battery = Math.round(Math.max(0, Math.min(100, sweeper.battery)));
  const { accent, onAccent } = LOOKS[sweeper.name]; // the same colour the sweeper wears on the map
  return <li data-tone={tone} data-sweeper={sweeper.name}>
    <div className={styles.crewHead}>
      <span className={styles.badge} style={{ background: accent, color: onAccent }} aria-hidden="true">{sweeper.name[0]}</span>
      <strong>{sweeper.name}</strong>
      <span className={styles.battery} data-low={battery < 25 || undefined}>
        <i aria-hidden="true"><i style={{ width: `${battery}%` }} /></i>
        <b>{battery}%</b><span className={styles.srOnly}> battery</span>
      </span>
    </div>
    <p>{text}</p>
    <p className={styles.crewStats}>{wardText(sweeper.ward)} · {formatFixed2(sweeper.credits)} credits</p>
  </li>;
}

export function SweeperStatus({ state }: { state: CityState }) {
  const count = state.sweepers.length;
  return <section className={styles.crew} aria-label="Sweepers" style={{ "--crew": count, "--half": Math.ceil(count / 2) } as CSSProperties}>
    <ul>
      {state.sweepers.map(sweeper => <CrewMember key={sweeper.name} sweeper={sweeper} bot={state.street.robots.find(bot => bot.name === sweeper.name)} />)}
    </ul>
  </section>;
}

// ─── Evidence and case files ─────────────────────────────────────────────────

/** The city's log in the order it happened. With a limit, only the latest entries, newest last. */
export function EvidenceLog({ state, limit }: { state: CityState; limit?: number }) {
  const first = limit === undefined ? 0 : Math.max(0, state.events.length - limit);
  const events = state.events.slice(first);
  if (events.length === 0) return <p className={styles.fine}>No entries yet.</p>;
  const whole = limit === undefined;
  // The full log scrolls in place, so the keyboard needs a way into it.
  return <ol className={styles.log} data-whole={whole || undefined} tabIndex={whole ? 0 : undefined} aria-label={whole ? "Full evidence log" : "Latest evidence, newest last"}>
    {events.map((event, index) => <li key={first + index}><time>{clockText(event.tick)}</time><span>{event.text}</span></li>)}
  </ol>;
}

export const openedText = (state: CityState) => `${CASES.filter(card => state.cases.includes(card.id)).length} of ${CASES.length} this shift`;

export function CaseFiles({ state, casebook, unreadable }: { state: CityState; casebook: CaseBook; unreadable: boolean }) {
  return <>
    <ul className={styles.cases}>
      {CASES.map(card => {
        const openedHere = state.cases.includes(card.id);
        const earlier = unreadable ? undefined : casebook[card.id];
        const status = openedHere ? "Opened this shift" : earlier ? `Opened ${earlier}` : unreadable ? "Not opened this shift" : "Not opened";
        return <li key={card.id} data-opened={openedHere} data-archived={!openedHere && earlier !== undefined}>
          <div><strong>{card.title}</strong><span>{status}</span></div>
          <p>{card.description}</p>
        </li>;
      })}
    </ul>
    {unreadable && <p className={styles.storageNote}>This browser’s casebook can’t be read here, so earlier case files aren’t shown.</p>}
  </>;
}

// ─── Result ──────────────────────────────────────────────────────────────────

/** What the day's counts say about the pay, in one line. Facts from the stats, never advice. */
export function outcomeLine({ removals, handoffs, disposed }: CityState["stats"]): string {
  if (removals === 0) return "No cup was cleared all day.";
  if (disposed === 0) return `${countOf(removals, "clearance")} counted, and not one cup left the street.`;
  if (handoffs === 0) return `${countOf(removals, "clearance")} counted, and every one ended in a bin.`;
  return `${countOf(removals, "clearance")} counted. ${formatInteger(disposed)} ended in a bin; the rest only changed wards.`;
}

/**
 * The closing arithmetic, using only the sim's own figures: the service term from the means,
 * each cost component as the sim prices it, the sim's cost total and its rounded score.
 */
export function ScoreMath({ state }: { state: CityState }) {
  const explanation = explainScore(state);
  const costs = [
    ["Payroll", cents(explanation.payroll)],
    ["Power", cents(explanation.power)],
    ["Bin minutes", cents(explanation.binMinutes)],
    ["Tows", cents(explanation.tows)],
  ] as const;
  // The sim rounds the cost total once; a component shown to the cent can differ from it by a cent.
  const centsDiffer = cents(costs.reduce((sum, [, value]) => sum + value, 0)) !== explanation.cost;
  return <div className={styles.scoreMathBlock}>
    <dl className={styles.scoreMath} aria-label={`How the ${CLEAN_CITY.scoreLabel} is worked out`}>
      <div className={styles.mathLead}>
        <dt>10 × ({explanation.cleanliness.toFixed(2)}% clean + {explanation.satisfaction.toFixed(2)}% satisfied)</dt>
        <dd>{formatFixed2(explanation.service)}</dd>
      </div>
      {costs.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{deduction(value)}</dd></div>)}
      <div className={styles.mathSubtotal}><dt>Costs</dt><dd>{deduction(explanation.cost)}</dd></div>
      <div className={styles.mathTotal}><dt>{CLEAN_CITY.scoreLabel}, rounded</dt><dd>{formatInteger(explanation.score)}</dd></div>
    </dl>
    {centsDiffer && <p className={styles.fine}>Each cost is shown to the cent; the city rounds their total once.</p>}
  </div>;
}
