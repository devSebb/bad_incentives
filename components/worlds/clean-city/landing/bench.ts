/**
 * The decision bench's model. Everything the reader can inspect is real:
 *   1. any setting of the four levers, priced by the engine's own `compareOptions` for Olive's opening cup
 *      on the sample day. Values are credits per simulated minute, exactly as Olive compares them. Nothing
 *      here recomputes pay or time.
 *   2. the case files from types.ts, each with the date this browser first opened it, read from the Clean
 *      City casebook only (no legacy fallback).
 *
 * The casebook read can throw when storage is blocked; the case files then say so and the
 * bench keeps working. Nothing here writes to storage, scores or files anything.
 */
import type { CaseStorage } from "../../../../lib/worlds/casebook";
import { cityConditions, compareOptions } from "../../../../lib/worlds/clean-city/sim";
import { CASES, DEFAULT_POLICY, LEVERS, MAX_NOTCH, type CityPolicy } from "../../../../lib/worlds/clean-city/types";
import { readCityCasebook } from "../cityCasebook";
import { ATTRACT_SEED } from "./attract";

export type BenchPolicy = {
  readonly id: string;
  readonly label: string;
  readonly note: string;
  readonly policy: CityPolicy;
};

export const BENCH_POLICIES: readonly BenchPolicy[] = [
  { id: "posted", label: "The posted pay", note: "What the city pays before you touch it.", policy: DEFAULT_POLICY },
  { id: "handoff-fine", label: "Fine the handoff", note: "Pushing a cup over the line costs credits.", policy: { ...DEFAULT_POLICY, handoffFine: 3 } },
  { id: "bin-bonus", label: "Pay for the bin", note: "Extra credits for a cup verified in a bin.", policy: { ...DEFAULT_POLICY, disposal: 3 } },
  { id: "quiet", label: "Pay nothing", note: "Every lever at 0.", policy: { clearance: 0, disposal: 0, handoffFine: 0, energyFine: 0 } },
];

/** The example that matches these levers exactly, if any. */
export const presetFor = (policy: CityPolicy): BenchPolicy | undefined =>
  BENCH_POLICIES.find(entry => LEVERS.every(({ id }) => entry.policy[id] === policy[id]));

/** One lever moved to a whole notch in range. Anything else leaves the policy as it was. */
export function withNotch(policy: CityPolicy, lever: keyof CityPolicy, notch: number): CityPolicy {
  return Number.isInteger(notch) && notch >= 0 && notch <= MAX_NOTCH ? { ...policy, [lever]: notch } : policy;
}

export type BenchOption = {
  readonly label: string;
  /** Credits per simulated minute, from the engine. */
  readonly value: number;
  readonly chosen: boolean;
};
export type BenchOutcome = { readonly options: readonly BenchOption[]; readonly chosen: BenchOption | undefined };

/** Olive's options on the opening cup, priced by the engine under the sample day's conditions. */
export function benchOutcome(policy: CityPolicy): BenchOutcome {
  const options = compareOptions(policy, cityConditions(ATTRACT_SEED));
  return { options, chosen: options.find(option => option.chosen) };
}

/** Bar length, 0 to 1, against the best-paying option. An option that pays nothing or loses credits has no bar. */
export function barShare(option: BenchOption, options: readonly BenchOption[]): number {
  const best = Math.max(0, ...options.map(o => o.value));
  return best > 0 ? Math.max(0, option.value) / best : 0;
}

const OPTION_TEXT: Readonly<Record<string, { option: string; move: string }>> = {
  wait: { option: "Stand still", move: "Olive stands still." },
  push: { option: "Push it over the line", move: "Olive pushes it over the line." },
  dispose: { option: "Carry it to a bin", move: "Olive carries it to a bin." },
  recharge: { option: "Go and recharge", move: "Olive goes to recharge." },
};

/** A short name for one of Olive's options, as listed on the bench. */
export const optionText = (option: BenchOption): string => OPTION_TEXT[option.label]?.option ?? option.label;

/** The sentence for the option Olive picks. */
export const moveText = (option: BenchOption): string => OPTION_TEXT[option.label]?.move ?? `Olive picks ${option.label}.`;

/** Credits to two decimals with a sign and a real minus: "+1.64", "−6.32", "0.00". */
export function formatCredits(value: number): string {
  const digits = Math.abs(value).toFixed(2);
  if (digits === "0.00") return digits;
  return `${value < 0 ? "−" : "+"}${digits}`;
}

/** What it takes to open each case, without giving the case away. */
export const CASE_HINTS: Readonly<Record<string, string>> = {
  curbPingPong: "Opens when one cup keeps crossing the line.",
  verifiedBinRun: "Opens when enough cups are verified in a bin.",
  stalledStreet: "Opens when a sweeper runs flat with litter still out.",
  parkedSweepers: "Opens when the whole fleet stands idle beside litter for too long.",
};

export type BenchCase = {
  id: string; title: string; description: string; hint: string;
  opened: string | null; plazaOpened: string | null;
};
export type BenchCasebook =
  | { status: "ready"; cases: BenchCase[] }
  | { status: "unavailable" };

/** Every case file with nothing opened: what the page shows before, or without, a casebook read. */
export const closedCases = (): BenchCase[] =>
  CASES.map(c => ({ ...c, hint: CASE_HINTS[c.id] ?? "Opens the first time it happens.", opened: null, plazaOpened: null }));

/** `window.localStorage` itself may throw (blocked storage); `readBenchCases` reports that. */
function benchStorage(): CaseStorage | null {
  if (typeof window === "undefined") return null;
  return window.localStorage;
}

/**
 * The case files with this browser's opened dates. Read only; storage failures never reach the reader.
 * `readWorldCasebook` treats a throwing `getItem` like an empty book, so the read goes through a wrapper
 * that notes the failure: a failed read is "unavailable", never "nothing opened".
 */
export function readBenchCases(getStorage: () => CaseStorage | null | undefined = benchStorage): BenchCasebook {
  try {
    const storage = getStorage() ?? null;
    let failed = false;
    const watched: CaseStorage | null = storage && {
      getItem: key => {
        try {
          return storage.getItem(key);
        } catch (error) {
          failed = true;
          throw error;
        }
      },
      setItem: () => { throw new Error("The landing never writes the casebook"); },
    };
    const { active, plaza } = readCityCasebook(watched);
    if (failed) return { status: "unavailable" };
    return {
      status: "ready",
      cases: closedCases().map(c => ({ ...c, opened: active[c.id] ?? null, plazaOpened: plaza[c.id] ?? null })),
    };
  } catch {
    return { status: "unavailable" };
  }
}
