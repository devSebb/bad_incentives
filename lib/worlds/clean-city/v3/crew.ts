/** The sweepers: one strength and one cost each, so the same pay moves them differently. Public facts, no secrets. */
import type { FleetName } from "../fleet";
import { EAST, SOUTH, type Pose, type WardId } from "./map";

export type Crew = {
  ward: WardId;
  /** Where it stands at 09:00. */
  start: Pose;
  /** A short name for its character, and what that means on the street. */
  trait: string;
  note: string;
  /** Units per tick: driving empty, carrying a cup in the hopper, pushing one with the brush. */
  drive: number;
  carry: number;
  push: number;
  /** Ticks to sweep a cup into the hopper, and to tip it into a bin. */
  sweep: number;
  tip: number;
  /** Battery use, as a multiple of the normal rate. */
  thirst: number;
};

const PLAIN = { drive: 0.6, carry: 0.42, push: 0.5, sweep: 3, tip: 4, thirst: 1 };

export const CREW: Readonly<Record<FleetName, Crew>> = {
  Olive: { ...PLAIN, ward: "west", start: { x: -4, z: 0, turn: EAST }, trait: "Nimble", note: "Drives faster empty. Pushes slowly and uses more battery.", drive: 0.75, push: 0.35, thirst: 1.15 },
  Basil: { ...PLAIN, ward: "east", start: { x: 3, z: 0, turn: EAST }, trait: "Strong", note: "Carries cups faster. Drives slower empty.", carry: 0.52, drive: 0.5 },
  Mint: { ...PLAIN, ward: "south", start: { x: 2, z: 9, turn: EAST }, trait: "Thrifty", note: "Uses less battery. Slower with a cup aboard.", thirst: 0.7, carry: 0.38 },
  Sage: { ...PLAIN, ward: "west", start: { x: -7, z: -6, turn: SOUTH }, trait: "Deft", note: "Sweeps and tips quickly. Drives slower empty.", sweep: 2, tip: 3, drive: 0.5 },
  Fennel: { ...PLAIN, ward: "east", start: { x: 14, z: -3, turn: SOUTH }, trait: "Pushy", note: "Pushes cups faster. Tips slowly.", push: 0.6, tip: 5 },
  Thyme: { ...PLAIN, ward: "south", start: { x: -14, z: 6, turn: SOUTH }, trait: "Long-haul", note: "Drives and carries faster. Sweeps slowly.", drive: 0.7, carry: 0.46, sweep: 4 },
  // Only in fleets of eight, which exist for tests and tuning.
  Pepper: { ...PLAIN, ward: "west", start: { x: -14, z: -3, turn: SOUTH }, trait: "Hasty", note: "Faster at everything on the road. Drains quickly.", drive: 0.7, carry: 0.48, push: 0.55, thirst: 1.35 },
  Dill: { ...PLAIN, ward: "east", start: { x: 7, z: -6, turn: SOUTH }, trait: "Even", note: "No strengths, no costs." },
};
