/**
 * The board, the road surfaces and every painted line. Roads are the board's top; each block is a
 * kerbed pavement slab with rounded corners (the two Fountain Gardens are cut back around the
 * roundabout). Hierarchy: a darker boulevard with gutters and centre dashes, a setts tramway with
 * rails, a cobbled lane between the wards, plain side streets. The ward crossing is paint only.
 */
import { C } from "./palette";
import {
  BASE, CURB, FOUNTAIN, PAVE, RAIL_HALF_GAUGE, ROAD_HALF as R, ROADS_X, ROADS_Z, TRAM_Z,
} from "./map";
import { carve, roundRect, type Frame, type Kit, type P2 } from "./kit";

const CORNER = .55;
const Y = .003; // paint sits on the road inlays

export type Block = { x0: number; z0: number; x1: number; z1: number; r: readonly number[]; carved: boolean };

const SPANS_X: [number, number][] = [
  [BASE.x0, ROADS_X[0] - R],
  ...ROADS_X.slice(0, -1).map((x, i): [number, number] => [x + R, ROADS_X[i + 1] - R]),
  [ROADS_X[ROADS_X.length - 1] + R, BASE.x1],
];
const SPANS_Z: [number, number][] = [[ROADS_Z[0] + R, ROADS_Z[1] - R], [ROADS_Z[1] + R, ROADS_Z[2] - R]];

/** Every pavement block. Radii order: [x1 z0, x1 z1, x0 z1, x0 z0]; board-edge corners stay square. */
export const BLOCKS: readonly Block[] = [
  ...SPANS_Z.flatMap(([z0, z1]) => SPANS_X.map(([x0, x1]): Block => {
    const west = x0 === BASE.x0, east = x1 === BASE.x1, c = (edge: boolean) => edge ? 0 : CORNER;
    return { x0, z0, x1, z1, r: [c(east), c(east), c(west), c(west)], carved: z0 > 0 && Math.abs(x0 + x1) < 10 };
  })),
  { x0: BASE.x0, z0: BASE.z0, x1: BASE.x1, z1: ROADS_Z[0] - R, r: [BASE.r, 0, 0, BASE.r], carved: false },
  { x0: BASE.x0, z0: ROADS_Z[2] + R, x1: BASE.x1, z1: BASE.z1, r: [0, BASE.r, BASE.r, 0], carved: false },
];

export function outline(b: Block, inset = 0): P2[] {
  const pts = roundRect(b.x0 + inset, b.z0 + inset, b.x1 - inset, b.z1 - inset,
    b.r.map(r => r > 0 ? Math.max(.05, r - inset) : 0));
  return b.carved ? carve(pts, FOUNTAIN.x, FOUNTAIN.z, FOUNTAIN.ring + inset) : pts;
}

export function ground(k: Kit) {
  const board = (inset: number) => roundRect(BASE.x0 + inset, BASE.z0 + inset, BASE.x1 - inset, BASE.z1 - inset, BASE.r - inset, 8);
  k.slab(board(.16), -.5, -.33, C.boardFoot);
  k.slab(board(0), -.33, -.014, C.boardEdge);
  k.slab(board(0), -.014, 0, C.street);
  for (const b of BLOCKS) {
    k.slab(outline(b), 0, CURB, C.curb);
    k.slab(outline(b, .1), CURB, PAVE, C.pave);
  }
  const f = k.frame();
  const span = BASE.x1 - BASE.x0 - .02;
  f.paint(0, 0, ROADS_Z[1], span, Y, 2 * R, C.boulevard);
  f.paint(0, 0, TRAM_Z, span, Y, 2 * R, C.setts);
  // the cobbled lane between Café Row and the market, north of the boulevard
  const laneZ0 = ROADS_Z[0] + R, laneZ1 = ROADS_Z[1] - R;
  f.paint(0, 0, (laneZ0 + laneZ1) / 2, 2 * R, Y, laneZ1 - laneZ0, C.lane);
  for (let z = laneZ0 + .2; z < laneZ1; z += .24) f.paint(0, Y, z, 2 * R - .16, .002, .012, C.settJoint);
  tramway(f);
  lines(f);
  wardCrossing(f);
  paving(f);
}

function tramway(f: Frame) {
  const L = BASE.x1 - BASE.x0 - .04;
  for (let x = BASE.x0 + .25; x < BASE.x1 - .2; x += .3) f.paint(x, Y, TRAM_Z, .012, .002, 2 * R - .24, C.settJoint);
  for (const s of [-1, 1]) {
    const z = TRAM_Z + s * RAIL_HALF_GAUGE;
    f.paint(0, Y + .002, z, L, .002, .12, C.groove); // above the sett joints, never coplanar
    f.box(0, Y, z, L, .012, .045, C.rail);
    f.paint(0, Y + .012, z, L, .002, .022, C.railHead);
  }
}

