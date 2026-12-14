/**
 * The printed plan's drawing rules: the town as flat shapes on the same orthographic angle as the 3D
 * camera, so the print and the model line up. Pure data and strings, no three.js, so the server can draw
 * it. A simplified print of `town/layout.ts`: the main buildings where they stand, not every prop.
 */
import { flatten } from "./camera";
import type { Vec3 } from "./framing";
import { C } from "./town/palette";

/** Screen-plane position of a world point in SVG units: one world unit each, y down. */
export const project = (x: number, y: number, z: number): [number, number] => {
  const [u, v] = flatten([x, y, z]);
  return [u, -v];
};
const n = (v: number) => String(Math.round(v * 100) / 100 + 0);
export const polygon = (points: readonly Vec3[]) =>
  `M${points.map(p => project(...p).map(n).join(" ")).join("L")}Z`;

/** SVG matrix that lays a drawing in map coordinates (x east, z south) flat on the road. */
export const GROUND_MATRIX = (() => {
  const o = project(0, 0, 0), ex = project(1, 0, 0), ez = project(0, 0, 1);
  return `matrix(${[ex[0] - o[0], ex[1] - o[1], ez[0] - o[0], ez[1] - o[1], 0, 0].map(v => v.toFixed(5)).join(" ")})`;
})();

type Roof = "hip" | "gable" | "flat" | "spire";
type Building = { x: number; z: number; w: number; d: number; h: number; wall: string; roof: string; kind: Roof; rise?: number; floors?: number };
type Plant = { x: number; z: number; h: number; r: number; color: string; kind: "cypress" | "tree" };
export type Shape = { d: string; fill: string; opacity?: number };

const W = C.wall, [R0, R1, R2, R3, R4] = C.roof;
const row = (x0: number, w: number, floors: number, wall: string, roof: string, kind: Roof): Building =>
  ({ x: x0 + w / 2, z: -11.57, w: w - .03, d: 1.55, h: .92 + floors * .66, wall, roof, kind, floors: floors + 1 });

