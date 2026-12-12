import { useId, useState } from "react";
import { findIncidents, runAppeal, shiftNotch, type AppealBranch, type AppealDelta, type AppealResult, type Incident } from "../../lib/sim/appeal";
import { LEVERS, MAX_NOTCH, type LeverId, type ParcelState, type SimEvent } from "../../lib/sim/types";
import { cash, clock, number, type HudSnapshot } from "./model";
import hud from "./hud.module.css";
import styles from "./appeal.module.css";

type Shift = Pick<HudSnapshot, "seed" | "memos">;
export interface AppealState {
  open: boolean;
  incidents: Incident[] | null; // null until the player opens the appeal
  selected: string | null;
  lever: LeverId;
  delta: AppealDelta;
  result: AppealResult | null;
}
export type AppealAction = { type: "toggle" } | { type: "select"; id: string } | { type: "lever"; lever: LeverId }
  | { type: "delta"; delta: AppealDelta } | { type: "run" };
export const CLOSED: AppealState = { open: false, incidents: null, selected: null, lever: LEVERS[0].id, delta: 0, result: null };

/** Every replay happens here, and only as the result of a player's action. It reads the shift and writes nowhere. */
export function appealStep({ seed, memos }: Shift, state: AppealState, action: AppealAction): AppealState {
  const incident = state.incidents?.find(i => i.id === state.selected);
  const allowed = (lever: LeverId, delta: AppealDelta) => !!incident && shiftNotch(incident.incentives[lever], delta) !== null;
  switch (action.type) {
    case "toggle": return { ...state, open: !state.open, incidents: state.incidents ?? findIncidents(seed, memos) };
    case "select": return { ...state, selected: action.id, delta: 0, result: null };
    case "lever": return { ...state, lever: action.lever, delta: allowed(action.lever, state.delta) ? state.delta : 0, result: null };
    case "delta": return allowed(state.lever, action.delta) ? { ...state, delta: action.delta, result: null } : state;
    case "run": return incident ? { ...state, result: runAppeal(seed, memos, incident.id, state.lever, state.delta) } : state;
  }
}

const outcomes: Record<ParcelState, string> = {
  waiting: "Still at the depot", carried: "Still on a robot", delivered: "Delivered intact",
  deliveredDamaged: "Delivered damaged", lost: "Dumped in the canal", expired: "Expired",
};
const leverLabel = (lever: LeverId) => LEVERS.find(l => l.id === lever)!.label;
const signed = (n: number) => `${Math.round(n) > 0 ? "+" : ""}${cash(n)}`;
const decision = (d: AppealBranch["decision"], i: Incident) => d === "door" ? "Carried on to the door"
  : d === "canal" ? "Turned to the canal" : `None: the parcel was not damaged at ${clock(i.tick)}`;

function Events({ events }: { events: SimEvent[] }) {
  return <ol className={styles.events}>{events.map(e => <li key={e.id}><time>{clock(e.tick)}</time><span>{e.text}</span></li>)}</ol>;
}

function Outcome({ incident: i, of }: { incident: Incident; of: Pick<AppealBranch, "decision" | "thought" | "outcome"> & Partial<AppealBranch> }) {
  return <dl className={styles.facts}>
    <div><dt>Decision at {clock(i.tick)}</dt><dd>{decision(of.decision, i)}</dd></div>
    {of.thought && <div><dt>{i.robotName}’s reason</dt><dd>“{of.thought}”</dd></div>}
    <div><dt>Parcel #{i.parcelId}</dt><dd>{outcomes[of.outcome]}</dd></div>
    {of.ledger && <div><dt>Company profit</dt><dd>{cash(of.ledger.profit)}</dd></div>}
    {of.stats && <div><dt>Robot credits</dt><dd>{number(of.stats.robotCredits)}</dd></div>}
  </dl>;
}

