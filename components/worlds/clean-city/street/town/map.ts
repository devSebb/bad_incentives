/**
 * The common street map from docs/milestones/M4-STREET-PROTOTYPE.md, in scene units: x east, z toward
 * the camera (upstage is negative z), y up, road surface at y = 0. The town is built around these
 * numbers and town.test.ts holds it to them.
 */
export const ROAD_HALF = 1.1;
export const ROADS_X = [-14, -7, 0, 7, 14] as const;
export const ROADS_Z = [-9, 0, 9] as const;
export const TRAM_Z = -9;
/** Street-running track on the tramway, centred on TRAM_Z. */
export const RAIL_HALF_GAUGE = .38;
/** North–south streets run between the tramway's and the promenade road's outer kerbs. */
export const CROSS_STREETS = [-10.1, 10.1] as const;

/** Kerb height of every pavement; plot paving sits fractionally above it. */
export const CURB = .06;
export const PAVE = .064;

/** The board. Deeper than the 22-unit street grid so the station can face the tram from the north. */
export const BASE = { x0: -16, x1: 16, z0: -12.6, z1: 11.2, r: 1.4 } as const;

export const FOUNTAIN = { x: 0, z: 6, island: 1.7, ring: 2.8, water: .35, jet: 1 } as const;
export const BINS = [{ x: -8.2, z: 3 }, { x: 8.2, z: 3 }] as const;
export const BIN_APPROACHES = [{ x: -7, z: 3 }, { x: 7, z: 3 }] as const;
export const BIN_CLEAR = .85;
/** Pedestrian lanes kept free of furniture (half-width WALK_HALF either side of z). */
export const WALKS = [
  { z: -1.35, x0: -6, x1: -1 },
  { z: -1.35, x0: 1, x1: 6 },
  { z: -7.55, x0: 7, x1: 13 },
] as const;
export const WALK_HALF = .3;
/** The working centre: nothing tall stands here (facade relief and café parasols stop short of it). */
export const CORE = { x0: -7, x1: 7, z0: -3, z1: 3 } as const;

/** The working city only: painted ward lines across the side streets. The boulevard's own is at (0, 0). */
export const WARD_LINES = [{ x: -7, z: 6 }, { x: 7, z: 6 }] as const;
/** The working city only: charging posts on the pavement just upstage of each bin, clear of both. */
export const STATION_POSTS = [{ x: -8.42, z: 1.9 }, { x: 8.42, z: 1.9 }] as const;
/** Height of the lamp on a charging post, above the pavement. */
export const POST_LAMP = 1.14;