const BUILDINGS: readonly Building[] = [
  // across the tramway: the terrace, the Old Town gate and Central Station
  row(-15.25, 1.2, 2, W.greige, R0, "hip"), row(-14.05, 1.15, 3, W.ochre, R1, "gable"), row(-12.9, .85, 2, W.rose, C.terracotta, "flat"),
  { x: -11.4, z: -11.57, w: 1.3, d: 1.55, h: 3.35, wall: W.sand, roof: C.stoneDeep, kind: "flat", floors: 2 },
  row(-10.75, 1.15, 2, W.apricot, R2, "gable"), row(-9.6, 1, 3, W.butter, R3, "gable"), row(-8.6, 1.2, 2, W.cream, C.cotto, "flat"),
  row(-6.6, 1.35, 3, W.butterPale, R4, "hip"), row(-5.25, 1, 3, W.rose, R0, "gable"), row(-4.25, .95, 4, W.ochre, R1, "hip"),
  row(-3.3, 1.2, 3, W.cream, C.cotto, "flat"), row(-2.1, 1.35, 2, W.apricot, R3, "gable"), row(.6, 1.25, 3, W.greige, R2, "gable"),
  row(1.85, 1.05, 2, W.butter, R4, "hip"), row(2.9, 1.4, 3, W.rose, C.cotto, "flat"), row(4.3, 1, 4, W.sand, R0, "gable"), row(5.3, 1.15, 2, W.cream, R1, "gable"),
  { x: 8.75, z: -11.6, w: 2.3, d: 1.5, h: 1.6, wall: W.cream, roof: C.slate, kind: "hip", rise: .34, floors: 1 },
  { x: 13.35, z: -11.6, w: 2.3, d: 1.5, h: 1.6, wall: W.cream, roof: C.slate, kind: "hip", rise: .34, floors: 1 },
  { x: 11.05, z: -11.55, w: 2.3, d: 1.7, h: 2.5, wall: W.butterPale, roof: C.stone, kind: "flat", floors: 1 },
  { x: 11.05, z: -11.54, w: .92, d: .92, h: 4.4, wall: W.butterPale, roof: C.verdigris, kind: "spire", rise: 1.05 },
  // Old Town
  { x: -11.35, z: -5.45, w: 1.8, d: 2.6, h: 2.05, wall: W.cream, roof: R1, kind: "gable", rise: .6, floors: 1 },
  { x: -9.95, z: -6, w: .74, d: .74, h: 5, wall: W.ochre, roof: R3, kind: "spire", rise: 1.05, floors: 3 },
  { x: -9.05, z: -6.2, w: 1, d: 2.1, h: 2.2, wall: W.rose, roof: R4, kind: "hip", floors: 3 },
  { x: -9.05, z: -4.33, w: 1, d: 1.55, h: 2.85, wall: W.butter, roof: C.cotto, kind: "flat", floors: 4 },
  { x: -9.4, z: -2.78, w: 1.7, d: 1.55, h: 2.2, wall: W.apricot, roof: R2, kind: "hip", floors: 3 },
  // Café Row, its second row behind
  { x: -4.7, z: -6.4, w: 1.5, d: 1.75, h: 2.2, wall: W.greige, roof: C.cotto, kind: "flat", floors: 3 },
  { x: -3.32, z: -6.4, w: 1.22, d: 1.75, h: 1.52, wall: W.apricot, roof: R0, kind: "gable", floors: 2 },
  { x: -2.12, z: -6.4, w: 1.12, d: 1.75, h: 2.2, wall: W.sand, roof: R3, kind: "hip", floors: 3 },
  { x: -4.9, z: -4.2, w: 1.08, d: 2.3, h: 2.2, wall: W.butter, roof: R2, kind: "hip", floors: 3 },
  { x: -3.83, z: -4.2, w: 1.02, d: 2.3, h: 2.85, wall: W.rose, roof: R1, kind: "gable", floors: 4 },
  { x: -2.88, z: -4.2, w: .83, d: 2.3, h: 2.2, wall: W.cream, roof: C.cotto, kind: "flat", floors: 3 },
  { x: -2, z: -4.2, w: .88, d: 2.3, h: 2.85, wall: W.ochre, roof: R4, kind: "gable", floors: 4 },
  // Market Square: the loggia and five stalls
  { x: 3.5, z: -6.55, w: 3.5, d: 1.2, h: 1.4, wall: W.sand, roof: R4, kind: "hip", rise: .45, floors: 1 },
  ...([[2.8, -5.02, C.coralDeep], [4.2, -5.02, C.sageDeep], [2.15, -3.78, C.coral], [3.5, -3.78, C.sage], [4.85, -3.78, C.ochre]] as const)
    .map(([x, z, roof]): Building => ({ x, z, w: 1.05, d: .72, h: .82, wall: C.canvas, roof, kind: "gable", rise: .22 })),
  // station square and the hotel
  { x: 12.15, z: -5.35, w: .74, d: .6, h: 1, wall: C.verdigrisDeep, roof: C.verdigris, kind: "spire", rise: .3 },
  { x: 9.13, z: -2.68, w: 1.15, d: 1.25, h: 1.2, wall: W.butterPale, roof: C.cotto, kind: "flat", floors: 1 },
  { x: 11.15, z: -3.05, w: 2.6, d: 2.1, h: 2.82, wall: W.peach, roof: R3, kind: "hip", rise: .6, floors: 4 },
  // Municipal Yard and the villa
  { x: -11.2, z: 3.9, w: 2.3, d: 3.3, h: 1.4, wall: W.greige, roof: C.zinc, kind: "flat", floors: 1 },
  { x: -11.55, z: 6.55, w: 1.6, d: 1.2, h: 1.12, wall: W.cream, roof: C.cotto, kind: "flat", floors: 1 },
  { x: 11.65, z: 5.45, w: 1.4, d: 2.1, h: 1.6, wall: W.peach, roof: R0, kind: "hip", floors: 2 },
];

