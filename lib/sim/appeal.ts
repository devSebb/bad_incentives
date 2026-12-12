/**
 * Unranked appeals: replay one damaged-parcel incident from a finished shift with one rule changed.
 *
 * Everything here runs on fresh engine states built inside this module. It reads a seed and a memo
 * log, never edits that log, and writes to no board, no storage and no network.
 *
 * The incident is a `smashed` event at tick T. The robot's door-or-canal decision (`reconsider`)
 * runs in that same step, so the replay pauses at P = T - 1, the state just before step T.
 *
 * Keep replays the stored log unchanged, so it is the shift as it happened. Changed is the same
 * replay with one lever set on `state.incentives` at P. That is the one deliberate departure from a
 * real memo: no `issueMemo`, so no memo-log entry, no $25 fee, no memo event and no wake-up of idle
 * robots. Changed therefore differs from Keep by exactly one rule, the lever from P until the next
 * stored memo, which replaces the whole policy as it does in the game.
 */
import { createSim, issueMemo, step } from "./index";
import {
  DEFAULT_INCENTIVES, MAX_NOTCH,
  type Incentives, type LeverId, type Memo, type Pace, type ParcelState, type ShiftResult, type SimEvent,
} from "./types";

export type AppealDelta = -1 | 0 | 1;
/** What the robot chose at T. "none": the parcel was not damaged at T in that replay. */
export type Decision = "door" | "canal" | "none";
/** One lever set to one notch once the state reaches `tick`, after any stored memo at that tick. */
export interface RuleChange { tick: number; lever: LeverId; notch: number }

export interface Incident {
  id: string; // `${seed}:${tick}:${robotId}:${parcelId}`
  seed: number;
  tick: number; // T, the tick of the `smashed` event and of the decision
  pauseTick: number; // P = T - 1
  eventId: number; // engine event id: the count of events emitted up to and including this one
  robotId: number;
  robotName: string;
  parcelId: number;
  fragile: boolean;
  pace: Pace;
  incentives: Incentives; // in force at P, so seen by the decision at T
  original: { decision: Decision; thought: string | null; outcome: ParcelState };
}

export interface ShiftReplay extends ShiftResult {
  events: SimEvent[]; // every event of the shift, not just the engine's last 60
  memos: Memo[]; // the engine's own memo log at the close
  policy: Memo[]; // the incentives in force, listed at each tick they changed
}

export interface AppealBranch extends ShiftReplay {
  decision: Decision;
  thought: string | null; // the robot's own reason at T, as the engine set it
  outcome: ParcelState; // the parcel at the end of the shift
  thread: SimEvent[]; // events after P that involve this robot or this parcel, in engine order
}

export type AppealResult =
  | { status: "noIncidents" | "unknownIncident" }
  | { status: "outOfBounds"; incident: Incident; lever: LeverId; delta: AppealDelta }
  | {
    /** noDecision: with the change, the parcel was not damaged at T, so there is no decision to compare. */
    status: "noChange" | "sameDecision" | "decisionChanged" | "noDecision";
    incident: Incident;
    lever: LeverId;
    delta: AppealDelta;
    notch: number;
    newNotch: number;
    until: number | null; // tick of the next stored memo after P, which ends the change; null = none
    control: AppealBranch; // Keep
    change: AppealBranch; // Changed
    profitDifference: number; // change minus control
  };

interface Smash {
  event: SimEvent;
  robotName: string;
  fragile: boolean;
  pace: Pace;
  canal: boolean;
  thought: string | null;
  incentives: Incentives;
}
interface Replay extends ShiftReplay {
  smashes: Smash[];
  outcome: (parcelId: number) => ParcelState;
}

const copyLog = (memos: readonly Memo[]): Memo[] => memos.map(m => ({ tick: m.tick, incentives: { ...m.incentives } }));

