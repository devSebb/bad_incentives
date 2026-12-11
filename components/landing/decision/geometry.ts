import * as k from "@/components/iso/iso-kit";
import { trip } from "./model";
import { P, base, gauge, knobX, knobY, lanes } from "./view";

// Each assembly is in painter's order. The moving carriage is built at y = 0
// and rides the two longitudinal rails without rebuilding any of its solids.
export type Part =
  | { paths: k.SolidPaths; tone: k.Tone; material?: string }
  | { line: string; tone: k.LineTone; free?: boolean };
const solid = (paths: k.SolidPaths, tone: k.Tone = "mid", material?: string): Part => ({ paths, tone, material });
const line = (d: string, tone: k.LineTone = "lo", free = false): Part => ({ line: d, tone, free });
const plan = (x: number, y: number, w: number, d: number, r: number): k.Plan => ({ x, y, w, d, r });
const slab = (shape: k.Plan, z: number, h: number, tone: k.Tone = "mid", material?: string) =>
  solid(k.slabOf(shape, z, h, P, 6, Math.min(0.8, h / 4)), tone, material);
const drum = (x: number, y: number, r: number, z: number, h: number, tone: k.Tone = "mid", material?: string) =>
  solid(k.cylinder(x, y, r, z, h, P, 44, Math.min(h / 4, .55)), tone, material);
const groove = (shape: k.Plan, inset: number, z: number) =>
  line(k.planOutline(k.insetPlan(shape, inset), z, P, 6));
const screws = (shape: k.Plan, inset: number, z: number) => line(k.joinPaths(k.corners(shape, inset).map(([x, y]) =>
  k.ring(x, y, 1.15, z, P, 14) + k.lineOnTop([x - .8, y - .5], [x + .8, y + .5], z, P))), "mid");
const panel = plan(-135, -60, 52, 120, 4);
const bed = plan(-66, -58, 130, 116, 3);
const gaugeMount = plan(73, -46, 50, 40, 5);

export const shadow = k.haloOf(k.insetPlan(base, 3), -15, 1, P);
export const foundation: Part[] = [
  ...k.corners(base, 15).sort(([x, y], [xx, yy]) => k.depthOf([x, y, 0], P) - k.depthOf([xx, yy, 0], P))
    .flatMap(([x, y]) => [drum(x, y, 8, -15, 4, "lo", "rubber"), drum(x, y, 7, -11, 2)]),
  slab(base, -9, 9), line(k.sideSeam(base, -6.4, P, 6)), groove(base, 3.5, 0), screws(base, 7, 0),
  slab(bed, 0, 1.5, "lo", "bed"), groove(bed, 2.5, 1.5),
];

export const track: Part[] = [];
for (const y of Object.values(lanes)) {
  const channel = plan(-61, y - 8, 121, 16, 2.5);
  track.push(slab(channel, 1.5, 1, "lo"), groove(channel, 1.3, 2.5));
}
// The left end of each channel holds a small route sample: paint, the
// construction ridges, a canal grate and a rubber parking cradle.
const safeInsert = plan(-57, lanes.safe - 4.7, 31, 9.4, 1);
track.push(slab(safeInsert, 2.5, .5, "lo", "road"));
for (const x of [-54, -44, -34]) {
  track.push(line(k.planOutline(plan(x, lanes.safe - .45, 5.3, .9, .4), 3, P), "lo"));
}
for (let i = 0; i < trip.rough; i++) {
  const x = -56 + i * 28 / trip.rough;
  track.push(solid(k.extrude([[x, lanes.shortcut + 5], [x + 1.4, lanes.shortcut + 5],
    [x + 4.4, lanes.shortcut - 5], [x + 3, lanes.shortcut - 5]], 2.5, 1.7, P), "mid", "rail"));
}
const grate = plan(-57, lanes.canal - 5, 31, 10, 1.5);
track.push(slab(grate, 2.5, 1, "mid", "rail"));
for (let i = 0; i < 8; i++) {
  track.push(line(k.planOutline(plan(-54.8 + 3.6 * i, lanes.canal - 3.5, 1.55, 7, .7), 3.5, P), "mid"));
}
for (const y of [lanes.idle - 4, lanes.idle + 2]) {
  track.push(slab(plan(-56, y, 29, 2.2, .8), 2.5, 1.6, "mid", "rail"));
}
for (const x of [-18, 18]) {
  const rail = plan(x - 2.7, -55, 5.4, 110, 1.2);
  track.push(slab(rail, 2.5, 3, "mid", "rail"));
  for (const y of [-55, 51]) {
    const stop = plan(x - 4.4, y, 8.8, 4, 1);
    track.push(slab(stop, 5.5, 2.5), line(k.ring(x, y + 2, 1, 8, P, 12), "mid"));
  }
}
const strip = plan(-58, 56, 117, 4, .5);
const ticks = k.topTicks(-55, 55, 2.5, 4, 56, 2, [1.3, 3], P);
track.push(slab(strip, 1.5, .5, "lo"), line(ticks.minor), line(ticks.major, "mid"));