const PLANTS: readonly Plant[] = [
  ...[-1, 1].flatMap(s => [-7.2, -5.95, -4.7, -3.45, -2.2, 1.8, 3.05, 4.3, 5.55, 6.8].map((z, i): Plant =>
    ({ x: s * 15.5, z, h: 1.75 + (i % 2) * .3, r: .22, color: C.cypress[i % 3], kind: "cypress" }))),
  ...[-1, 1].flatMap(s => [5.55, 6.5, 7.35].map((z, i): Plant => ({ x: s * 5.12, z, h: 1.95, r: .22, color: C.cypress[i], kind: "cypress" }))),
  { x: 4.3, z: 6.45, h: 1.75, r: .58, color: C.leaf[1], kind: "tree" }, { x: -4.3, z: 6.4, h: 1.4, r: .52, color: C.olive, kind: "tree" },
  { x: 3.1, z: 4.05, h: .95, r: .32, color: C.leaf[0], kind: "tree" }, { x: -3.1, z: 4.05, h: .95, r: .34, color: C.olive, kind: "tree" },
  { x: -12.3, z: -1.6, h: 1.55, r: .44, color: C.leaf[0], kind: "tree" }, { x: 12.35, z: -1.6, h: 1.55, r: .44, color: C.leaf[3], kind: "tree" },
  { x: -12.3, z: 1.6, h: 1.5, r: .44, color: C.leaf[1], kind: "tree" }, { x: -10.9, z: 1.6, h: 1.5, r: .44, color: C.leaf[4], kind: "tree" },
  { x: 12.2, z: 1.6, h: 1.5, r: .44, color: C.leaf[2], kind: "tree" }, { x: 10.5, z: -5.7, h: .95, r: .32, color: C.olive, kind: "tree" },
  { x: 9.62, z: 4.45, h: .95, r: .3, color: C.leaf[0], kind: "tree" }, { x: 10.5, z: 4.45, h: .95, r: .3, color: C.leaf[2], kind: "tree" },
];

const channel = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
/** Shade a #rrggbb towards warm dark (k < 0) or paper (k > 0). */
export const shade = (color: string, k: number) =>
  `#${[0, 1, 2].map(i => Math.round(channel(color, i) + ((k < 0 ? [70, 58, 44] : [255, 253, 246])[i] - channel(color, i)) * Math.abs(k))
    .toString(16).padStart(2, "0")).join("")}`;

/** The two faces the camera sees, the roof and a grid of windows. */
function building({ x, z, w, d, h, wall, roof, kind, rise = .36, floors = 0 }: Building): Shape[] {
  const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2, y = .06;
  const out: Shape[] = [
    { d: polygon([[x0, y, z1], [x1, y, z1], [x1, h, z1], [x0, h, z1]]), fill: wall },
    { d: polygon([[x1, y, z1], [x1, y, z0], [x1, h, z0], [x1, h, z1]]), fill: shade(wall, -.16) },
  ];
  if (floors > 0) {
    const glass: string[] = [], step = (h - .06) / floors, tall = Math.min(.42, step * .56);
    const face = (length: number, at: (u: number, v: number) => Vec3) => {
      const bays = Math.max(1, Math.round(length / .5));
      for (let f = 0; f < floors; f++) for (let b = 0; b < bays; b++) {
        const u = length * (b + .5) / bays, v = .06 + step * f + step * .24;
        glass.push(polygon([at(u - .1, v), at(u + .1, v), at(u + .1, v + tall), at(u - .1, v + tall)]));
      }
    };
    face(w, (u, v) => [x0 + u, v, z1]);
    face(d, (u, v) => [x1, v, z1 - u]);
    out.push({ d: glass.join(""), fill: C.glass, opacity: .62 });
  }
  const o = kind === "flat" || kind === "spire" ? .03 : .09, a = x0 - o, b = x1 + o, c = z0 - o, e = z1 + o, top = h + rise;
  if (kind === "flat") {
    out.push({ d: polygon([[a, h, c], [b, h, c], [b, h, e], [a, h, e]]), fill: shade(wall, .45) });
    out.push({ d: polygon([[a + .1, h, c + .1], [b - .1, h, c + .1], [b - .1, h, e - .1], [a + .1, h, e - .1]]), fill: roof });
    return out;
  }
  if (kind === "gable") {
    // ridge along x: the near slope, and the gable end facing east
    out.push({ d: polygon([[a, h, c], [b, h, c], [b, top, z], [a, top, z]]), fill: shade(roof, -.06) });
    out.push({ d: polygon([[b, h, e], [b, h, c], [b, top, z]]), fill: shade(wall, -.12) });
    out.push({ d: polygon([[a, h, e], [b, h, e], [b, top, z], [a, top, z]]), fill: shade(roof, .08) });
    return out;
  }
  const along = kind === "spire" ? 0 : Math.max(0, Math.abs(w - d) / 2 + Math.min(w, d) * .12), alongX = w >= d;
  const p: Vec3 = alongX ? [x - along, top, z] : [x, top, z - along], q: Vec3 = alongX ? [x + along, top, z] : [x, top, z + along];
  const north: Vec3[] = alongX ? [[a, h, c], [b, h, c], q, p] : [[a, h, c], [b, h, c], p];
  const west: Vec3[] = alongX ? [[a, h, c], [a, h, e], p] : [[a, h, c], [a, h, e], q, p];
  const east: Vec3[] = alongX ? [[b, h, e], [b, h, c], q] : [[b, h, e], [b, h, c], p, q];
  const south: Vec3[] = alongX ? [[a, h, e], [b, h, e], q, p] : [[a, h, e], [b, h, e], q];
  out.push({ d: polygon(north) + polygon(west), fill: shade(roof, -.06) });
  out.push({ d: polygon(east), fill: shade(roof, -.14) }, { d: polygon(south), fill: shade(roof, .1) });
  return out;
}

