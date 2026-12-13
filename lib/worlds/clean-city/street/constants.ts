import type { Name, Point } from "./types";

// Shared by the physical rig and the street test, without importing routing or simulation.
/** A cup under the brush sits this far ahead of the sweeper's centre. */
export const BRUSH_REACH = 0.75;

/** Where a sweeper stops to tip, and the bin body it faces just outside the lane. */
export const BIN_APPROACH: Record<Name, Point> = { Olive: { x: -7, z: 3 }, Basil: { x: 7, z: 3 } };
export const BIN_BODY: Record<Name, Point> = { Olive: { x: -8.2, z: 3 }, Basil: { x: 8.2, z: 3 } };