/** Centred dashes from a to b along x (at z) or along z (at x). */
function dashes(f: Frame, a: number, b: number, at: number, alongX: boolean, len = .42, gap = .36) {
  const n = Math.floor((b - a + gap) / (len + gap));
  if (n < 1) return;
  const start = a + (b - a - (n * len + (n - 1) * gap)) / 2;
  for (let i = 0; i < n; i++) {
    const c = start + i * (len + gap) + len / 2;
    if (alongX) f.paint(c, Y, at, len, .003, .055, C.line);
    else f.paint(at, Y, c, .055, .003, len, C.line);
  }
}

/** Zebra bars laid across a carriageway: `acrossX` for crossing a north–south street. */
function zebra(f: Frame, cx: number, cz: number, acrossX: boolean, span = 2 * R - .2, width = .6) {
  const n = Math.floor(span / .26);
  for (let i = 0; i < n; i++) {
    const o = -span / 2 + (i + .5) * span / n;
    if (acrossX) f.paint(cx + o, Y, cz, .13, .003, width, C.line);
    else f.paint(cx, Y, cz + o, width, .003, .13, C.line);
  }
}

function lines(f: Frame) {
  const gap = R + .5;
  // centre dashes on the boulevard and the promenade road, broken at every junction
  for (const z of [ROADS_Z[1], ROADS_Z[2]]) {
    for (const [x0, x1] of SPANS_X) dashes(f, x0 + (x0 === BASE.x0 ? .4 : .5), x1 - (x1 === BASE.x1 ? .4 : .5), z, true);
  }
  // side streets, each side of the boulevard; the lane and the roundabout approach stay plain
  for (const x of ROADS_X) {
    if (x === 0) continue;
    dashes(f, ROADS_Z[0] + gap, ROADS_Z[1] - gap, x, false);
    dashes(f, ROADS_Z[1] + gap, ROADS_Z[2] - gap, x, false);
  }
  // gutters along the straight kerbs of the boulevard and the promenade road
  for (const z of [ROADS_Z[1], ROADS_Z[2]]) for (const s of [-1, 1]) for (const [x0, x1] of SPANS_X) {
    const a = x0 + (x0 === BASE.x0 ? 0 : CORNER), b = x1 - (x1 === BASE.x1 ? 0 : CORNER);
    if (z === ROADS_Z[2] && s > 0) continue;
    f.paint((a + b) / 2, Y, z + s * (R - .06), b - a, .002, .1, C.gutter);
  }
  f.paint(0, Y, ROADS_Z[2] + R - .06, BASE.x1 - BASE.x0 - .04, .002, .1, C.gutter);
  // crossings: boulevard outside the working centre, side streets at the north kerb line,
  // the tramway at the station doors and the Old Town gate, the promenade on the fountain axis
  for (const x of [-9.75, 9.75]) zebra(f, x, ROADS_Z[1], false);
  for (const x of [-7, 7]) zebra(f, x, -2.4, true);
  for (const x of [-11.4, 11.05]) zebra(f, x, TRAM_Z, false);
  for (const x of [0, -10.5, 10.5]) zebra(f, x, ROADS_Z[2], false);
  // give-way dashes where the fountain road meets the roundabout
  for (const z of [FOUNTAIN.z - FOUNTAIN.ring - .12, FOUNTAIN.z + FOUNTAIN.ring + .12]) {
    for (let i = 0; i < 5; i++) f.paint(-.8 + i * .4, Y, z, .2, .003, .07, C.line);
  }
  // manholes: off the working centre and the track bed
  for (const [x, z] of [[-11.2, .55], [10.8, -.5], [-7.4, 5.6], [7.4, -4.9], [14.3, 4.4], [-13.7, -5.2], [4.2, 9.45], [-5.6, 8.6]] as const) {
    f.p("disc", x, 0, z, .34, .006, .34, C.manhole);
  }
}

/** The ward line: alternating teal and cream dashes along x = 0 across the boulevard. */
function wardCrossing(f: Frame) {
  const n = 10, L = 2 * R / n;
  for (let i = 0; i < n; i++) f.paint(0, Y, ROADS_Z[1] - R + (i + .5) * L, .2, .004, L - .01, i % 2 ? C.wardCream : C.wardTeal);
  for (const s of [-1, 1]) f.paint(s * .125, Y, ROADS_Z[1], .022, .004, 2 * R - .02, C.wardTeal);
}

/** Paving joints across the boulevard pavements: slabs, not a grid. */
function paving(f: Frame) {
  for (const s of [-1, 1]) for (const [x0, x1] of SPANS_X) {
    if (x1 - x0 < 2) continue;
    for (let x = x0 + CORNER + .25; x < x1 - CORNER - .1; x += .5) {
      f.paint(x, PAVE, s * (R + .45), .012, .002, .78, C.paveJoint);
    }
  }
}