function plant({ x, z, h, r, color, kind }: Plant): Shape[] {
  const [cx, base] = project(x, .06, z), top = project(x, h, z)[1], at = (dx: number, y: number) => `${n(cx + dx)} ${n(y)}`;
  if (kind === "cypress") {
    const mid = base + (top - base) * .34;
    return [
      { d: `M${at(0, top)}C${at(r * .9, top + .5)} ${at(r * 1.2, mid)} ${at(r * .8, base)}L${at(-r * .8, base)}C${at(-r * 1.2, mid)} ${at(-r * .9, top + .5)} ${at(0, top)}Z`, fill: color },
      { d: `M${at(0, top)}C${at(r * .9, top + .5)} ${at(r * 1.2, mid)} ${at(r * .8, base)}L${at(r * .1, base)}Z`, fill: shade(color, -.16) },
    ];
  }
  const cy = top + r, ball = (dx: number, y: number, s: number) =>
    `M${at(dx - s, y)}A${n(s)} ${n(s)} 0 1 0 ${at(dx + s, y)}A${n(s)} ${n(s)} 0 1 0 ${at(dx - s, y)}Z`;
  return [
    { d: `M${at(-.04, base)}L${at(.04, base)}L${at(.04, cy)}L${at(-.04, cy)}Z`, fill: C.trunk },
    { d: ball(0, cy, r), fill: shade(color, -.12) },
    { d: ball(-r * .2, cy - r * .18, r * .74), fill: color },
  ];
}

/** Everything that stands up, furthest first. */
export const STANDING: readonly Shape[] = [
  ...BUILDINGS.map(b => ({ depth: b.x + b.w / 2 + (b.z + b.d / 2) * 1.28, shapes: building(b) })),
  ...PLANTS.map(p => ({ depth: p.x + p.z * 1.28, shapes: plant(p) })),
].sort((a, b) => a.depth - b.depth).flatMap(item => item.shapes);

/** Soft ground shadows, in map coordinates: each building's footprint pushed away from the sun. */
export const SHADOWS = BUILDINGS.map(({ x, z, w, d, h }) => {
  const s = Math.min(1.5, h * .42), x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2;
  return `M${[[x0, z1], [x0, z0], [x0 + s, z0 - s], [x1 + s, z0 - s], [x1 + s, z1 - s], [x1, z1]].map(p => p.map(n).join(" ")).join("L")}Z`;
}).join("");

type Point = { x: number; z: number };
/** A turned box standing at a point, as three shapes: silhouette, lit top, and the outline of its top. */
export function turnedBox(at: Point, heading: number, w: number, d: number, y0: number, y1: number, forward = 0) {
  const c = Math.cos(heading), s = Math.sin(heading);
  const spot = (lx: number, lz: number): [number, number] => [at.x + lx * c + lz * s, at.z - lx * s + lz * c];
  const foot = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([a, b]) => spot(a * w / 2, b * d / 2 + forward));
  const low = foot.map(([x, z]) => project(x, y0, z)), high = foot.map(([x, z]) => project(x, y1, z));
  const path = (pts: readonly (readonly [number, number])[]) => `M${pts.map(p => p.map(v => v.toFixed(3)).join(" ")).join("L")}Z`;
  return { side: path(hull([...low, ...high])), top: path(high) };
}

/** Convex outline of a few points (Andrew's monotone chain). */
function hull(points: readonly [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: [number, number][]) => {
    const out: [number, number][] = [];
    for (const q of list) {
      while (out.length > 1) {
        const [a, b] = [out[out.length - 2], out[out.length - 1]];
        if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(p), ...half(p.reverse())];
}
