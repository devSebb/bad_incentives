import { LEVERS, type Ledger, type LoopholeId, type SimState } from "../../lib/sim/types";
export { clockLabel as clock } from "../../lib/sim";

export const number = (n: number) => Math.round(n).toLocaleString("en-US");
export const cash = (n: number) => `${n < 0 && Math.round(Math.abs(n)) > 0 ? "−" : ""}$${number(Math.abs(n))}`;
export const rows: [keyof Omit<Ledger, "profit">, string][] = [
  ["revenue", "Revenue"], ["refunds", "Refunds"], ["lostValue", "Lost parcels"], ["lateFees", "Late fees"],
  ["expired", "Expired"], ["energyCost", "Energy"], ["towFees", "Tows"], ["payroll", "Payroll"], ["memoFees", "Memo fees"],
];

/** Copy only HUD fields: the engine mutates in place and its world is much larger. */
export function snapshot(s: SimState, previous?: HudSnapshot): HudSnapshot {
  const sameShift = previous && previous.seed === s.seed && previous.tick <= s.tick && !(previous.phase === "ended" && s.phase !== "ended");
  const pins = sameShift ? { ...previous.pins } : {};
  for (const event of s.events) if (event.kind === "loophole" && event.loophole) pins[event.loophole] = event.tick;
  const history = sameShift ? [...previous.history] : [];
  if (!history.length || s.tick - history[history.length - 1].tick >= 10) {
    history.push({ tick: s.tick, value: s.stats.robotCredits });
  }
  return {
    seed: s.seed, tick: s.tick, phase: s.phase, incentives: { ...s.incentives }, ledger: { ...s.ledger },
    stats: { ...s.stats }, loopholes: [...s.loopholes], events: s.events.slice(-5).reverse(),
    memoTicks: s.memos.map(m => m.tick), pins, history: history.slice(-30),
  };
}
export interface HudSnapshot extends Pick<SimState, "seed" | "tick" | "phase" | "incentives" | "ledger" | "stats" | "loopholes" | "events"> {
  memoTicks: number[];
  pins: Partial<Record<LoopholeId, number>>;
  history: { tick: number; value: number }[];
}
export const policyKey = (s: HudSnapshot) => `${s.seed}/${s.memoTicks.length}/${LEVERS.map(l => s.incentives[l.id]).join("")}`;

export const MEMO_LIMIT = 80; // Includes the opening policy.
export function canIssuePolicy(live: SimState, opening: boolean) {
  return live.phase === "running" && (opening ? live.tick === 0 : live.tick > 0 && live.memos.length < MEMO_LIMIT);
}
