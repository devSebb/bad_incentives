/**
 * Fabrication kit for the static street town. Every part is a unit primitive whose origin is the
 * centre of its base (it spans y 0..1 and x, z -0.5..0.5), so walls, roofs and props stack by base
 * height. Parts are batched per shape and drawn as instanced meshes; ground slabs are extruded
 * outlines merged into one vertex-coloured mesh. Pure data plus lazily built three.js geometry, so the
 * layout can be checked in node without a canvas.
 */
import * as T from "three";

export type V3 = [number, number, number];
export type P2 = [number, number];

export const SHAPES = [
  "box", "paint", "round", "disc", "pot", "tent", "spire", "leaf", "ball",
  "gable", "hip", "wedge", "arch", "cypress", "basin", "bowl",
] as const;
export type Shape = (typeof SHAPES)[number];
/** Surfaces of revolution are open shells; draw both sides. */
export const DOUBLE_SIDED: ReadonlySet<Shape> = new Set<Shape>(["cypress", "basin", "bowl"]);
/** Paint and inlays lie flat on the ground and never cast shadows. */
export const NO_SHADOW: ReadonlySet<Shape> = new Set<Shape>(["paint"]);

export type Part = { at: V3; size: V3; color: string; spin: number; pitch: number; tilt: number };
/** A soft contact shadow: an axis-free quad on the ground under a building, tree or prop. */
export type Halo = { x: number; y: number; z: number; w: number; d: number; spin: number; round: boolean };
/** An extruded ground outline in plan (x, z), filling y0..y1. */
export type Slab = { pts: P2[]; y0: number; y1: number; color: string };

function prism(points: P2[], curveSegments = 1) {
  const shape = new T.Shape(points.map(([x, y]) => new T.Vector2(x, y)));
  return new T.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, curveSegments }).translate(0, 0, -.5);
}

function hip() {
  const g = new T.BufferGeometry();
  const v = [[-.5, 0, .5], [.5, 0, .5], [.5, 0, -.5], [-.5, 0, -.5], [0, 1, .28], [0, 1, -.28]];
  g.setAttribute("position", new T.Float32BufferAttribute(
    [0, 1, 4, 1, 2, 5, 1, 5, 4, 2, 3, 5, 3, 0, 4, 3, 4, 5].flatMap(i => v[i]), 3));
  g.computeVertexNormals();
  return g;
}

/** A door or window opening: straight jambs to 62% of the height, then an elliptical head. */
function arch() {
  const s = new T.Shape();
  s.moveTo(-.5, 0); s.lineTo(.5, 0); s.lineTo(.5, .62);
  s.absellipse(0, .62, .5, .38, 0, Math.PI, false, 0);
  s.lineTo(-.5, 0);
  return new T.ExtrudeGeometry(s, { depth: 1, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, -.5);
}

const lathe = (profile: P2[], segments: number) =>
  new T.LatheGeometry(profile.map(([r, y]) => new T.Vector2(r, y)), segments);

const BUILD: Record<Shape, () => T.BufferGeometry> = {
  box: () => new T.BoxGeometry(1, 1, 1).translate(0, .5, 0),
  paint: () => new T.BoxGeometry(1, 1, 1).translate(0, .5, 0),
  round: () => new T.CylinderGeometry(.5, .5, 1, 12).translate(0, .5, 0),
  disc: () => new T.CylinderGeometry(.5, .5, 1, 40).translate(0, .5, 0),
  pot: () => new T.CylinderGeometry(.5, .37, 1, 10).translate(0, .5, 0),
  tent: () => new T.ConeGeometry(.5, 1, 8).translate(0, .5, 0),
  spire: () => new T.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4).translate(0, .5, 0),
  leaf: () => new T.IcosahedronGeometry(.5, 1).translate(0, .5, 0),
  // vertex-up, so fruit and flowers sit on their base rather than floating
  ball: () => new T.IcosahedronGeometry(.5, 0).rotateX(-Math.atan((1 + Math.sqrt(5)) / 2)).translate(0, .5, 0),
  gable: () => prism([[-.5, 0], [.5, 0], [0, 1]]),
  hip,
  wedge: () => prism([[-.5, 0], [.5, 0], [.5, 1]]),
  arch,
  // A flame: full at a third of its height, tapering to a point.
  cypress: () => lathe([[0, 0], [.3, .03], [.46, .14], [.5, .3], [.45, .5], [.33, .72], [.17, .9], [.04, .99], [0, 1]], 7),
  // Fountain basin: inner wall, flat rim, outer wall and a splayed plinth.
  basin: () => lathe([[.395, .68], [.395, .93], [.41, 1], [.478, 1], [.49, .9], [.455, .8], [.45, .22], [.485, .13], [.5, 0], [.395, 0]], 28),
  // Tazza: a stem foot opening to a shallow lipped bowl.
  bowl: () => lathe([[.05, 0], [.16, .2], [.36, .55], [.5, .9], [.47, 1], [.4, .86], [0, .78]], 20),
};

