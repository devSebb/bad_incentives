/**
 * Clean City plaza: projection, play area and drawing primitives. Pure and deterministic.
 *
 * Projection: 2:1 dimetric, the pixel-art "isometric" (ground axes at atan(1/2) ≈ 26.6° from the
 * horizontal, usually called 30°). Plan coordinates (x, y) are plaza units, the same 0..100 units
 * the simulation uses: x grows east (screen down-right), y grows toward the front (screen
 * down-left). Height h is in screen units and grows straight up.
 *
 *   sx = (x − y) · K
 *   sy = (x + y) · K / 2 − h
 *
 * Every screen position in the scene comes from `project`: scenery, the bin, the boundary, the
 * robots and the cups.
 */

export const K = 3.8;

export type Pt = readonly [number, number];
export type Tones = { readonly top: string; readonly left: string; readonly right: string; readonly dark: string };
export type Rect = { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
export type Shape = {
  readonly d: string;
  readonly pts: readonly Pt[];
  readonly fill?: string;
  readonly stroke?: string;
  readonly sw?: number;
  readonly op?: number;
};

export function project(x: number, y: number, h = 0): Pt {
  return [(x - y) * K, ((x + y) * K) / 2 - h];
}

/** Open piazza where robots and cups may stand. */
export const PLAY: Rect = { x0: 8, y0: 12, x1: 92, y1: 86 };
/** The painted curb between the west ward (Olive) and the east ward (Basil). */
export const BOUNDARY_X = 50;
/** The communal bin, a play fixture standing on the curb near the front. */
export const BIN = { x: 50, y: 85 } as const;
/** The model's ground plate: plaza, pavements and the scenery bands around them. */
export const SLAB: Rect = { x0: -16, y0: -22, x1: 106, y1: 102 };
/** The terracotta-tiled field inside the stone curb. */
export const FIELD: Rect = { x0: 4, y0: 8, x1: 96, y1: 92 };
/** Plan offset of a cast shadow per screen unit of height: afternoon sun from the west-north-west. */
export const SUN: Pt = [0.09, 0.035];

export type Ward = "west" | "east";
/** x < 50 is the west ward (Olive); anything else, including the curb line itself, is east (Basil). */
export const wardOf = (x: number): Ward => (x < BOUNDARY_X ? "west" : "east");

const within = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : (lo + hi) / 2);
/** Keeps a robot or cup on the open piazza, so nothing is drawn over scenery. */
export const clampToPlay = (x: number, y: number): Pt => [within(x, PLAY.x0, PLAY.x1), within(y, PLAY.y0, PLAY.y1)];

/** Rounded number for markup (two decimals by default). Never prints "-0". */
export function fmt(n: number, digits = 2): string {
  const k = 10 ** digits, r = Math.round(n * k) / k;
  return r === 0 ? "0" : String(r);
}

/** Path data at 0.1 user units, well under a device pixel at any size the scene is shown. */
const path = (list: readonly (readonly Pt[])[], close: boolean) =>
  list.map((pts) => pts.map(([x, y], i) => `${i ? "L" : "M"}${fmt(x, 1)} ${fmt(y, 1)}`).join("") + (close ? "Z" : "")).join("");

/** Filled compound path. */
export const fill = (list: readonly (readonly Pt[])[], color: string, op?: number): Shape => ({ d: path(list, true), pts: list.flat(), fill: color, op });
export const poly = (pts: readonly Pt[], color: string, op?: number): Shape => fill([pts], color, op);
/** A face of a solid. A hairline of its own colour seals the seam to its neighbours. */
export const solid = (pts: readonly Pt[], color: string): Shape => ({ d: path([pts], true), pts, fill: color, stroke: color, sw: 0.4 });
/** Open polylines. */
export const lines = (list: readonly (readonly Pt[])[], color: string, sw: number, op?: number): Shape => ({ d: path(list, false), pts: list.flat(), stroke: color, sw, op });
/** Closed outlines (rings, slots), which have no loose ends. */
export const loops = (list: readonly (readonly Pt[])[], color: string, sw: number, op?: number): Shape => ({ d: path(list, true), pts: list.flat(), stroke: color, sw, op });

export function mix(a: string, b: string, t: number): string {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = (s: number) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t);
  return `#${((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)}`;
}

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Vertical face on the plane y = const (faces the front, drawn in the left tone). */
export const faceY = (y: number, x0: number, x1: number, h0: number, h1: number): Pt[] => [project(x0, y, h0), project(x1, y, h0), project(x1, y, h1), project(x0, y, h1)];
/** Vertical face on the plane x = const (faces east, drawn in the right tone). */
export const faceX = (x: number, y0: number, y1: number, h0: number, h1: number): Pt[] => [project(x, y0, h0), project(x, y1, h0), project(x, y1, h1), project(x, y0, h1)];
/** Horizontal rectangle at height h. */
export const flat = (x0: number, y0: number, x1: number, y1: number, h: number): Pt[] => [project(x0, y0, h), project(x1, y0, h), project(x1, y1, h), project(x0, y1, h)];

