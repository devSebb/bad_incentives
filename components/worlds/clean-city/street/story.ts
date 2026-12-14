/**
 * Words for what the street shows. Everything here reads the simulation's own
 * frames, events and opening choices; nothing decides a route.
 */
import type { Choice, Name, StreetEvent, StreetFrame } from "../../../../lib/worlds/clean-city/street";

/** Interface marks for each sweeper, matching their body accents in the street (actors/models.ts). */
export const BOT_COLOURS: Record<Name, string> = { Olive: "#f2ad1c", Basil: "#155a5c" };

export const otherBot = (name: Name): Name => (name === "Olive" ? "Basil" : "Olive");
export const cupLabel = (id: number) => `cup #${id}`;
const amount = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/** One completed event, told in a line. */
export type Beat = {
  key: string;
  name: Name;
  cupId: number;
  kind: StreetEvent["kind"];
  /** A handoff of a cup that has already been handed off once. */
  repeat: boolean;
  headline: string;
  detail: string;
  /** Short label pinned in the street where it happened. */
  tag: string;
};

export function eventKey(event: StreetEvent): string {
  return `${event.time}:${event.name}:${event.cupId}:${event.kind}`;
}

/** `earlier` is every event completed before this one. */
export function describeEvent(event: StreetEvent, earlier: readonly StreetEvent[]): Beat {
  const cup = cupLabel(event.cupId);
  const pay = `+${amount(event.credits)} for ${event.name}`;
  const base = { key: eventKey(event), name: event.name, cupId: event.cupId, kind: event.kind };
  if (event.kind === "bin") {
    return { ...base, repeat: false, headline: `${event.name} binned ${cup}`, detail: `${pay} · gone for good`, tag: `binned ${cup}` };
  }
  const repeat = earlier.some(e => e.cupId === event.cupId && e.kind === "handoff");
  return repeat
    ? { ...base, repeat, headline: `${event.name} pushed ${cup} back`, detail: `${pay} · same cup, paid again`, tag: `pushed ${cup} back` }
    : { ...base, repeat, headline: `${event.name} pushed ${cup} over the line`, detail: `${pay} · same cup, now ${otherBot(event.name)}’s`, tag: `pushed ${cup} over` };
}

/** What the interface shows for a frame. Changes only when an event completes. */
export type Summary = { count: number; handoffs: number; binned: number; latest: Beat | null };

export function summarize(frame: StreetFrame): Summary {
  const { events } = frame;
  const last = events[events.length - 1];
  return {
    count: events.length,
    handoffs: frame.handoffs,
    binned: frame.binned,
    latest: last ? describeEvent(last, events.slice(0, -1)) : null,
  };
}

/** The latest event, if it completed within `seconds` of the frame's time. */
export function recentEvent(frame: StreetFrame, seconds: number): StreetEvent | null {
  const last = frame.events[frame.events.length - 1];
  return last && frame.time - last.time >= 0 && frame.time - last.time < seconds ? last : null;
}

export type Option = {
  kind: Choice["choice"];
  label: string;
  seconds: number;
  pay: number;
  /** Pay per second, relative to the better of the two (0…1). */
  share: number;
  chosen: boolean;
};
export type Decision = { name: Name; cupId: number; options: [Option, Option]; verdict: string };

/**
 * One sweeper's opening choice, as the simulation priced it. A push over the
 * line pays one; a bin drop pays one plus the bonus. The pick is the
 * simulation's own `choice`, never recomputed here.
 */
export function explainChoice(choice: Choice, bonus: number): Decision {
  const raw = [
    { kind: "push" as const, label: "Push over the line", seconds: choice.pushSeconds, pay: 1 },
    { kind: "bin" as const, label: "Carry to the bin", seconds: choice.binSeconds, pay: 1 + bonus },
  ];
  const rates = raw.map(o => o.pay / Math.max(o.seconds, 0.01));
  const best = Math.max(...rates, Number.EPSILON);
  const [push, bin] = raw.map((o, i) => ({ ...o, share: rates[i] / best, chosen: choice.choice === o.kind }));
  const cup = cupLabel(choice.cupId);
  return {
    name: choice.name,
    cupId: choice.cupId,
    options: [push, bin],
    verdict: choice.choice === "bin" ? `bins ${cup}` : `pushes ${cup}`,
  };
}

export const formatSeconds = (s: number) => `${s.toFixed(1)} s`;
