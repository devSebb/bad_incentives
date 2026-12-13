import { createCity, setCityPolicy, stepCity } from "../../../../lib/worlds/clean-city/sim";
import {
  DEFAULT_POLICY,
  LEVERS,
  MAX_MEMOS,
  MAX_NOTCH,
  SHIFT_TICKS,
  type CityMemo,
  type CityPolicy,
  type CityState,
} from "../../../../lib/worlds/clean-city/types";

export type CityEditResult =
  | { status: "pending"; policy: CityPolicy }
  | { status: "appended" | "replaced"; memo: CityMemo; policy: CityPolicy }
  | { status: "refused"; reason: "invalid" | "ended" | "memo-limit" };

export interface CitySession {
  readonly seed: number;
  readonly state: CityState;
  readonly opened: boolean;
  readonly memos: readonly CityMemo[];
  readonly pendingPolicy: CityPolicy;
  open(): boolean;
  editPolicy(policy: unknown): CityEditResult;
  setLever(lever: keyof CityPolicy, notch: number): CityEditResult;
  advance(steps: number): number;
}

const copyPolicy = (policy: CityPolicy): CityPolicy => ({
  clearance: policy.clearance,
  disposal: policy.disposal,
  handoffFine: policy.handoffFine,
  energyFine: policy.energyFine,
});

function validPolicy(value: unknown): value is CityPolicy {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const policy = value as Partial<Record<keyof CityPolicy, unknown>>;
  return LEVERS.every(({ id }) => Number.isInteger(policy[id]) && (policy[id] as number) >= 0 && (policy[id] as number) <= MAX_NOTCH);
}

const invalid: CityEditResult = { status: "refused", reason: "invalid" };

class LiveCitySession implements CitySession {
  private readonly city: CityState;
  private memoLog: readonly CityMemo[] = [];
  private pending: CityPolicy = copyPolicy(DEFAULT_POLICY);
  private isOpen = false;

  constructor(readonly seed: number) {
    this.city = createCity(seed);
  }

  get state(): CityState {
    return this.city;
  }

  get opened(): boolean {
    return this.isOpen;
  }

  get memos(): readonly CityMemo[] {
    return this.memoLog;
  }

  get pendingPolicy(): CityPolicy {
    return copyPolicy(this.pending);
  }

  open(): boolean {
    if (this.isOpen) return false;
    const incentives = copyPolicy(this.pending);
    setCityPolicy(this.city, incentives);
    this.memoLog = [{ tick: 0, incentives }];
    this.isOpen = true;
    return true;
  }

  editPolicy(policy: unknown): CityEditResult {
    if (!validPolicy(policy)) return invalid;
    const incentives = copyPolicy(policy);
    if (!this.isOpen) {
      this.pending = incentives;
      return { status: "pending", policy: copyPolicy(incentives) };
    }
    if (this.city.ended) return { status: "refused", reason: "ended" };

    const tick = this.city.tick;
    const last = this.memoLog[this.memoLog.length - 1];
    const replacing = last?.tick === tick;
    if (!replacing && this.memoLog.length >= MAX_MEMOS) return { status: "refused", reason: "memo-limit" };

    setCityPolicy(this.city, incentives);
    const memo: CityMemo = { tick, incentives: copyPolicy(incentives) };
    this.memoLog = replacing ? [...this.memoLog.slice(0, -1), memo] : [...this.memoLog, memo];
    return { status: replacing ? "replaced" : "appended", memo, policy: copyPolicy(incentives) };
  }

  setLever(lever: keyof CityPolicy, notch: number): CityEditResult {
    if (!LEVERS.some(({ id }) => id === lever) || !Number.isInteger(notch) || notch < 0 || notch > MAX_NOTCH) return invalid;
    const base = this.isOpen ? this.city.policy : this.pending;
    return this.editPolicy({ ...copyPolicy(base), [lever]: notch });
  }

  advance(steps: number): number {
    if (!this.isOpen || !Number.isInteger(steps) || steps <= 0) return 0;
    let stepped = 0;
    while (stepped < steps && !this.city.ended) {
      stepCity(this.city);
      stepped++;
    }
    return stepped;
  }
}

/** One live shift. The wrapped city is the sim's mutable state; memo and policy inputs are copied. */
export function createCitySession(seed: number): CitySession {
  return new LiveCitySession(seed);
}

export interface CityScoreExplanation {
  tick: number;
  progress: number;
  cleanliness: number;
  satisfaction: number;
  /** `10 × (cleanliness + satisfaction)`, scaled while the shift is still accruing. */
  service: number;
  payroll: number;
  power: number;
  binMinutes: number;
  tows: number;
  cost: number;
  score: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100 + 0;

/**
 * The public score arithmetic, recomputed only from state and conditions. The sim rounds
 * cleanliness, satisfaction, battery and total cost to cents before scoring; this follows the
 * same order. Payroll, power, bin minutes and tow fees are kept unrounded here so they reconcile
 * exactly to the city's single rounded cost total before display.
 */
export function explainScore(state: CityState): CityScoreExplanation {
  const { conditions, stats, tick } = state;
  const progress = tick / SHIFT_TICKS;
  const service = 10 * (stats.cleanliness + stats.satisfaction) * tick / SHIFT_TICKS;
  const payroll = conditions.payrollRate * stats.activeTicks;
  const power = conditions.powerPrice * stats.battery;
  const binMinutes = 0.25 * stats.binTicks;
  const tows = 60 * stats.stalls;
  const cost = round2(payroll + power + binMinutes + tows);
  return {
    tick,
    progress,
    cleanliness: stats.cleanliness,
    satisfaction: stats.satisfaction,
    service,
    payroll,
    power,
    binMinutes,
    tows,
    cost,
    score: Math.round(service - cost) + 0,
  };
}
