import { LEVERS, LOOPHOLES, type DayConditions, type Ledger, type LoopholeId, type SimState } from "../../lib/sim/types";
import { updateTarget, type BoardTarget } from "./boardTarget";
export { clockLabel as clock } from "../../lib/sim";

export const number = (n: number) => Math.round(n).toLocaleString("en-US");
export const cash = (n: number) => `${n < 0 && Math.round(Math.abs(n)) > 0 ? "−" : ""}$${number(Math.abs(n))}`;
export const rows: [keyof Omit<Ledger, "profit">, string][] = [
  ["revenue", "Revenue"], ["refunds", "Refunds"], ["lostValue", "Lost parcels"], ["lateFees", "Late fees"],
  ["expired", "Expired"], ["energyCost", "Energy"], ["towFees", "Tows"], ["payroll", "Payroll"], ["memoFees", "Memo fees"],
  ["backlog", "Unfinished orders (provision)"],
];

/** Copy only HUD fields: the engine mutates in place and its world is much larger. */
export function snapshot(s: SimState, previous?: HudSnapshot): HudSnapshot {
  const sameShift = previous && previous.seed === s.seed && previous.tick <= s.tick && !(previous.phase === "ended" && s.phase !== "ended");
  const pins = sameShift ? { ...previous.pins } : {};
  const quotes = sameShift ? { ...previous.quotes } : {};
  for (let i = s.events.length - 1; i >= 0; i--) {
    const e = s.events[i];
    if (e.kind !== "loophole" || !e.loophole || pins[e.loophole] !== undefined) continue;
    pins[e.loophole] = e.tick;
    let robotId = e.robotId;
    for (let j = i - 1; robotId === undefined && j >= 0; j--) robotId = s.events[j].robotId;
    // Fleet-wide parking can be discovered before any individual robot event.
    const parkedCase = e.loophole === "quietQuitting" || e.loophole === "powerSaving";
    const robot = s.robots.find(r => r.id === robotId) ??
      (parkedCase ? s.robots.find(r => r.activity === "idle" && r.thought) : undefined);
    if (robot?.thought) quotes[e.loophole] = `${robot.name}: “${robot.thought}”`;
  }
  const history = sameShift ? [...previous.history] : [];
  if (!history.length || s.tick - history[history.length - 1].tick >= 10) {
    history.push({ tick: s.tick, value: s.stats.robotCredits });
  }
  return {
    seed: s.seed, tick: s.tick, phase: s.phase, incentives: { ...s.incentives }, ledger: { ...s.ledger },
    stats: { ...s.stats }, loopholes: [...s.loopholes], events: s.events.slice(-5).reverse(),
    memoTicks: s.memos.map(m => m.tick), pins, quotes, history: history.slice(-30),
    memos: s.phase === "ended" ? s.memos.map(m => ({ ...m, incentives: { ...m.incentives } })) : [],
    boardTarget: updateTarget(s, sameShift ? previous.tick : s.tick - 1, sameShift ? previous.boardTarget : undefined),
    conditions: s.conditions,
  };
}
export interface HudSnapshot extends Pick<SimState, "seed" | "tick" | "phase" | "incentives" | "ledger" | "stats" | "loopholes" | "events"> {
  memoTicks: number[];
  memos: SimState["memos"];
  pins: Partial<Record<LoopholeId, number>>;
  quotes: Partial<Record<LoopholeId, string>>;
  boardTarget: BoardTarget;
  history: { tick: number; value: number }[];
  /** The engine's immutable conditions for this shift (shared reference); undefined in attract. */
  conditions?: DayConditions;
}
export const policyKey = (s: HudSnapshot) => `${s.seed}/${s.memoTicks.length}/${LEVERS.map(l => s.incentives[l.id]).join("")}`;

export const MEMO_LIMIT = 80; // Includes the opening policy.
export function canIssuePolicy(live: SimState, opening: boolean) {
  return live.phase === "running" && (opening ? live.tick === 0 : live.tick > 0 && live.memos.length < MEMO_LIMIT);
}

export function shareReceipt(s: Pick<HudSnapshot, "ledger" | "stats" | "loopholes">, date: string) {
  const { deliveredIntact, delivered, hillDeliveries, nearDeliveries } = s.stats;
  return [
    `GOAL DIGGERS · ${date}`,
    `$ ${cash(s.ledger.profit).replace("$", "")}  ·  ${deliveredIntact}/${delivered} intact`,
    `Hill ${hillDeliveries} · Near ${nearDeliveries}`,
    `Cases ${s.loopholes.length}/${LOOPHOLES.length} ${LOOPHOLES.map(l => s.loopholes.includes(l.id) ? "🟥" : "⬜").join("")}`,
    "bad-incentives.vercel.app",
  ].join("\n");
}