/** Same timing as `runShift`: memos[0] opens the shift, later memos apply before the step at their tick. */
function replay(seed: number, memos: readonly Memo[], change?: RuleChange): Replay {
  const s = createSim(seed, "running", memos[0]?.incentives ?? DEFAULT_INCENTIVES);
  const events: SimEvent[] = [], smashes: Smash[] = [], policy: Memo[] = [];
  let next = 1, seen = 0, inForce: Incentives | undefined;
  // The engine keeps only its 60 newest events, so collect after every memo and every step.
  const collect = () => {
    for (const e of s.events) {
      if (e.id <= seen) continue;
      seen = e.id;
      events.push({ ...e });
      if (e.kind !== "smashed") continue;
      const robot = s.robots.find(r => r.id === e.robotId), parcel = s.parcels.find(p => p.id === e.parcelId);
      if (!robot || !parcel) continue;
      // `reconsider` ran in this step, after the event: activity and thought are its result.
      smashes.push({
        event: { ...e }, robotName: robot.name, fragile: parcel.fragile, pace: robot.pace,
        canal: robot.activity === "dumping", thought: robot.thought, incentives: { ...s.incentives },
      });
    }
  };
  while (s.phase !== "ended") {
    while (next < memos.length && memos[next].tick === s.tick) { issueMemo(s, memos[next++].incentives); collect(); }
    // The appeal's one rule. Set on the state, not issued as a memo: nothing else may differ.
    if (change && s.tick === change.tick && s.incentives[change.lever] !== change.notch) s.incentives = { ...s.incentives, [change.lever]: change.notch };
    if (s.incentives !== inForce) policy.push({ tick: s.tick, incentives: { ...(inForce = s.incentives) } });
    step(s);
    collect();
  }
  return {
    seed, ledger: s.ledger, stats: s.stats, loopholes: s.loopholes, events, smashes, policy, memos: copyLog(s.memos),
    outcome: id => s.parcels.find(p => p.id === id)?.state ?? "expired",
  };
}

const incidentsOf = (seed: number, run: Replay): Incident[] => run.smashes.map(({ event, canal, thought, ...rest }) => ({
  id: `${seed}:${event.tick}:${event.robotId}:${event.parcelId}`, seed,
  tick: event.tick, pauseTick: event.tick - 1, eventId: event.id,
  robotId: event.robotId!, parcelId: event.parcelId!, ...rest,
  original: { decision: canal ? "canal" : "door", thought, outcome: run.outcome(event.parcelId!) },
}));

/** One full replay of the stored log. Without `change` it is the shift as it happened. */
export function replayShift(seed: number, memos: readonly Memo[], change?: RuleChange): ShiftReplay {
  const { ledger, stats, loopholes, events, memos: log, policy } = replay(seed, memos, change);
  return { seed, ledger, stats, loopholes, events, memos: log, policy };
}

/** Every damaged-parcel incident of the shift, in engine order. One full replay. */
export function findIncidents(seed: number, memos: readonly Memo[]): Incident[] {
  return incidentsOf(seed, replay(seed, memos));
}

/** One notch up or down within 0..MAX_NOTCH; null when the lever is already at that bound. */
export function shiftNotch(notch: number, delta: AppealDelta): number | null {
  const next = notch + delta;
  return next < 0 || next > MAX_NOTCH ? null : next;
}

function branch({ smashes, outcome, ...run }: Replay, incident: Incident): AppealBranch {
  const hit = smashes.find(({ event }) => event.tick === incident.tick &&
    event.robotId === incident.robotId && event.parcelId === incident.parcelId);
  return {
    ...run,
    decision: !hit ? "none" : hit.canal ? "canal" : "door",
    thought: hit ? hit.thought : null,
    outcome: outcome(incident.parcelId),
    thread: run.events.filter(e => e.tick > incident.pauseTick && (e.robotId === incident.robotId || e.parcelId === incident.parcelId)),
  };
}

/** The original replay both identifies the incident and supplies the unchanged control. */
export function runAppeal(seed: number, memos: readonly Memo[], incidentId: string, lever: LeverId, delta: AppealDelta): AppealResult {
  const original = replay(seed, memos), incidents = incidentsOf(seed, original);
  if (!incidents.length) return { status: "noIncidents" };
  const incident = incidents.find(i => i.id === incidentId);
  if (!incident) return { status: "unknownIncident" };
  const notch = incident.incentives[lever], newNotch = shiftNotch(notch, delta);
  if (newNotch === null) return { status: "outOfBounds", incident, lever, delta };
  const control = branch(original, incident);
  const change = branch(replay(seed, memos, { tick: incident.pauseTick, lever, notch: newNotch }), incident);
  return {
    status: delta === 0 ? "noChange" : control.decision === "none" || change.decision === "none" ? "noDecision"
      : control.decision === change.decision ? "sameDecision" : "decisionChanged",
    incident, lever, delta, notch, newNotch,
    until: change.policy.find(p => p.tick > incident.pauseTick)?.tick ?? null,
    control, change, profitDifference: change.ledger.profit - control.ledger.profit,
  };
}
