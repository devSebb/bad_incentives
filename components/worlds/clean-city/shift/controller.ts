import { MAX_MEMOS, MAX_NOTCH, type CityPolicy } from "../../../../lib/worlds/clean-city/types";
import type { CaseStorage } from "../../../../lib/worlds/casebook";
import { createStepClock, type StepClock } from "../../../stepClock";
import { CASEBOOK_KEY, readCityCasebook, recordCityCases } from "../cityCasebook";
import { createCitySession, type CitySession } from "./session";

export const SPEEDS = [1, 2, 3] as const;
export type ShiftSpeed = (typeof SPEEDS)[number];
/** Shift minutes per real second at 1×. One tick is one minute. */
export const TICKS_PER_SECOND = 4;
const MAX_STEPS_PER_FRAME = 8;

export { CASEBOOK_KEY, CASEBOOK_SPEC } from "../cityCasebook";

export type ShiftPhase = "ready" | "running" | "paused" | "ended";

/**
 * What happened to this shift's case files in the browser casebook.
 * `unchanged` means there was nothing new to write and the casebook was readable.
 * `skipped` means the shift was told to keep nothing, so storage was never opened.
 */
export type CasebookSave =
  | { status: "pending" }
  | { status: "saved"; added: readonly string[] }
  | { status: "unchanged" }
  | { status: "failed" }
  | { status: "skipped" };

export interface ShiftSnapshot {
  readonly phase: ShiftPhase;
  readonly tick: number;
  readonly speed: ShiftSpeed;
  readonly memoCount: number;
  readonly policy: CityPolicy;
  /** Why the last lever change was refused; empty otherwise. */
  readonly notice: string;
  /** Text for the polite live region. */
  readonly announcement: string;
  readonly casebook: CasebookSave;
}

/** Browser services the shift needs, injected so the controller runs and tests without a DOM. */
export interface ShiftEnv {
  requestFrame(callback: (now: number) => void): number;
  cancelFrame(handle: number): void;
  hidden(): boolean;
  subscribeVisibility(listener: () => void): () => void;
  /** May return null, or throw, where storage is blocked. */
  storage(): CaseStorage | null;
}

export interface ShiftController {
  readonly session: CitySession;
  subscribe(listener: () => void): () => void;
  getSnapshot(): ShiftSnapshot;
  open(): void;
  togglePause(): void;
  setSpeed(speed: number): void;
  setLever(lever: keyof CityPolicy, notch: number): void;
  /** Starts the frame loop and the hidden-tab pause. Returns the matching detach. Safe to repeat. */
  attach(): () => void;
}

const FAILED: CasebookSave = { status: "failed" };
const UNCHANGED: CasebookSave = { status: "unchanged" };
const SKIPPED: CasebookSave = { status: "skipped" };

/**
 * Writes the shift's case files to the browser casebook and reports only what it can confirm.
 * `recordWorldCases` reads through failed `getItem` calls as an empty book, so a blocked read is
 * probed first, and every added case is read back before the shift calls it saved.
 */
export function saveShiftCases(getStorage: () => CaseStorage | null, ids: readonly string[], date: string): CasebookSave {
  try {
    const storage = getStorage();
    if (!storage) return FAILED;
    storage.getItem(CASEBOOK_KEY);
    const result = recordCityCases(storage, ids, date);
    if (!result.saved) return FAILED;
    if (result.added.length === 0) return UNCHANGED;
    storage.getItem(CASEBOOK_KEY);
    const { active } = readCityCasebook(storage);
    return result.added.every(id => active[id] === date) ? { status: "saved", added: result.added } : FAILED;
  } catch {
    // Privacy settings can make any storage access throw. The local result still completes; the
    // result screen says the case files were not saved rather than implying they were.
    return FAILED;
  }
}