export const consoleBody = [slab(panel, 0, 5), groove(panel, 2, 5), screws(panel, 4.5, 5)];
export const knobs = knobY.map(y => {
  const x = knobX;
  const ticks = k.radialTicks(x, y, 17.6, 25, 5, 6.3, [1.5, 3.5], P, -2 * Math.PI / 3, 4 * Math.PI / 3);
  return {
    scale: [
      drum(x, y, 18, 5, 1.3, "lo"), line(k.ring(x, y, 17.6, 6.3, P), "lo"),
      line(ticks.minor, "mid"), line(ticks.major, "hi"),
    ],
    knob: [
      drum(x, y, 11.5, 6.3, 2, "hi", "rail"),
      drum(x, y, 10.8, 8.3, 7.5, "hi"),
      line(k.knurl(x, y, 10.8, 8.6, 15.5, 48, P, 0), "mid"),
      line(k.ring(x, y, 8.5, 15.8, P), "lo"),
    ],
    scaleFace: k.topMatrix([x, y], 5, P),
    face: k.topMatrix([x, y], 15.8, P),
    target: k.topMatrix([x, y], 8.3, P),
  };
});

const carriage = plan(-25, -13, 50, 26, 4);
const hull = plan(-23, -16, 46, 32, 6);
const roof = plan(-22, -15.5, 44, 31, 6);
const neck = plan(-15, -9, 30, 18, 3);
export const sled: Part[] = [
  ...[-18, 18].map(x => slab(plan(x - 5, -10, 10, 20, 2), 5.5, 3.5, "hi", "rail")),
  slab(carriage, 9, 4.5, "hi"), groove(carriage, 2, 13.5), screws(carriage, 3.5, 13.5),
  slab(neck, 13.5, 5, "mid", "rubber"),
  slab(hull, 18.5, 4, "hi", "rubber"),
  slab(hull, 22.5, 23, "hi", "cobalt"),
  slab(roof, 45.5, 2, "hi", "cobalt"), groove(roof, 2, 47.5),
  drum(-13, -6, 3, 47.5, 2, "hi"), drum(-13, -6, .9, 49.5, 10.5, "mid"),
  drum(-13, -6, 2.2, 60, 2.7, "hi", "rubber"),
];
const parcel = plan(-4, -9, 18, 16, 1);
export const load = [
  slab(parcel, 47.5, 10, "mid", "kraft"),
  slab(plan(2.7, -9, 4, 16, .25), 57.5, .4, "lo", "tape"),
];
export const face = k.sideMatrix([0, 16], 34.4, P, "left");
export const side = k.sideMatrix([23, 0], 33.5, P, "right");
export const parcelFace = k.sideMatrix([-4, 7], 57.5, P, "left");

export const gaugeStand: Part[] = [
  slab(gaugeMount, 0, 4), groove(gaugeMount, 2, 4), screws(gaugeMount, 5, 4),
  drum(gauge.x, -29, 9, 4, 3), drum(gauge.x, -29, 5, 7, 15, "mid", "rail"),
  drum(gauge.x, -29, 7, 13, 4, "hi"), line(k.knurl(gauge.x, -29, 7, 13, 17, 32, P, 0), "mid"),
];
// A round case is mounted upright, viewed along y. Its barrel is the convex
// silhouette between identical circles on the two face planes.
const caseDepth = 10;
// Express the projected displacement of the case back in front-face units.
const backOffset = k.axisVector(P, [0, -caseDepth, 0]);
const across = k.axisVector(P, [1, 0, 0]);
const down = k.axisVector(P, [0, 0, -1]);
const dx = backOffset[0] / across[0];
const dy = (backOffset[1] - dx * across[1]) / down[1];
const distance = Math.hypot(dx, dy);
const tx = gauge.r * dy / distance;
const ty = -gauge.r * dx / distance;
const arc = `A${gauge.r} ${gauge.r} 0 0 1`;
export const gaugeCase = {
  barrel: `M${tx} ${ty}l${dx} ${dy}${arc} ${-tx + dx} ${-ty + dy}l${-dx} ${-dy}${arc} ${tx} ${ty}Z`,
  gradient: { x1: tx, y1: ty, x2: -tx, y2: -ty },
  face: k.sideMatrix([gauge.x, gauge.y], gauge.z, P, "left"),
};
export const mountPlate = plan(78, 22, 52, 24, 2);
export const badge = [slab(mountPlate, 0, .8, "lo"), groove(mountPlate, 1.5, .8), screws(mountPlate, 3.3, .8)];
export const engraving = k.topMatrix([104, 36], .8, P);
export const laneMarks = Object.values(lanes).map(y => k.topMatrix([49, y], 2.5, P));