/** The three visible faces of an axis-aligned block, back to front. */
export function box(x0: number, y0: number, x1: number, y1: number, h0: number, h1: number, t: Tones): Shape[] {
  return [solid(faceY(y1, x0, x1, h0, h1), t.left), solid(faceX(x1, y0, y1, h0, h1), t.right), solid(flat(x0, y0, x1, y1, h1), t.top)];
}

/** Regular n-gon in the plan at height h, projected. */
export function ring(cx: number, cy: number, r: number, h: number, n = 16, rot = Math.PI / n): Pt[] {
  return Array.from({ length: n }, (_, i) => project(cx + r * Math.cos(rot + (2 * Math.PI * i) / n), cy + r * Math.sin(rot + (2 * Math.PI * i) / n), h));
}

/** Plan points of a regular n-gon, for footprints and shadows. */
export function planRing(cx: number, cy: number, r: number, n = 12): Pt[] {
  return Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)] as const);
}

/**
 * Upright turned part (cylinder, frustum, pot, bowl). Only faces turned toward the viewer are
 * drawn; each takes a tone between left (facing the front) and right (facing east), then the top.
 */
export function prism(cx: number, cy: number, r0: number, r1: number, h0: number, h1: number, t: Tones, n = 16, rot = Math.PI / n): Shape[] {
  const at = (r: number, a: number, h: number) => project(cx + r * Math.cos(a), cy + r * Math.sin(a), h);
  const out: Shape[] = [];
  for (let i = 0; i < n; i++) {
    const a0 = rot + (2 * Math.PI * i) / n, a1 = a0 + (2 * Math.PI) / n, m = (a0 + a1) / 2;
    if (Math.cos(m) + Math.sin(m) <= 1e-9) continue;
    const s = Math.min(1, Math.max(0, (Math.cos(m) - Math.sin(m) + 1) / 2));
    out.push(solid([at(r0, a0, h0), at(r0, a1, h0), at(r1, a1, h1), at(r1, a0, h1)], mix(t.left, t.right, s)));
  }
  out.push(solid(ring(cx, cy, r1, h1, n, rot), t.top));
  return out;
}

/** Screen-space ellipse arc (a0 → a1), for round things seen face on. */
export function ellipse(c: Pt, rx: number, ry: number, n = 18, a0 = 0, a1 = 2 * Math.PI): Pt[] {
  const full = Math.abs(a1 - a0 - 2 * Math.PI) < 1e-9;
  const steps = full ? n : n + 1;
  return Array.from({ length: steps }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return [c[0] + rx * Math.cos(a), c[1] + ry * Math.sin(a)] as const;
  });
}
export const disc = (c: Pt, r: number, n = 14): Pt[] => ellipse(c, r, r, n);

export function hull(points: readonly Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: Pt[]) => {
    const out: Pt[] = [];
    for (const q of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], q) <= 0) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(p), ...half([...p].reverse())];
}

function clipAxis(pts: readonly Pt[], k: 0 | 1, v: number, above: boolean): Pt[] {
  const inside = (p: Pt) => (above ? p[k] >= v : p[k] <= v);
  const out: Pt[] = [];
  pts.forEach((cur, i) => {
    const prev = pts[(i + pts.length - 1) % pts.length];
    if (inside(cur) !== inside(prev)) {
      const t = (v - prev[k]) / (cur[k] - prev[k]);
      out.push([lerp(prev[0], cur[0], t), lerp(prev[1], cur[1], t)]);
    }
    if (inside(cur)) out.push(cur);
  });
  return out;
}

/** Clips a convex plan polygon to a rectangle. */
export function clipRect(pts: readonly Pt[], r: Rect): Pt[] {
  return clipAxis(clipAxis(clipAxis(clipAxis(pts, 0, r.x0, true), 0, r.x1, false), 1, r.y0, true), 1, r.y1, false);
}

export const SHADOW = "#5a2a12";

/**
 * Flat cast shadow on the ground for a solid standing on `plan` with height h. A floating part
 * (an awning) casts only its offset outline. Shadows are clipped to the ground plate.
 */
export function castShadow(plan: readonly Pt[], h: number, { float = false, clip = SLAB as Rect | null, op = 0.2 } = {}): Shape {
  const moved = plan.map(([x, y]) => [x + SUN[0] * h, y + SUN[1] * h] as const);
  const outline = hull(float ? moved : [...plan, ...moved]);
  const kept = clip ? clipRect(outline, clip) : outline;
  return poly(kept.map(([x, y]) => project(x, y)), SHADOW, op);
}
