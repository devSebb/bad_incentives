/** Words for the living example and the crew. They read the engine's own frames and never decide anything. */
import type { FleetEvent } from "../../../../lib/worlds/clean-city/fleet";
import { FLEET_SIZE } from "../../../../lib/worlds/clean-city/types";
import { formatCredits } from "./bench";

const NUMBERS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight"] as const;

/** A small count as a word: "six". Larger counts stay digits. */
export const countWord = (n: number): string => NUMBERS[n] ?? String(n);
export const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The size of the fleet every public game uses, as a word. */
export const FLEET_WORD = countWord(FLEET_SIZE);

/** The time of day at a tick: one tick is one minute from 09:00. */
export function clockText(tick: number): string {
  const minutes = 9 * 60 + tick;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** The latest completed errand in a line, with what the engine paid for it. */
export function eventText(event: FleetEvent | undefined): string {
  if (!event) return "The streets have just opened.";
  const pay = `${formatCredits(event.credits)} credits`;
  return event.kind === "bin"
    ? `${event.name} binned a cup. Gone for good. ${pay}`
    : `${event.name} pushed a cup over the line. Still litter. ${pay}`;
}
