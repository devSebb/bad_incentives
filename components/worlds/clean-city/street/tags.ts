/**
 * Which event the city map labels. A busy fleet finishes something every second or so, so one label shows
 * at a time and stays long enough to read before the next may replace it.
 */
import type { FleetEvent, FleetFrame } from "../../../../lib/worlds/clean-city/fleet";

/** Real seconds a label stays before another event may take its place. */
export const TAG_HOLD = 1.5;
/** Real seconds it stays when nothing follows it. */
export const TAG_LIFE = 2.6;
/** Only label what just happened: playback seconds since the event completed. */
export const TAG_FRESH = 1;

export type Tag = { key: string; event: FleetEvent; age: number };

const keyOf = (e: FleetEvent) => `${e.time}:${e.name}:${e.cupId}:${e.kind}`;

/**
 * The label after `dt` more real seconds of play. Prefers the newest bin drop among fresh events, then the
 * newest handoff: the drop is the rarer, better outcome. `visible` leaves out what is off the canvas.
 */
export function nextTag(tag: Tag | null, frame: FleetFrame, dt: number, visible: (e: FleetEvent) => boolean): Tag | null {
  // A restart or a pan away from the event takes the label with it, even while paused.
  const held = tag && tag.event.time <= frame.time + 1e-9 && visible(tag.event) ? { ...tag, age: tag.age + dt } : null;
  if (held && held.age < TAG_HOLD) return held;
  let best: FleetEvent | null = null;
  for (let i = frame.events.length - 1; i >= 0; i--) {
    const event = frame.events[i];
    if (frame.time - event.time > TAG_FRESH) break;
    if ((held && event.time <= held.event.time) || !visible(event)) continue;
    if (!best || (event.kind === "bin" && best.kind !== "bin")) best = event;
  }
  if (best) return { key: keyOf(best), event: best, age: 0 };
  return held && held.age < TAG_LIFE ? held : null;
}

/** Robot pay as it is printed: a sign, and a decimal only when there is one. Nothing for no pay. */
export function payText(credits: number): string {
  const rounded = Math.round(credits * 10) / 10;
  if (rounded === 0) return "";
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)}`;
}

/** The label after the sweeper's name. Short, so it covers little of the street. */
export const tagText = (event: FleetEvent) =>
  [event.kind === "bin" ? "binned it" : "passed it on", payText(event.credits)].filter(Boolean).join(" ");
