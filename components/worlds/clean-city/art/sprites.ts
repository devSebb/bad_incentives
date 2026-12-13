/**
 * Dynamic sprites, drawn around their own ground point (0, 0) with the same projection as the
 * scene, then placed by a CSS translate to `project(x, y)`.
 */
import { box, castShadow, ellipse, faceX, faceY, lerp, lines, loops, mix, poly, project as P, solid, type Pt, type Shape, type Tones, type Ward } from "./geometry";

const MINT: Tones = { top: "#cbf5e2", left: "#9fe3c4", right: "#62c69f", dark: "#2f9c7a" };
const TREAD: Tones = { top: "#4a5159", left: "#363c43", right: "#2a2f35", dark: "#1d2125" };
const BRUSH: Tones = { top: "#58626d", left: "#404953", right: "#323a42", dark: "#232a30" };
const VISOR = "#1b262b", EYE = "#eafff6", GLOW = "#8ef5cf";

/** Ward accents. Olive is olive-gold, Basil is basil-leaf green: far apart in hue and in value. */
export const ACCENTS = {
  west: { name: "Olive", light: "#f0d76c", front: "#d0a92a", side: "#a8861a" },
  east: { name: "Basil", light: "#93d862", front: "#4f9e2c", side: "#3a7c1e" },
} as const satisfies Record<Ward, { name: string; light: string; front: string; side: string }>;

function badge(ward: Ward, y: number): Shape[] {
  const a = ACCENTS[ward], cx = 0, ch = 10.3;
  const plate = Array.from({ length: 16 }, (_, i) => {
    const t = (2 * Math.PI * i) / 16;
    return P(cx + 1.15 * Math.cos(t), y, ch + 3.9 * Math.sin(t));
  });
  const out: Shape[] = [poly(plate, "#fff8e6")];
  if (ward === "west") {
    const olive = Array.from({ length: 14 }, (_, i) => {
      const t = (2 * Math.PI * i) / 14;
      return P(cx - 0.1 + 0.55 * Math.cos(t), y, ch - 0.5 + 2.5 * Math.sin(t));
    });
    out.push(poly(olive, a.front), poly([P(cx + 0.1, y, ch + 1.8), P(cx + 0.85, y, ch + 3.2), P(cx + 0.3, y, ch + 3.3)], "#6f7d2a"));
  } else {
    const leaf: Pt[] = [];
    for (let i = 0; i <= 8; i++) leaf.push(P(lerp(-0.8, 0.8, i / 8), y, ch - 3 + 6 * (i / 8) + 1.5 * Math.sin((Math.PI * i) / 8)));
    for (let i = 7; i > 0; i--) leaf.push(P(lerp(-0.8, 0.8, i / 8), y, ch - 3 + 6 * (i / 8) - 1.5 * Math.sin((Math.PI * i) / 8)));
    out.push(poly(leaf, a.front), lines([[P(-0.8, y, ch - 3), P(0.8, y, ch + 3)]], "#d9f2c4", 0.5));
  }
  return out;
}