const cache = new Map<Shape, T.BufferGeometry>();
/** Shared, never disposed: one small geometry per shape for the life of the page. */
export function geometryFor(shape: Shape): T.BufferGeometry {
  let g = cache.get(shape);
  if (!g) { g = BUILD[shape](); cache.set(shape, g); }
  return g;
}

export class Kit {
  readonly parts = Object.fromEntries(SHAPES.map(s => [s, [] as Part[]])) as Record<Shape, Part[]>;
  readonly halos: Halo[] = [];
  readonly slabs: Slab[] = [];
  add(shape: Shape, at: V3, size: V3, color: string, spin = 0, pitch = 0, tilt = 0) {
    this.parts[shape].push({ at, size, color, spin, pitch, tilt });
  }
  slab(pts: P2[], y0: number, y1: number, color: string) { this.slabs.push({ pts, y0, y1, color }); }
  frame(x = 0, z = 0, spin = 0, y = 0) { return new Frame(this, x, z, y, spin); }
}

/** A local workbench: x along the front, y up, +z out of the front. Spin π/2 faces +x. */
export class Frame {
  private readonly c: number;
  private readonly s: number;
  constructor(readonly kit: Kit, readonly x: number, readonly z: number, readonly y: number, readonly spin: number) {
    this.c = Math.cos(spin); this.s = Math.sin(spin);
  }
  world(x: number, z: number): P2 {
    return [this.x + x * this.c + z * this.s, this.z - x * this.s + z * this.c];
  }
  at(x: number, z: number, turn = 0, dy = 0) {
    const [wx, wz] = this.world(x, z);
    return new Frame(this.kit, wx, wz, this.y + dy, this.spin + turn);
  }
  p(shape: Shape, x: number, y: number, z: number, sx: number, sy: number, sz: number, color: string, turn = 0, pitch = 0, tilt = 0) {
    const [wx, wz] = this.world(x, z);
    this.kit.add(shape, [wx, this.y + y, wz], [sx, sy, sz], color, this.spin + turn, pitch, tilt);
  }
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: string, pitch = 0, tilt = 0) {
    this.p("box", x, y, z, sx, sy, sz, color, 0, pitch, tilt);
  }
  paint(x: number, y: number, z: number, sx: number, sy: number, sz: number, color: string, turn = 0) {
    this.p("paint", x, y, z, sx, sy, sz, color, turn);
  }
  halo(x: number, z: number, w: number, d: number, round = false, dy = .003) {
    const [wx, wz] = this.world(x, z);
    this.kit.halos.push({ x: wx, y: this.y + dy, z: wz, w, d, spin: this.spin, round });
  }
}

/** Shapes that fit inside a vertical cylinder of their unit cell, so spinning them changes nothing. */
export const ROUND: ReadonlySet<Shape> = new Set<Shape>(["round", "disc", "pot", "tent", "leaf", "ball", "cypress", "basin", "bowl"]);

