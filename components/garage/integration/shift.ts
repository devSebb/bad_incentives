import type { SaveAction } from "../../../lib/account/types";
import { EMPTY, recordCompletion, recordFiling, type Change, type Completion } from "../../../lib/garage";
import type { SimState } from "../../../lib/sim/types";
import type { Contest } from "../../../lib/worlds/catalog";
import type { CitySession } from "../../worlds/clean-city/shift/session";
import { receiptMatches } from "../../worlds/depot/filing";
import type { Filing } from "../../hud/player";
import { trackShiftWrite } from "./pending";

/** All a private save ever sends. The server replays it, so no score, case or credit goes with it. */
export type ClosedShift = Readonly<Pick<SaveAction, "contest" | "memos">>;
/** `local` and `ranked` are this browser's record. `shift` is only there for the player to save privately, if they ask. */
export type ShiftReward = { local: Change; savingFiling?: boolean; ranked?: Change; shift?: ClosedShift };

// Copy only the closing facts. Neither a later restart nor an appeal can edit this timeline.
export function depotCompletion(contest: Contest | null, before: SimState["phase"], state: SimState): Completion | null {
  if (!contest || before !== "running" || state.phase !== "ended") return null;
  return {
    contest,
    memos: state.memos.map(({ tick, incentives }) => ({ tick, incentives: { ...incentives } })),
    cases: [...state.loopholes],
    robots: state.robots.map(({ name, credits }) => ({ name, credits })),
    profit: state.ledger.profit,
    robotCredits: state.stats.robotCredits,
  };
}

export function cityCompletion(contest: Contest, { state, memos }: CitySession): Completion {
  return {
    contest,
    memos: memos.map(({ tick, incentives }) => ({ tick, incentives: { ...incentives } })),
    cases: [...state.cases],
    robots: state.sweepers.map(({ name, credits, disposed, handoffs }) => ({ name, credits, binned: disposed, handoffs })),
  };
}

function closedShift({ contest: { world, date, scenario, simVersion }, memos }: Completion): ClosedShift {
  const copy = structuredClone(memos);
  for (const memo of copy) {
    Object.freeze(memo.incentives);
    Object.freeze(memo);
  }
  return Object.freeze({ contest: Object.freeze({ world, date, scenario, simVersion }), memos: Object.freeze(copy) });
}

async function save(write: () => Promise<Change>): Promise<Change> {
  try {
    return await write();
  } catch {
    // Optional browser storage must never turn a successful board submission into a retry.
    return { status: "blocked", progress: EMPTY, unlocked: [] };
  }
}

const counted = (change: Change) => change.status === "saved" || change.status === "duplicate";

/** Only the submitting Depot stage keeps the returned callback. Never delay the board on storage. */
export function saveShift(input: Completion, current: () => boolean, show: (reward: ShiftReward) => void) {
  const shift = closedShift(input); // Taken now. It must not wait on storage, which may be blocked.
  let filingQueued = false;
  const completion = trackShiftWrite(save(() => recordCompletion(input)));
  void completion.then(local => {
    // A queued filing owns the next update: don't briefly enable navigation between writes.
    if (current() && (!filingQueued || !counted(local))) show({ local, shift });
  });

  return async (receipt: Filing) => {
    if (!current() || input.contest.world !== "depot" || "error" in receipt || !receiptMatches(input.contest, receipt)) return;
    // After acceptance a restart may suppress UI, but must not discard this shift's filing.
    filingQueued = true;
    // Track the whole chain now, including the wait for the completion lock.
    return trackShiftWrite(completion.then(async local => {
      if (!counted(local)) return;
      if (current()) show({ local, shift, savingFiling: true });
      // The Garage validates rank, cents and cases against this same completion.
      const ranked = await save(() => recordFiling(input, receipt));
      if (current()) show({ local, shift, ranked });
    }));
  };
}