/** Mint sweeper facing the front: treads, chassis with ward stripe and badge, visor head, brush bar. */
function sweeper(ward: Ward): Shape[] {
  const a = ACCENTS[ward];
  const s: Shape[] = [castShadow([[-3.9, -3.1], [3.9, -3.1], [3.9, 4.7], [-3.9, 4.7]], 30, { clip: null, op: 0.24 })];
  s.push(...box(-3.8, -2.8, -2.2, 2.8, 0, 6, TREAD), ...box(2.2, -2.8, 3.8, 2.8, 0, 6, TREAD));
  const ribs: Pt[][] = [];
  for (let y = -2.2; y < 2.5; y += 1.1) ribs.push([P(3.8, y, 0.3), P(3.8, y, 5.7)]);
  s.push(lines(ribs, TREAD.dark, 0.6));
  s.push(...box(-3.6, -3, 3.6, 3, 5, 21, MINT));
  s.push(solid(faceY(3, -3.6, 3.6, 5, 8), MINT.dark), solid(faceX(3.6, -3, 3, 5, 8), mix(MINT.dark, "#000000", 0.18)));
  s.push(solid(faceY(3, -3.6, 3.6, 14.4, 19.6), a.front), solid(faceX(3.6, -3, 3, 14.4, 19.6), a.side));
  s.push(loops([[P(-2.9, -2.4, 21), P(2.9, -2.4, 21), P(2.9, 2.5, 21), P(-2.9, 2.5, 21)]], mix(MINT.top, MINT.right, 0.5), 0.45));
  s.push(...badge(ward, 3));
  const grille: Pt[][] = [];
  for (const h of [9.4, 11, 12.6]) grille.push([P(3.6, -2.2, h), P(3.6, 0.6, h)]);
  s.push(lines(grille, MINT.dark, 0.7));
  s.push(...box(-2.6, -2.2, 2.6, 2.4, 21, 33, MINT));
  s.push(poly(faceY(2.4, -2.1, 2.1, 23, 31.2), VISOR));
  s.push(poly([P(-1.9, 2.4, 30.6), P(0.3, 2.4, 30.6), P(0.1, 2.4, 29.9), P(-1.9, 2.4, 29.9)], "#ffffff", 0.2));
  for (const x of [-1.25, 0.45]) {
    s.push(poly(faceY(2.4, x - 0.2, x + 1, 24.8, 29.9), GLOW, 0.4));
    s.push(poly(faceY(2.4, x, x + 0.8, 25.6, 29.1), EYE));
  }
  s.push(lines([[P(1, -0.8, 33), P(1, -0.8, 41)]], "#3b4148", 1.4));
  const tip = P(1, -0.8, 42.6);
  s.push(poly(ellipse(tip, 2.9, 2.9, 12), a.front), poly(ellipse([tip[0] - 0.9, tip[1] - 0.9], 1.1, 1.1, 8), a.light));
  const back: Pt[][] = [], front: Pt[][] = [];
  for (let x = -3.55; x < 3.6; x += 0.5) back.push([P(x + 0.25, 3.9, 2.4), P(x + 0.25, 3.9, 0)]);
  for (let x = -3.7; x < 3.75; x += 0.46) front.push([P(x, 4.6, 2.4), P(x, 4.6, 0)]);
  s.push(lines(back, "#b98c3e", 0.8), ...box(-3.9, 3, 3.9, 4.6, 2.4, 6.4, BRUSH), lines(front, "#e8c474", 0.85));
  s.push(lines([[P(-3.9, 4.6, 5.2), P(3.9, 4.6, 5.2), P(3.9, 3, 5.2)]], a.front, 0.9));
  return s;
}

export const ROBOT_SHAPES: Record<Ward, readonly Shape[]> = { west: sweeper("west"), east: sweeper("east") };

const COBALT = { light: "#6a8ff0", left: "#2f5fd6", right: "#1d3fa3", dark: "#132c74" };
const SLEEVE = { left: "#f2d08a", right: "#cfa959" };
const LID = { band: "#e1e6ef", top: "#fbfcff", dome: "#eef1f7", hole: "#262b36" };

/** Side band of a tapered cup between two heights, over the arc a0 → a1 (0 = right, π/2 = front). */
function band(r0: number, h0: number, r1: number, h1: number, a0: number, a1: number): Pt[] {
  return [...ellipse([0, -h0], r0, r0 / 2, 10, a0, a1), ...ellipse([0, -h1], r1, r1 / 2, 10, a1, a0)];
}

/** Takeaway cup: cobalt body, kraft sleeve, white lid. About 20 × 30 screen units. */
function cup(): Shape[] {
  const rb = 6.6, rt = 9.2, H = 23, r = (h: number) => lerp(rb, rt, h / H);
  return [
    castShadow([[-1.6, -1.6], [1.6, -1.6], [1.6, 1.6], [-1.6, 1.6]], 22, { clip: null, op: 0.24 }),
    poly(band(rb, 0, rt, H, 0, Math.PI), COBALT.right),
    poly(band(rb, 0, rt, H, Math.PI * 0.42, Math.PI), COBALT.left),
    poly(band(rb, 0, rt, H, Math.PI * 0.66, Math.PI * 0.8), COBALT.light),
    poly(band(r(8), 8, r(16), 16, 0, Math.PI), SLEEVE.right),
    poly(band(r(8), 8, r(16), 16, Math.PI * 0.42, Math.PI), SLEEVE.left),
    lines([ellipse([0, 0], rb, rb / 2, 10, 0, Math.PI)], COBALT.dark, 0.8),
    poly(band(rt + 0.5, H, rt + 0.5, H + 2.4, 0, Math.PI), LID.band),
    poly(ellipse([0, -(H + 2.4)], rt + 0.5, (rt + 0.5) / 2, 20), LID.top),
    poly(ellipse([0.6, -(H + 3.4)], 5.6, 2.8, 16), LID.dome),
    poly(ellipse([-3.6, -(H + 2.9)], 1.4, 0.7, 10), LID.hole),
  ];
}

export const CUP_SHAPES: readonly Shape[] = cup();
