/**
 * What the working city adds to the street test's town: a ward line across each side street, where the
 * third ward begins, and a service station at each bin. Paint and two slender posts, built from the same
 * kit. Kept apart from `buildTown`, so the two-ward street test looks as it did.
 */
import { BIN_APPROACHES, PAVE, ROAD_HALF as R, STATION_POSTS, WARD_LINES } from "./map";
import { AZIMUTH, ELEVATION } from "../framing";
import { Kit, type Frame, type P2 } from "./kit";
import { C } from "./palette";

/** Above the road's own lane dashes, so paint never shares a plane with them. */
const Y = .004;

/** The boulevard's teal and cream dashes, laid across a north–south street instead. */
function wardLine(f: Frame, x: number, z: number) {
  const n = 10, L = 2 * R / n;
  for (let i = 0; i < n; i++) f.paint(x - R + (i + .5) * L, Y, z, L - .01, .005, .2, i % 2 ? C.wardCream : C.wardTeal);
  for (const s of [-1, 1]) f.paint(x, Y, z + s * .125, 2 * R - .02, .005, .022, C.wardTeal);
}

/** A lightning bolt, tip towards +y, about 1 tall. */
const BOLT: readonly P2[] = [[.12, -.5], [-.3, .1], [-.04, .1], [-.12, .5], [.3, -.1], [.04, -.1]];
/** Paints the bolt on the road at (x, z), turned and stretched so it stands upright to the camera. */
function bolt(k: Kit, x: number, z: number, y: number) {
  const c = Math.cos(AZIMUTH), s = Math.sin(AZIMUTH);
  k.slab(BOLT.map(([u, v]): P2 => {
    const a = u * .95, b = v * .95 / Math.sin(ELEVATION);
    return [x + a * c + b * s, z - a * s + b * c];
  }), y, y + .002, C.wardCream);
}

/** A painted bay on the road at a bin approach: green plate, cream corners and a bolt. */
function bay(k: Kit, x: number, z: number) {
  const f = k.frame(x, z);
  const w = 1.78, d = 1.66;
  f.paint(0, Y, 0, w, .004, d, C.municipal);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    f.paint(sx * (w / 2 - .2), Y + .004, sz * (d / 2 - .06), .34, .002, .06, C.wardCream);
    f.paint(sx * (w / 2 - .06), Y + .004, sz * (d / 2 - .2), .06, .002, .34, C.wardCream);
  }
  bolt(k, x, z, Y + .004);
}

/** A charging post with its screen to the camera and a coiled lead. The lamp on top belongs to the actors. */
function post(k: Kit, x: number, z: number) {
  const f = k.frame(x, z, 0, PAVE);
  f.box(0, 0, 0, .36, .05, .3, C.concrete);
  f.box(0, .05, 0, .27, .82, .2, C.municipalDeep);
  f.box(0, .87, 0, .31, .14, .24, C.canvas);
  f.p("round", 0, 1.01, 0, .16, .05, .16, C.ink);
  f.box(0, .5, .104, .2, .3, .012, C.canvas);
  f.box(.018, .645, .113, .05, .12, .006, C.coralDeep, 0, -.4);
  f.box(-.018, .545, .113, .05, .12, .006, C.coralDeep, 0, -.4);
  f.p("disc", 0, .29, .105, .19, .02, .19, C.ink, 0, Math.PI / 2);
  f.p("disc", 0, .29, .12, .1, .01, .1, C.municipal, 0, Math.PI / 2);
  f.halo(0, 0, .6, .6, true);
}

export function buildMarks() {
  const k = new Kit(), f = k.frame();
  for (const { x, z } of WARD_LINES) wardLine(f, x, z);
  for (const { x, z } of BIN_APPROACHES) bay(k, x, z);
  for (const { x, z } of STATION_POSTS) post(k, x, z);
  return { parts: k.parts, halos: k.halos, slabs: k.slabs };
}