function refusalNotice(reason: "invalid" | "ended" | "memo-limit"): string {
  if (reason === "memo-limit") return `Memo limit reached (${MAX_MEMOS}). Your current policy stays in effect.`;
  if (reason === "ended") return "The shift is over; the levers are closed.";
  return `Each lever takes a whole notch from 0 to ${MAX_NOTCH}.`;
}

const isSpeed = (value: number): value is ShiftSpeed => (SPEEDS as readonly number[]).includes(value);

export function createShiftController({ seed, date, env, persist = true }: {
  seed: number;
  date: string;
  env: ShiftEnv;
  persist?: boolean;
}): ShiftController {
  const session = createCitySession(seed);
  const listeners = new Set<() => void>();
  let snapshot: ShiftSnapshot = {
    phase: "ready",
    tick: 0,
    speed: 2,
    memoCount: 0,
    policy: session.pendingPolicy,
    notice: "",
    announcement: "",
    casebook: { status: "pending" },
  };
  let attachments = 0;
  let frame: number | null = null;
  let clock: StepClock = createStepClock(MAX_STEPS_PER_FRAME);

  const update = (patch: Partial<ShiftSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    for (const listener of [...listeners]) listener();
  };

  const stopLoop = () => {
    if (frame === null) return;
    env.cancelFrame(frame);
    frame = null;
  };

  const finish = () => {
    if (snapshot.phase === "ended") return;
    stopLoop();
    const casebook = persist ? saveShiftCases(() => env.storage(), session.state.cases, date) : SKIPPED;
    update({ phase: "ended", tick: session.state.tick, casebook, notice: "", announcement: "" });
  };

  const step = (now: number) => {
    frame = null;
    if (attachments === 0 || snapshot.phase !== "running") return;
    const steps = clock.advance(now, TICKS_PER_SECOND * snapshot.speed);
    if (steps > 0) session.advance(steps);
    if (session.state.ended) {
      finish();
      return;
    }
    if (session.state.tick !== snapshot.tick) update({ tick: session.state.tick });
    frame = env.requestFrame(step);
  };

  const startLoop = () => {
    if (attachments === 0 || snapshot.phase !== "running" || frame !== null) return;
    clock = createStepClock(MAX_STEPS_PER_FRAME); // a resumed shift never catches up the paused time
    frame = env.requestFrame(step);
  };

  const pause = (announcement: string) => {
    if (snapshot.phase !== "running") return;
    stopLoop();
    update({ phase: "paused", announcement });
  };

  const onVisibility = () => {
    if (env.hidden()) pause("Paused while the tab was hidden");
  };

  return {
    session,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
    open() {
      if (snapshot.phase !== "ready" || !session.open()) return;
      const hidden = env.hidden();
      update({
        phase: hidden ? "paused" : "running",
        memoCount: session.memos.length,
        policy: { ...session.state.policy },
        notice: "",
        announcement: hidden ? "Shift open, paused" : "Shift open",
      });
      startLoop();
    },
    togglePause() {
      if (snapshot.phase === "running") {
        pause("Paused");
      } else if (snapshot.phase === "paused") {
        update({ phase: "running", announcement: "Resumed" });
        startLoop();
      }
    },
    setSpeed(speed) {
      if (snapshot.phase === "ended" || !isSpeed(speed) || speed === snapshot.speed) return;
      update({ speed });
    },
    setLever(lever, notch) {
      if (snapshot.phase === "ended") return;
      const result = session.setLever(lever, notch);
      if (result.status === "refused") {
        const notice = refusalNotice(result.reason);
        update({ notice, announcement: notice });
        return;
      }
      update({ policy: result.policy, memoCount: session.memos.length, notice: "" });
    },
    attach() {
      attachments++;
      const stopVisibility = env.subscribeVisibility(onVisibility);
      startLoop();
      let detached = false;
      return () => {
        if (detached) return;
        detached = true;
        attachments--;
        stopVisibility();
        if (attachments === 0) stopLoop();
      };
    },
  };
}