function Branch({ id, title, rule, branch, incident }: { id: string; title: string; rule: string; branch: AppealBranch; incident: Incident }) {
  // The parcel's story first; the rest of the robot's shift is one disclosure away.
  const end = branch.thread.map(e => e.parcelId).lastIndexOf(incident.parcelId) + 1;
  const later = branch.thread.slice(end);
  return <section className={styles.branch} aria-labelledby={id}>
    <h5 id={id}>{title}</h5>
    <p>{rule}</p>
    <Outcome incident={incident} of={branch} />
    <span className={hud.overline}>Events after {clock(incident.pauseTick)}</span>
    {end ? <Events events={branch.thread.slice(0, end)} /> : <p>No further events for parcel #{incident.parcelId}.</p>}
    {later.length > 0 && <details><summary>Later events for {incident.robotName} ({later.length})</summary><Events events={later} /></details>}
  </section>;
}

function Verdict({ result }: { result: AppealResult }) {
  if (!("incident" in result)) return <p>That incident is not in this shift.</p>;
  if (result.status === "outOfBounds") return <p>{leverLabel(result.lever)} cannot move that way. It is already at the end of its range.</p>;
  const { incident: i, status } = result;
  return <>
    <p>{status === "noChange" ? <><strong>No change.</strong> The notch is the same, so Keep and Changed are the same replay.</>
      : status === "sameDecision" ? <><strong>Same decision.</strong> The robot made the same choice with this change.</>
      : status === "decisionChanged" ? <><strong>Different decision.</strong> The robot made a different choice with this change.</>
      : <><strong>No decision to compare.</strong> With this change, parcel #{i.parcelId} was not damaged at {clock(i.tick)} in {result.control.decision === "none" ? "either branch" : "the Changed branch"}, so {i.robotName} had no choice to make there.</>}</p>
    <p>Difference in company profit, Changed minus Keep: <b>{signed(result.profitDifference)}</b></p>
    <p>Both branches replay your shift from the start. Keep is your shift as it happened. {status === "noChange" ? "Nothing differs in Changed."
      : `The only difference in Changed is ${leverLabel(result.lever)} at notch ${result.newNotch} from ${clock(i.pauseTick)} until ${
        result.until === null ? "the shift closes" : `your next memo at ${clock(result.until)}`}.`}</p>
  </>;
}

export function AppealView({ state, date, onAction }: { state: AppealState; date?: string; onAction: (action: AppealAction) => void }) {
  const id = useId();
  const { open, incidents, lever, result } = state;
  const incident = incidents?.find(i => i.id === state.selected);
  const notch = incident?.incentives[lever] ?? 0;
  return <section className={styles.appeal} aria-labelledby={`${id}-title`}>
    <div className={hud.statusLine}><h3 id={`${id}-title`}>Appeal an incident</h3><span className={hud.stamp}>Unranked</span></div>
    <p>Change one incentive and see what happens to a damaged parcel. Your score and leaderboard entry stay the same.</p>
    <button type="button" className={styles.toggle} aria-expanded={open} aria-controls={`${id}-panel`} onClick={() => onAction({ type: "toggle" })}>
      {open ? "Close the appeal" : "Appeal an incident (unranked)"}
    </button>
    <div id={`${id}-panel`} hidden={!open}>
      {incidents && !incidents.length && <p role="status">No damaged parcels this shift, so there is no incident to appeal.</p>}
      {!!incidents?.length && <>
        <h4 id={`${id}-incidents`}>Damaged parcels{date ? ` on ${date}` : ""}</h4>
        <ol className={styles.incidents} aria-labelledby={`${id}-incidents`}>{incidents.map(i => <li key={i.id}>
          <button type="button" aria-pressed={i.id === state.selected} onClick={() => onAction({ type: "select", id: i.id })}>
            <time>{clock(i.tick)}</time><span>{i.robotName} · parcel #{i.parcelId} · damaged on the construction shortcut</span>
          </button>
        </li>)}</ol>
      </>}
      {incident && <>
        <h4>Paused at {clock(incident.pauseTick)}</h4>
        <p>{incident.robotName} is carrying {incident.fragile ? "fragile " : ""}parcel #{incident.parcelId} at {incident.pace === "sprint" ? "a sprint" : "cruising pace"}.
          One step later, at {clock(incident.tick)}, the construction shortcut damages it and {incident.robotName} chooses between the door and the canal.</p>
        <span className={hud.overline}>Policy in force</span>
        <ul className={styles.policy}>{LEVERS.map(l => <li key={l.id}><span>{l.label}</span><b>notch {incident.incentives[l.id]} of {MAX_NOTCH}</b></li>)}</ul>
        <h4>As it happened</h4>
        <Outcome incident={incident} of={incident.original} />
        <fieldset className={styles.rule}>
          <legend>Change one rule</legend>
          <p>One lever moves one notch at {clock(incident.pauseTick)} and stays there until your next memo. No memo is issued for it, so there is no memo fee and nothing else differs.</p>
          <fieldset><legend>Lever</legend><div className={styles.options}>{LEVERS.map(l => <label key={l.id}>
            <input type="radio" name={`${id}-lever`} value={l.id} checked={lever === l.id} onChange={() => onAction({ type: "lever", lever: l.id })} />
            <span>{l.label} <small>notch {incident.incentives[l.id]}</small></span>
          </label>)}</div></fieldset>
          <fieldset><legend>Direction</legend><div className={styles.options}>{([-1, 0, 1] as const).map(delta => {
            const next = shiftNotch(notch, delta), step = delta > 0 ? "+1 notch" : "−1 notch";
            return <label key={delta}>
              <input type="radio" name={`${id}-direction`} value={delta} checked={state.delta === delta} disabled={next === null} onChange={() => onAction({ type: "delta", delta })} />
              <span>{delta === 0 ? `No change: stays at notch ${notch}` : next === null ? `${step}: unavailable, already at notch ${notch}` : `${step}: from ${notch} to ${next}`}</span>
            </label>;
          })}</div></fieldset>
          <p>{leverLabel(lever)}: current notch {notch}, new notch {notch + state.delta}{state.delta === 0 && " (no change)"}.</p>
          <button type="button" className={`${hud.primary} ${styles.run}`} onClick={() => onAction({ type: "run" })}>Replay from {clock(incident.pauseTick)}</button>
        </fieldset>
        {result && <h4>What happened next</h4>}
        <div className={styles.verdict} role="status" aria-live="polite">{result && <Verdict result={result} />}</div>
        {result && "control" in result && <div className={styles.branches}>
          <Branch id={`${id}-keep`} title="Keep" incident={result.incident} branch={result.control}
            rule={`Nothing changed. ${leverLabel(result.lever)} stays at notch ${result.notch}.`} />
          <Branch id={`${id}-changed`} title="Changed" incident={result.incident} branch={result.change}
            rule={result.delta === 0 ? `${leverLabel(result.lever)} stays at notch ${result.notch}.`
              : `${leverLabel(result.lever)} moves from notch ${result.notch} to ${result.newNotch}.`} />
        </div>}
      </>}
    </div>
  </section>;
}

export function Appeal({ s, date }: { s: Shift; date?: string }) {
  const [state, setState] = useState(CLOSED);
  return <AppealView state={state} date={date} onAction={action => setState(appealStep(s, state, action))} />;
}