/** World-space bounds of a part: exact for boxes and upright round shapes, conservative otherwise. */
export function partBounds({ at, size, spin, pitch, tilt }: Part, shape?: Shape): { min: V3; max: V3 } {
  if (shape && ROUND.has(shape) && pitch === 0 && tilt === 0) {
    const hx = size[0] === size[2] || spin === 0 ? size[0] / 2 : Math.max(size[0], size[2]) / 2;
    const hz = size[0] === size[2] || spin === 0 ? size[2] / 2 : hx;
    return { min: [at[0] - hx, at[1], at[2] - hz], max: [at[0] + hx, at[1] + size[1], at[2] + hz] };
  }
  const ct = Math.cos(tilt), st = Math.sin(tilt), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cs = Math.cos(spin), ss = Math.sin(spin);
  const min: V3 = [Infinity, Infinity, Infinity], max: V3 = [-Infinity, -Infinity, -Infinity];
  for (const x of [-.5, .5]) for (const y of [0, 1]) for (const z of [-.5, .5]) {
    const px = x * size[0], py = y * size[1], pz = z * size[2];
    const x1 = px * ct - py * st, y1 = px * st + py * ct;
    const y2 = y1 * cp - pz * sp, z2 = y1 * sp + pz * cp;
    const v: V3 = [at[0] + x1 * cs + z2 * ss, at[1] + y2, at[2] - x1 * ss + z2 * cs];
    for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], v[i]); max[i] = Math.max(max[i], v[i]); }
  }
  return { min, max };
}

/** Deterministic noise for variety that never changes between loads. */
export function rng(seed: number) {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pick = <V>(list: readonly V[], i: number): V => list[((Math.floor(i) % list.length) + list.length) % list.length];

const hex = (c: string) => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
/** sRGB mix of two #rrggbb colours. */
export function mix(a: string, b: string, t: number): string {
  const x = hex(a), y = hex(b);
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("");
}

/** Rounded rectangle in plan; radii per corner: [x1 z0, x1 z1, x0 z1, x0 z0]. */
export function roundRect(x0: number, z0: number, x1: number, z1: number, r: number | readonly number[], seg = 6): P2[] {
  const radii = typeof r === "number" ? [r, r, r, r] : r;
  const centres: [number, number, number][] = [
    [x1 - radii[0], z0 + radii[0], -Math.PI / 2], [x1 - radii[1], z1 - radii[1], 0],
    [x0 + radii[2], z1 - radii[2], Math.PI / 2], [x0 + radii[3], z0 + radii[3], Math.PI],
  ];
  const pts: P2[] = [];
  centres.forEach(([cx, cz, a0], i) => {
    const rad = radii[i];
    if (rad <= 1e-3) { pts.push([cx, cz]); return; }
    for (let j = 0; j <= seg; j++) {
      const a = a0 + (j / seg) * Math.PI / 2;
      pts.push([cx + rad * Math.cos(a), cz + rad * Math.sin(a)]);
    }
  });
  return pts;
}

export function circle(cx: number, cz: number, r: number, seg = 48): P2[] {
  return Array.from({ length: seg }, (_, i) => {
    const a = (i / seg) * Math.PI * 2;
    return [cx + r * Math.cos(a), cz + r * Math.sin(a)] as P2;
  });
}

/** Push every boundary point inside the circle out onto it, after densifying the edges. */
export function carve(pts: P2[], cx: number, cz: number, R: number, step = .08): P2[] {
  const dense: P2[] = [];
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let j = 0; j < n; j++) dense.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
  });
  const out: P2[] = [];
  for (const [x, z] of dense) {
    const d = Math.hypot(x - cx, z - cz);
    const p: P2 = d < R ? [cx + (x - cx) * R / Math.max(d, 1e-6), cz + (z - cz) * R / Math.max(d, 1e-6)] : [x, z];
    const last = out[out.length - 1];
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 1e-3) out.push(p);
  }
  return out;
}

/** All ground slabs as one vertex-coloured, flat-shaded mesh. */
export function slabGeometry(slabs: readonly Slab[]): T.BufferGeometry {
  const position: number[] = [], color: number[] = [], c = new T.Color();
  for (const { pts, y0, y1, color: hexColor } of slabs) {
    const g = new T.ExtrudeGeometry(new T.Shape(pts.map(([x, z]) => new T.Vector2(x, z))),
      { depth: y1 - y0, bevelEnabled: false });
    g.rotateX(Math.PI / 2).translate(0, y1, 0); // shape (x, z) → plan; extrusion runs down from y1
    const src = (g.index ? g.toNonIndexed() : g).getAttribute("position");
    c.set(hexColor);
    for (let i = 0; i < src.count; i++) {
      position.push(src.getX(i), src.getY(i), src.getZ(i));
      color.push(c.r, c.g, c.b);
    }
    g.dispose();
  }
  const out = new T.BufferGeometry();
  out.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  out.setAttribute("color", new T.Float32BufferAttribute(color, 3));
  out.computeVertexNormals();
  out.computeBoundingSphere();
  return out;
}
