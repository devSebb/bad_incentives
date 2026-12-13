/**
 * Clean City static layer: a terracotta piazza on a sandstone plate, stucco houses and a
 * campanile along the rear, cafés with coral awnings along the west, a fountain, orange trees,
 * cypresses, and the communal bin on the painted curb. Built once at module load.
 *
 * Bands (plan units): rear y < 12 holds everything tall. The west band x < 8 holds single-storey
 * cafés (that edge is also visually behind the plaza). The east and front bands hold only low
 * things. Nothing stands on the play area (x 8..92, y 12..86).
 */
import {
  BIN, BOUNDARY_X, FIELD, SLAB, box, castShadow, disc, ellipse, faceX, faceY, fill, flat, lerp, lines, loops, mix,
  planRing, poly, prism, project as P, ring, solid,
  type Pt, type Rect, type Shape, type Tones,
} from "./geometry";

export type SceneryItem = {
  readonly id: string;
  readonly kind: string;
  readonly footprint: Rect;
  readonly height: number;
  readonly shapes: readonly Shape[];
  readonly shadows: readonly Shape[];
};

const T = (top: string, left: string, right: string, dark: string): Tones => ({ top, left, right, dark });

const SAND = T("#ecd6b0", "#d8b585", "#bf9663", "#946d44");
const CURB = T("#f5e7cc", "#dcc39b", "#c6a77c", "#a2855c");
const TILE = { a: "#d9774a", b: "#cf6d42", c: "#e0855a", grout: "#b45a36", lit: "#f2ab82", front: "#b3593a", side: "#a04d2c" };
const STUCCO = {
  cream: T("#fdf5e4", "#f5e5c6", "#e0c9a1", "#b99d74"),
  apricot: T("#fde9d3", "#f6d4ae", "#dfb689", "#b58d63"),
  rose: T("#fcebe2", "#f3d3c4", "#dcb4a2", "#b48b7b"),
  ochre: T("#fdeec9", "#f4dca2", "#dcc07d", "#b39758"),
};
const ROOF = { lit: "#dc6b43", back: "#b54b2c", front: "#c95a37", side: "#a14227", ridge: "#ea916a", rib: "#8c3820", fascia: "#a8452a", fasciaSide: "#8a3720" };
const ROOF_T = T("#d9663f", "#c45535", "#a54528", "#7f331d");
const SHUTTER = { face: "#2f8f88", side: "#22706a", slat: "#1a5651" };
const GLASS = "#34444f", GLASS_LINE = "#6a7f8b";
const LIMESTONE = "#f3e9d6", LIMESTONE_SIDE = "#dccdb2";
const WOOD = { face: "#7c4b2c", line: "#55321c" };
const AWNING = { coral: "#ef7b5f", coralSide: "#d0593f", cream: "#fff3e3", creamSide: "#edd9bf" };
const POT = T("#e2825a", "#c95d33", "#ac4925", "#86371b");
const POT_RIM = T("#eda07a", "#d8744b", "#bd5c35", "#8f3f22");
const LEAF = { dark: "#2d5a26", mid: "#3f7a31", light: "#5f9c43", hi: "#86bf5c" };
const FRUIT = "#f6992a";
const CYPRESS = T("#5d9662", "#3f7648", "#2b5a34", "#1c3d24");
const IRON = T("#56726d", "#3a5450", "#2b413e", "#1d2e2c");
const LANTERN = T("#fff4c8", "#ffe39b", "#efc76b", "#c99a3c");
const FSTONE = T("#f7efde", "#e5d5b7", "#ccb892", "#a8926b");
const WATER = { top: "#8fd0dc", deep: "#5eaebf", hi: "#e3f6f9" };
const TOWER = T("#f7e5c3", "#efd5a8", "#d6b582", "#ad8a58");
const RATTAN = T("#d9a865", "#bb8646", "#9c6c33", "#6f4a20");
const MARBLE = T("#fbf8f1", "#e7e0d2", "#d2c8b5", "#aaa08c");
const BENCH_WOOD = T("#c98e57", "#ad7442", "#8f5c32", "#6a4224");
const PLANTER = T("#f1e3c6", "#dcc59c", "#c4a87b", "#9c8158");
const BOLLARD = T("#e9dcc2", "#cdb994", "#b39e78", "#8a7757");
const BIN_BODY = T("#68707a", "#4f565f", "#3e434b", "#272a30");
const BIN_LID = T("#f8d14a", "#e8b72b", "#c99a17", "#8f6c0c");
const PAINT = { teal: T("#16797d", "#0f6468", "#0b5155", "#073a3d"), cream: T("#fdf8ec", "#eee4cf", "#dccdb2", "#b3a587") };
const FLOWERS = ["#ec4f74", "#f7d24a", "#ff7a59", "#f2f0ff"];

const rect = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x0, y0, x1, y1 });
const corners = (r: Rect): Pt[] => [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]];
const item = (id: string, kind: string, footprint: Rect, height: number, shapes: Shape[], shadows: Shape[]): SceneryItem => ({ id, kind, footprint, height, shapes, shadows });

/** Foliage ball seen from any side: dark base, mid, light and a highlight, lit from the upper left. */
function foliage(c: Pt, r: number): Shape[] {
  return [
    poly(disc(c, r), LEAF.dark),
    poly(disc([c[0] - r * 0.12, c[1] - r * 0.12], r * 0.84), LEAF.mid),
    poly(disc([c[0] - r * 0.3, c[1] - r * 0.32], r * 0.52), LEAF.light),
    poly(disc([c[0] - r * 0.45, c[1] - r * 0.48], r * 0.2), LEAF.hi),
  ];
}

/* ------------------------------------------------------------------ ground */

function ground(): Shape[] {
  const { x0, y0, x1, y1 } = SLAB;
  const out: Shape[] = [
    solid(faceY(y1, x0, x1, -16, 0), SAND.left),
    solid(faceX(x1, y0, y1, -16, 0), SAND.right),
    solid(faceY(y1, x0, x1, -16, -13), SAND.dark),
    solid(faceX(x1, y0, y1, -16, -13), mix(SAND.dark, "#000000", 0.12)),
    solid(faceY(y1, x0, x1, -2.6, 0), SAND.top),
    solid(faceX(x1, y0, y1, -2.6, 0), mix(SAND.right, SAND.top, 0.45)),
    solid(flat(x0, y0, x1, y1, 0), SAND.top),
  ];
  const joints: Pt[][] = [];
  for (let x = x0 + 12; x < x1; x += 12) joints.push([P(x, y0), P(x, y1)]);
  for (let y = y0 + 12; y < y1; y += 12) joints.push([P(x0, y), P(x1, y)]);
  out.push(lines(joints, "#d6b888", 0.6, 0.75));
  return out;
}

function tiles(): Shape[] {
  const nx = 12, ny = 12, tw = (FIELD.x1 - FIELD.x0) / nx, th = (FIELD.y1 - FIELD.y0) / ny, g = 0.32, hb = 1.2;
  const tops: Record<"a" | "b" | "c", Pt[][]> = { a: [], b: [], c: [] };
  const fronts: Pt[][] = [], sides: Pt[][] = [], lit: Pt[][] = [];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const x0 = FIELD.x0 + i * tw + g, x1 = FIELD.x0 + (i + 1) * tw - g;
      const y0 = FIELD.y0 + j * th + g, y1 = FIELD.y0 + (j + 1) * th - g;
      const v = (i * 7 + j * 11 + ((i * j) % 3)) % 5;
      tops[v < 2 ? "a" : v < 4 ? "b" : "c"].push(flat(x0, y0, x1, y1, hb));
      fronts.push(faceY(y1, x0, x1, 0, hb));
      sides.push(faceX(x1, y0, y1, 0, hb));
      lit.push([P(x0, y1, hb), P(x0, y0, hb), P(x1, y0, hb)]);
    }
  }
  return [
    poly(flat(FIELD.x0, FIELD.y0, FIELD.x1, FIELD.y1, 0), TILE.grout),
    fill(fronts, TILE.front),
    fill(sides, TILE.side),
    fill(tops.a, TILE.a),
    fill(tops.b, TILE.b),
    fill(tops.c, TILE.c),
    lines(lit, TILE.lit, 0.55, 0.8),
  ];
}

function curb(): Shape[] {
  const { x0, y0, x1, y1 } = FIELD, w = 1.6, h = 2.5;
  return [
    ...box(x0 - w, y0 - w, x1 + w, y0, 0, h, CURB),
    ...box(x0 - w, y0, x0, y1, 0, h, CURB),
    ...box(x1, y0, x1 + w, y1, 0, h, CURB),
    ...box(x0 - w, y1, x1 + w, y1 + w, 0, h, CURB),
  ];
}

/** Striped teal and cream curb along x = 50, rear curb to front curb. */
function boundary(): Shape[] {
  const half = 1.7, len = 4, out: Shape[] = [];
  for (let j = 0, y = FIELD.y0; y < FIELD.y1 - 1e-9; j++, y += len) {
    out.push(...box(BOUNDARY_X - half, y, BOUNDARY_X + half, y + len, 0, 3.2, j % 2 ? PAINT.cream : PAINT.teal));
  }
  return out;
}

/* ------------------------------------------------------------------ houses */

const HY0 = -21, HY1 = -8, RISE = 16, EAVE = 1;

function windowBox(c: number, y: number, hb: number): Shape[] {
  const out = box(c - 1.6, y, c + 1.6, y + 0.9, hb - 5.4, hb - 2.4, POT);
  for (let k = 0; k < 4; k++) out.push(poly(disc(P(c - 1.2 + k * 0.8, y + 0.45, hb - 2.2), 1.3, 10), LEAF.mid));
  for (let k = 0; k < 4; k++) out.push(poly(disc(P(c - 1.2 + k * 0.8, y + 0.45, hb - 1.1 + (k % 2) * 0.8), 0.9, 8), FLOWERS[k]));
  return out;
}

type HouseSpec = { id: string; x0: number; x1: number; h: number; t: Tones; boxes?: readonly number[]; chimney?: boolean; side?: boolean };

function house({ id, x0, x1, h, t, boxes = [], chimney = false, side = false }: HouseSpec): SceneryItem {
  const y0 = HY0, y1 = HY1, floors = 3, groundH = 40, upper = (h - groundH - 12) / (floors - 1);
  const s: Shape[] = [
    ...box(x0, y0, x1, y1, 0, h, t),
    solid(faceY(y1, x0, x1, 0, 6), mix(t.left, t.dark, 0.45)),
    solid(faceX(x1, y0, y1, 0, 6), mix(t.right, t.dark, 0.45)),
  ];
  for (let f = 1; f < floors; f++) {
    const hf = groundH + (f - 1) * upper;
    s.push(solid(faceY(y1, x0, x1, hf - 1.8, hf), t.top), solid(faceX(x1, y0, y1, hf - 1.8, hf), mix(t.right, t.top, 0.35)));
  }
  const stone: Pt[][] = [], glass: Pt[][] = [], glassLines: Pt[][] = [], wood: Pt[][] = [], woodLines: Pt[][] = [];
  const shutters: Pt[][] = [], slats: Pt[][] = [], sideStone: Pt[][] = [], sideGlass: Pt[][] = [], sideShutters: Pt[][] = [];
  const planters: Shape[] = [];
  const cols = x1 - x0 >= 16 ? 3 : 2, door = cols === 3 ? 1 : 0;
  const levels = Array.from({ length: floors - 1 }, (_, f) => {
    const hb = groundH + f * upper + upper * 0.24;
    return [hb, hb + upper * 0.52] as const;
  });
  let w = 0;
  for (let i = 0; i < cols; i++) {
    const c = x0 + ((x1 - x0) * (i + 0.5)) / cols;
    if (i === door) {
      stone.push(faceY(y1, c - 1.8, c + 1.8, 0, 32));
      wood.push(faceY(y1, c - 1.25, c + 1.25, 0, 27.5));
      glass.push(faceY(y1, c - 1.25, c + 1.25, 28.3, 30.8));
      woodLines.push([P(c, y1, 0), P(c, y1, 27.5)]);
    } else {
      stone.push(faceY(y1, c - 1.8, c + 1.8, 5, 30));
      glass.push(faceY(y1, c - 1.3, c + 1.3, 7, 28));
      glassLines.push([P(c, y1, 7), P(c, y1, 28)]);
    }
    for (const [hb, ht] of levels) {
      stone.push(faceY(y1, c - 1.6, c + 1.6, hb - 2.2, hb));
      glass.push(faceY(y1, c - 1.05, c + 1.05, hb, ht));
      glassLines.push([P(c, y1, hb), P(c, y1, ht)], [P(c - 1.05, y1, lerp(hb, ht, 0.62)), P(c + 1.05, y1, lerp(hb, ht, 0.62))]);
      for (const [a, b] of [[c - 2.3, c - 1.05], [c + 1.05, c + 2.3]]) {
        shutters.push(faceY(y1, a, b, hb, ht));
        for (let k = hb + 2; k < ht - 1; k += 2.4) slats.push([P(a, y1, k), P(b, y1, k)]);
      }
      if (boxes.includes(w)) planters.push(...windowBox(c, y1, hb));
      w++;
    }
  }
  if (side) {
    const yc = (y0 + y1) / 2;
    for (const [hb, ht] of levels) {
      sideStone.push(faceX(x1, yc - 1.6, yc + 1.6, hb - 2.2, hb));
      sideGlass.push(faceX(x1, yc - 1.05, yc + 1.05, hb, ht));
      sideShutters.push(faceX(x1, yc - 2.3, yc - 1.05, hb, ht), faceX(x1, yc + 1.05, yc + 2.3, hb, ht));
    }
  }
  s.push(
    fill(stone, LIMESTONE), fill(glass, GLASS), lines(glassLines, GLASS_LINE, 0.6), fill(wood, WOOD.face), lines(woodLines, WOOD.line, 0.7),
    fill(shutters, SHUTTER.face), lines(slats, SHUTTER.slat, 0.55),
  );
  if (side) s.push(fill(sideStone, LIMESTONE_SIDE), fill(sideGlass, GLASS), fill(sideShutters, SHUTTER.side));
  s.push(...planters);

  const ex0 = x0 - EAVE, ex1 = x1 + EAVE, ey0 = y0 - EAVE, ey1 = y1 + EAVE, hd = (ey1 - ey0) / 2, ym = (ey0 + ey1) / 2;
  const rx0 = ex0 + hd, rx1 = Math.max(rx0, ex1 - hd), top = h + RISE;
  const A = P(ex0, ey0, h), B = P(ex1, ey0, h), C = P(ex1, ey1, h), D = P(ex0, ey1, h), R1 = P(rx0, ym, top), R2 = P(rx1, ym, top);
  s.push(solid([A, B, R2, R1], ROOF.back), solid([A, R1, D], ROOF.lit), solid([B, C, R2], ROOF.side), solid([D, C, R2, R1], ROOF.front));
  const ribs: Pt[][] = [];
  for (let x = ex0 + 1.2; x < ex1 - 0.6; x += 1.5) {
    const sL = (x - ex0) / (rx0 - ex0), sR = (ex1 - x) / (ex1 - rx1);
    const end = x < rx0 ? P(x, lerp(ey1, ym, sL), h + RISE * sL) : x > rx1 ? P(x, lerp(ey1, ym, sR), h + RISE * sR) : P(x, ym, top);
    ribs.push([P(x, ey1, h), end]);
  }
  s.push(
    lines(ribs, ROOF.rib, 0.6, 0.55),
    lines([[D, R1, R2, C]], ROOF.ridge, 0.9),
    solid(faceY(ey1, ex0, ex1, h - 3, h), ROOF.fascia),
    solid(faceX(ex1, ey0, ey1, h - 3, h), ROOF.fasciaSide),
  );
  if (chimney) {
    const cx = (rx0 + rx1) / 2;
    s.push(...box(cx - 0.9, ym - 2.6, cx + 0.9, ym - 0.6, top - 2, top + 9, t), ...box(cx - 1.2, ym - 2.9, cx + 1.2, ym - 0.3, top + 9, top + 11, ROOF_T));
  }
  const footprint = rect(ex0, ey0, ex1, ey1);
  return item(id, "house", footprint, top + (chimney ? 11 : 0), s, [castShadow(corners(rect(x0, y0, x1, y1)), h + 8)]);
}

/* ------------------------------------------------------------------ campanile */

function arch(y: number, cx: number, r: number, rv: number, h0: number, hs: number, n = 8): Pt[] {
  const pts: Pt[] = [P(cx - r, y, h0), P(cx + r, y, h0)];
  for (let i = 0; i <= n; i++) {
    const a = (Math.PI * i) / n;
    pts.push(P(cx + r * Math.cos(a), y, hs + rv * Math.sin(a)));
  }
  return pts;
}
function archX(x: number, cy: number, r: number, rv: number, h0: number, hs: number, n = 8): Pt[] {
  const pts: Pt[] = [P(x, cy - r, h0), P(x, cy + r, h0)];
  for (let i = 0; i <= n; i++) {
    const a = (Math.PI * i) / n;
    pts.push(P(x, cy + r * Math.cos(a), hs + rv * Math.sin(a)));
  }
  return pts;
}

function campanile(): SceneryItem {
  const x0 = -12, x1 = -4, y0 = -18, y1 = -10, h = 158, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const plinth = T(mix(TOWER.top, TOWER.dark, 0.25), mix(TOWER.left, TOWER.dark, 0.3), mix(TOWER.right, TOWER.dark, 0.3), TOWER.dark);
  const s: Shape[] = [...box(x0 - 0.7, y0 - 0.7, x1 + 0.7, y1 + 0.7, 0, 9, plinth), ...box(x0, y0, x1, y1, 9, h, TOWER)];
  const quoinF: Pt[][] = [], quoinS: Pt[][] = [];
  for (let k = 12, j = 0; k < h - 56; k += 9, j++) {
    const a = j % 2 ? 1.5 : 0.8;
    quoinF.push(faceY(y1, x1 - a, x1, k, k + 4.6), faceY(y1, x0, x0 + a, k, k + 4.6));
    quoinS.push(faceX(x1, y1 - (j % 2 ? 0.8 : 1.5), y1, k, k + 4.6));
  }
  s.push(fill(quoinF, TOWER.top), fill(quoinS, mix(TOWER.right, TOWER.top, 0.45)));
  s.push(poly(arch(y1, cx, 1.9, 8, 9, 25), LIMESTONE), poly(arch(y1, cx, 1.35, 5.8, 9, 25), WOOD.face), lines([[P(cx, y1, 9), P(cx, y1, 30.8)]], WOOD.line, 0.7));
  const hc = h - 66;
  const dial = Array.from({ length: 20 }, (_, i) => {
    const a = (2 * Math.PI * i) / 20;
    return P(cx + 2.2 * Math.cos(a), y1, hc + 9.4 * Math.sin(a));
  });
  const rim = Array.from({ length: 20 }, (_, i) => {
    const a = (2 * Math.PI * i) / 20;
    return P(cx + 2.6 * Math.cos(a), y1, hc + 11 * Math.sin(a));
  });
  s.push(poly(rim, LIMESTONE_SIDE), poly(dial, "#fffaf0"), lines([[P(cx, y1, hc + 7.4), P(cx, y1, hc), P(cx + 1.3, y1, hc - 2.2)]], "#3a2a22", 0.9));
  s.push(solid(faceY(y1, x0, x1, h - 52, h - 49), TOWER.top), solid(faceX(x1, y0, y1, h - 52, h - 49), mix(TOWER.right, TOWER.top, 0.4)));
  const dark = "#3b2b23", bronze = "#c8963c";
  const front = [cx - 1.9, cx + 1.9], east = [cy - 1.9, cy + 1.9];
  for (const c of front) s.push(poly(arch(y1, c, 1.15, 4.8, h - 44, h - 21), dark), poly([P(c - 0.7, y1, h - 34), P(c + 0.7, y1, h - 34), P(c + 0.4, y1, h - 27), P(c - 0.4, y1, h - 27)], bronze));
  for (const c of east) s.push(poly(archX(x1, c, 1.15, 4.8, h - 44, h - 21), mix(dark, "#000000", 0.2)), poly([P(x1, c - 0.7, h - 34), P(x1, c + 0.7, h - 34), P(x1, c + 0.4, h - 27), P(x1, c - 0.4, h - 27)], mix(bronze, "#000000", 0.18)));
  s.push(...box(x0 - 0.9, y0 - 0.9, x1 + 0.9, y1 + 0.9, h, h + 3, T(TOWER.top, TOWER.top, mix(TOWER.right, TOWER.top, 0.3), TOWER.dark)));
  const b = h + 3, apex = P(cx, cy, h + 25), a0 = P(x0 - 0.6, y0 - 0.6, b), a1 = P(x1 + 0.6, y0 - 0.6, b), a2 = P(x1 + 0.6, y1 + 0.6, b), a3 = P(x0 - 0.6, y1 + 0.6, b);
  s.push(solid([a0, a1, apex], ROOF.back), solid([a0, a3, apex], ROOF.lit), solid([a1, a2, apex], ROOF.side), solid([a3, a2, apex], ROOF.front));
  s.push(lines([[a3, apex, a2], [apex, a1]], ROOF.ridge, 0.8), lines([[apex, P(cx, cy, h + 32)]], IRON.right, 1.1), poly(disc(P(cx, cy, h + 33), 1.5, 10), "#d7a84a"));
  return item("campanile", "tower", rect(x0 - 0.9, y0 - 0.9, x1 + 0.9, y1 + 0.9), h + 34, s, [castShadow(corners(rect(x0 - 0.7, y0 - 0.7, x1 + 0.7, y1 + 0.7)), h * 0.85)]);
}

/* ------------------------------------------------------------------ cafés */

function chair(x: number, y: number, back: "rear" | "front"): Shape[] {
  const yb = back === "rear" ? y - 0.8 : y + 0.8, out: Shape[] = [];
  const panel = [...box(x - 0.8, yb - 0.15, x + 0.8, yb + 0.15, 8.2, 15, RATTAN), lines([[P(x - 0.8, yb + 0.15, 11), P(x + 0.8, yb + 0.15, 11)], [P(x - 0.8, yb + 0.15, 13.2), P(x + 0.8, yb + 0.15, 13.2)]], RATTAN.dark, 0.5)];
  if (back === "rear") out.push(...panel);
  out.push(lines([[P(x - 0.8, y + 0.8, 0), P(x - 0.8, y + 0.8, 7)], [P(x + 0.8, y + 0.8, 0), P(x + 0.8, y + 0.8, 7)], [P(x + 0.8, y - 0.8, 0), P(x + 0.8, y - 0.8, 7)]], RATTAN.dark, 0.8));
  out.push(...box(x - 0.8, y - 0.8, x + 0.8, y + 0.8, 7, 8.2, RATTAN));
  if (back === "front") out.push(...panel);
  return out;
}

function table(x: number, y: number): Shape[] {
  return [
    ...chair(x, y - 2.7, "rear"),
    poly(ring(x, y, 1.1, 0, 12), "#2e3236"),
    lines([[P(x, y, 0), P(x, y, 12.4)]], "#33373b", 1.3),
    ...prism(x, y, 2, 2, 12.4, 13.6, MARBLE, 16),
    ...chair(x, y + 2.7, "front"),
  ];
}

function cafe(id: string, y0: number, y1: number, h: number, t: Tones, tables: readonly number[], menu?: number): SceneryItem {
  const x0 = -14, x1 = -4, xe = 1.5, hA = 44, hB = 35, ya0 = y0 + 1.4, ya1 = y1 - 1.4, frame = "#25524d";
  const s: Shape[] = [...box(x0, y0, x1, y1, 0, h, t), solid(faceY(y1, x0, x1, 0, 4), mix(t.left, t.dark, 0.45)), solid(faceX(x1, y0, y1, 0, 4), mix(t.right, t.dark, 0.45))];
  s.push(solid(faceX(x1, y0 + 2, y1 - 2, 3, 33), frame), poly(faceX(x1, y0 + 2.7, y1 - 2.7, 4.5, 31.5), GLASS));
  const mull: Pt[][] = [[P(x1, y0 + 2.7, 24), P(x1, y1 - 2.7, 24)]];
  const n = Math.round((y1 - y0 - 5.4) / 4);
  for (let k = 1; k < n; k++) {
    const y = lerp(y0 + 2.7, y1 - 2.7, k / n);
    mull.push([P(x1, y, 4.5), P(x1, y, 31.5)]);
  }
  s.push(lines(mull, frame, 1), poly(faceX(x1, y1 - 6.2, y1 - 3.4, 4.5, 23.4), mix(GLASS, WOOD.face, 0.55)));
  s.push(solid(faceX(x1, y0 + 1.6, y1 - 1.6, h - 11, h - 4.5), SHUTTER.side), loops([faceX(x1, y0 + 2.4, y1 - 2.4, h - 9.6, h - 5.9)], "#e9d9b4", 0.6, 0.85));
  s.push(...box(x0 - 0.4, y0 - 0.4, x1 + 0.4, y1 + 0.4, h, h + 3, ROOF_T), poly(flat(x0 + 0.8, y0 + 0.8, x1 - 0.8, y1 - 0.8, h + 3), mix(t.top, t.dark, 0.35)));
  const shadows: Shape[] = [castShadow(corners(rect(x0, y0, x1, y1)), h), castShadow(corners(rect(x1, ya0, xe, ya1)), hB, { float: true, op: 0.16 })];
  for (const ty of tables) {
    s.push(...table(-1.4, ty));
    shadows.push(castShadow(planRing(-1.4, ty, 2.2, 10), 13.6, { op: 0.14 }));
  }
  if (menu !== undefined) {
    s.push(...box(-0.4, menu - 1.1, 0.2, menu + 1.1, 0, 12, T("#4b4f52", "#2f3437", "#25292c", "#191c1e")));
    s.push(lines([[P(0.2, menu - 0.6, 9.6), P(0.2, menu + 0.6, 9.6)], [P(0.2, menu - 0.6, 7.4), P(0.2, menu + 0.6, 7.4)], [P(0.2, menu - 0.6, 5.2), P(0.2, menu + 0.3, 5.2)]], "#f4efe2", 0.55, 0.85));
  }
  s.push(lines([[P(x1, ya0 + 0.3, hA - 11), P(xe, ya0 + 0.3, hB)], [P(x1, ya1 - 0.3, hA - 11), P(xe, ya1 - 0.3, hB)]], "#2b2f33", 0.8));
  const stripes = Math.max(4, Math.round((ya1 - ya0) / 1.9)), sw = (ya1 - ya0) / stripes;
  const tops: [Pt[][], Pt[][]] = [[], []], vals: [Pt[][], Pt[][]] = [[], []];
  for (let k = 0; k < stripes; k++) {
    const a = ya0 + k * sw, b = a + sw;
    tops[k % 2].push([P(x1, a, hA), P(x1, b, hA), P(xe, b, hB), P(xe, a, hB)]);
    vals[k % 2].push([P(xe, a, hB), P(xe, b, hB), P(xe, b, hB - 4), P(xe, (a + b) / 2, hB - 5.8), P(xe, a, hB - 4)]);
  }
  s.push(fill(tops[0], AWNING.coral), fill(tops[1], AWNING.cream), fill(vals[0], AWNING.coralSide), fill(vals[1], AWNING.creamSide));
  s.push(solid([P(x1, ya1, hA), P(xe, ya1, hB), P(xe, ya1, hB - 4), P(x1, ya1, hA - 2.4)], mix(AWNING.coral, AWNING.coralSide, 0.4)));
  return item(id, "cafe", rect(x0 - 0.4, y0 - 0.4, xe, y1 + 0.4), h + 3, s, shadows);
}

/* ------------------------------------------------------------------ fountain */

/** Bowl with water: rim disc, water set into it, the near half of the rim redrawn over the water. */
function water(cx: number, cy: number, rOuter: number, rInner: number, hRim: number, depth: number): Shape[] {
  const n = 16, hw = hRim - depth;
  const near: Pt[] = [];
  for (let i = 0; i <= 8; i++) {
    const a = -Math.PI / 4 + (Math.PI * i) / 8;
    near.push(P(cx + rOuter * Math.cos(a), cy + rOuter * Math.sin(a), hRim));
  }
  for (let i = 8; i >= 0; i--) {
    const a = -Math.PI / 4 + (Math.PI * i) / 8;
    near.push(P(cx + rInner * Math.cos(a), cy + rInner * Math.sin(a), hRim));
  }
  return [
    poly(ring(cx, cy, rInner, hRim, n), FSTONE.dark),
    poly(ring(cx, cy, rInner, hw, n), WATER.top),
    poly(near, FSTONE.top),
  ];
}

function fountain(cx: number, cy: number): SceneryItem {
  const s: Shape[] = [
    ...prism(cx, cy, 7, 7, 0, 3, T(FSTONE.left, FSTONE.right, FSTONE.dark, FSTONE.dark), 8),
    ...prism(cx, cy, 6.2, 6.2, 3, 11, FSTONE, 8),
    ...water(cx, cy, 6.2, 5.3, 11, 1.6),
    loops([ellipse(P(cx + 1.6, cy + 1.2, 9.4), 6, 3, 14), ellipse(P(cx - 2, cy + 2.4, 9.4), 3.4, 1.7, 12)], WATER.hi, 0.6, 0.8),
    ...prism(cx, cy, 1.5, 1.5, 9.4, 27, FSTONE, 12),
    ...prism(cx, cy, 1.6, 5, 26, 32, FSTONE, 16),
    ...water(cx, cy, 5, 4.3, 32, 0.6),
    ...prism(cx, cy, 0.9, 0.9, 31.4, 46, FSTONE, 10),
    ...prism(cx, cy, 0.9, 2.6, 44, 48, FSTONE, 14),
    ...water(cx, cy, 2.6, 2.1, 48, 0.4),
    ...prism(cx, cy, 0.5, 0.5, 47.6, 53, FSTONE, 8),
    poly(disc(P(cx, cy, 54.4), 1.6, 10), FSTONE.top),
  ];
  const jets: Pt[][] = [];
  for (const a of [-0.35, 0.78, 1.9]) {
    const pts: Pt[] = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, r = lerp(2.6, 4.1, t), hh = 48 + 3 * t - 19.6 * t * t;
      pts.push(P(cx + r * Math.cos(a), cy + r * Math.sin(a), hh));
    }
    jets.push(pts);
  }
  for (const a of [0.2, 1.35]) {
    const pts: Pt[] = [];
    for (let i = 0; i <= 8; i++) {
      const t = i / 8, r = lerp(5, 5.15, t), hh = lerp(32, 9.4, t * t);
      pts.push(P(cx + r * Math.cos(a), cy + r * Math.sin(a), hh));
    }
    jets.push(pts);
  }
  s.push(lines(jets, WATER.hi, 1.1, 0.9));
  return item("fountain", "fountain", rect(cx - 7, cy - 7, cx + 7, cy + 7), 56, s, [castShadow(planRing(cx, cy, 6.6, 12), 22)]);
}

/* ------------------------------------------------------------------ plants and street furniture */

function orangeTree(id: string, x: number, y: number): SceneryItem {
  const c = P(x, y, 29);
  const s: Shape[] = [
    ...prism(x, y, 1.5, 2.1, 0, 8, POT, 14),
    ...prism(x, y, 2.35, 2.35, 8, 9.6, POT_RIM, 14),
    poly(ring(x, y, 1.9, 9.6, 14), "#5b3a24"),
    lines([[P(x, y, 9.6), P(x, y, 21)]], "#6b4a2e", 1.8),
    ...foliage(c, 11),
  ];
  const fruit: Pt[] = [[-5.5, -1.5], [3, -6.4], [6.2, 2], [-1, 4.6], [-6.4, 4.4], [1.6, -0.6], [7, -3.4]];
  s.push(fill(fruit.map(([dx, dy]) => disc([c[0] + dx, c[1] + dy], 1.5, 8)), FRUIT));
  s.push(fill(fruit.map(([dx, dy]) => disc([c[0] + dx - 0.5, c[1] + dy - 0.5], 0.5, 6)), "#ffd27a"));
  return item(id, "orange-tree", rect(x - 3, y - 3, x + 3, y + 3), 41, s, [castShadow(planRing(x, y, 2.5, 10), 34, { op: 0.16 })]);
}

function cypress(id: string, x: number, y: number, H: number, W = 8.5): SceneryItem {
  const [bx, by] = P(x, y);
  const prof = [0.42, 0.8, 0.96, 1, 0.94, 0.8, 0.6, 0.36, 0];
  const at = (k: number, f: number): Pt => [bx + f * W * prof[k], by - 3 - (H * k) / (prof.length - 1)];
  const left = prof.map((_, k) => at(k, -1)), right = prof.map((_, k) => at(k, 1));
  const mid = prof.map((_, k) => at(k, -0.12));
  const lit = prof.slice(1, -2).map((_, i) => at(i + 1, -0.82)).concat(prof.slice(1, -2).map((_, i) => at(i + 1, -0.5)).reverse());
  const s: Shape[] = [
    poly([[bx - 1, by], [bx + 1, by], [bx + 1, by - 4], [bx - 1, by - 4]], "#5a3b26"),
    poly([...left, ...right.slice(0, -1).reverse()], CYPRESS.right),
    poly([...left, ...mid.slice(0, -1).reverse()], CYPRESS.left),
    poly(lit, CYPRESS.top),
    poly([at(0, -1), at(0, 1), at(1, 0.8), at(1, -0.8)], CYPRESS.dark),
  ];
  return item(id, "cypress", rect(x - 1.8, y - 1.8, x + 1.8, y + 1.8), H + 3, s, [castShadow(planRing(x, y, 1.6, 10), H * 0.8, { op: 0.17 })]);
}

function lamp(id: string, x: number, y: number): SceneryItem {
  const [px, py] = P(x, y);
  const s: Shape[] = [
    ...prism(x, y, 1.05, 0.9, 0, 5, IRON, 10),
    ...prism(x, y, 0.6, 0.6, 5, 8, IRON, 8),
    lines([[P(x, y, 8), P(x, y, 64)]], IRON.right, 2.2),
    lines([[[px - 0.5, py - 8], [px - 0.5, py - 64]]], IRON.top, 0.7),
    ...prism(x, y, 0.95, 0.95, 64, 66, IRON, 8),
    ...box(x - 1, y - 1, x + 1, y + 1, 66, 74, LANTERN),
  ];
  const b = 74, apex = P(x, y, 79), c0 = P(x - 1.3, y - 1.3, b), c1 = P(x + 1.3, y - 1.3, b), c2 = P(x + 1.3, y + 1.3, b), c3 = P(x - 1.3, y + 1.3, b);
  s.push(solid([c3, c2, apex], IRON.left), solid([c1, c2, apex], IRON.right), solid([c0, c3, apex], IRON.top), lines([[apex, P(x, y, 82)]], IRON.right, 0.9));
  return item(id, "lamp", rect(x - 1.3, y - 1.3, x + 1.3, y + 1.3), 82, s, [castShadow(planRing(x, y, 0.9, 8), 62, { op: 0.13 })]);
}

function planter(id: string, x0: number, y0: number, x1: number, y1: number, flowers = false): SceneryItem {
  const s: Shape[] = [...box(x0, y0, x1, y1, 0, 8, PLANTER), poly(flat(x0 + 0.6, y0 + 0.6, x1 - 0.6, y1 - 0.6, 8), "#6a4a2e")];
  const along = x1 - x0 >= y1 - y0, n = Math.max(2, Math.round(Math.max(x1 - x0, y1 - y0) / 3.4));
  for (let k = 0; k < n; k++) {
    const t = (k + 0.5) / n, cx = along ? lerp(x0, x1, t) : (x0 + x1) / 2, cy = along ? (y0 + y1) / 2 : lerp(y0, y1, t);
    s.push(...foliage(P(cx, cy, 11.5), 4.6));
    if (flowers) s.push(fill([disc(P(cx - 0.5, cy + 0.4, 13.5), 1, 8), disc(P(cx + 0.6, cy - 0.3, 15), 0.9, 8)], FLOWERS[k % 3]));
  }
  return item(id, "planter", rect(x0, y0, x1, y1), 17, s, [castShadow(corners(rect(x0, y0, x1, y1)), 12, { op: 0.15 })]);
}

function roundPlanter(id: string, x: number, y: number): SceneryItem {
  const s: Shape[] = [...prism(x, y, 2.4, 2.8, 0, 6.5, PLANTER, 16), poly(ring(x, y, 2.3, 6.5, 16), "#6a4a2e"), ...foliage(P(x, y, 9.5), 5.6)];
  s.push(fill([disc(P(x - 0.8, y + 0.6, 11.5), 1.1, 8), disc(P(x + 1, y - 0.4, 13), 1, 8), disc(P(x - 0.2, y - 1, 14.4), 0.9, 8)], FLOWERS[0]));
  return item(id, "planter", rect(x - 2.8, y - 2.8, x + 2.8, y + 2.8), 15, s, [castShadow(planRing(x, y, 2.8, 12), 10, { op: 0.15 })]);
}

function bench(id: string, along: "x" | "y", a0: number, a1: number, c: number): SceneryItem {
  const s: Shape[] = [];
  const legs: Pt[][] = [];
  if (along === "x") {
    for (const x of [a0 + 0.4, a1 - 0.4]) legs.push([P(x, c + 1.6, 0), P(x, c + 1.6, 5.6)]);
    s.push(lines(legs, IRON.right, 1), ...box(a0, c, a1, c + 1.6, 5.6, 6.8, BENCH_WOOD), ...box(a0, c + 1.6, a1, c + 1.95, 7.4, 13, BENCH_WOOD));
    s.push(lines([[P(a0, c + 1.95, 10.2), P(a1, c + 1.95, 10.2)]], BENCH_WOOD.dark, 0.5));
    return item(id, "bench", rect(a0, c, a1, c + 1.95), 13, s, [castShadow(corners(rect(a0, c, a1, c + 1.95)), 9, { op: 0.14 })]);
  }
  for (const y of [a0 + 0.4, a1 - 0.4]) legs.push([P(c + 1.6, y, 0), P(c + 1.6, y, 5.6)]);
  s.push(lines(legs, IRON.right, 1), ...box(c, a0, c + 1.6, a1, 5.6, 6.8, BENCH_WOOD), ...box(c + 1.6, a0, c + 1.95, a1, 7.4, 13, BENCH_WOOD));
  s.push(lines([[P(c + 1.95, a0, 10.2), P(c + 1.95, a1, 10.2)]], BENCH_WOOD.dark, 0.5));
  return item(id, "bench", rect(c, a0, c + 1.95, a1), 13, s, [castShadow(corners(rect(c, a0, c + 1.95, a1)), 9, { op: 0.14 })]);
}

function bollard(id: string, x: number, y: number): SceneryItem {
  const s = [...prism(x, y, 0.8, 0.8, 0, 8, BOLLARD, 10), ...prism(x, y, 0.95, 0.6, 8, 9.6, T(BOLLARD.top, BOLLARD.top, BOLLARD.left, BOLLARD.dark), 10)];
  return item(id, "bollard", rect(x - 0.95, y - 0.95, x + 0.95, y + 0.95), 9.6, s, [castShadow(planRing(x, y, 0.8, 8), 9, { op: 0.15 })]);
}

/* ------------------------------------------------------------------ bin (play fixture) */

export const BIN_FOOTPRINT: Rect = rect(BIN.x - 4.5, BIN.y - 3.5, BIN.x + 4.5, BIN.y + 3.5);

function bin(): { shapes: Shape[]; shadow: Shape } {
  const { x0, y0, x1, y1 } = BIN_FOOTPRINT, cx = BIN.x;
  const s: Shape[] = [
    ...box(x0 + 0.4, y0 + 0.4, x1 - 0.4, y1 - 0.4, 0, 2, T(BIN_BODY.dark, BIN_BODY.dark, mix(BIN_BODY.dark, "#000000", 0.2), BIN_BODY.dark)),
    ...box(x0, y0, x1, y1, 2, 19, BIN_BODY),
    solid(faceY(y1, x0, x1, 2, 4), BIN_BODY.dark), solid(faceX(x1, y0, y1, 2, 4), mix(BIN_BODY.dark, "#000000", 0.15)),
    solid(faceY(y1, x0, x1, 17, 19), mix(BIN_BODY.left, BIN_BODY.top, 0.4)), solid(faceX(x1, y0, y1, 17, 19), mix(BIN_BODY.right, BIN_BODY.top, 0.3)),
  ];
  const slats: Pt[][] = [], side: Pt[][] = [];
  for (let x = x0 + 1.5; x < x1 - 0.5; x += 1.5) slats.push([P(x, y1, 4), P(x, y1, 17)]);
  for (let y = y0 + 1.4; y < y1 - 0.5; y += 1.4) side.push([P(x1, y, 4), P(x1, y, 17)]);
  s.push(lines(slats, BIN_BODY.dark, 0.7, 0.7), lines(side, BIN_BODY.dark, 0.7, 0.8));
  s.push(poly(faceY(y1, cx - 2.4, cx + 2.4, 5.4, 15.6), mix(BIN_BODY.left, BIN_BODY.dark, 0.5)));
  s.push(poly([P(cx - 0.7, y1, 14.6), P(cx + 0.7, y1, 14.6), P(cx + 0.7, y1, 10.6), P(cx + 1.8, y1, 10.6), P(cx, y1, 6.6), P(cx - 1.8, y1, 10.6), P(cx - 0.7, y1, 10.6)], "#fbf6ea"));
  s.push(...box(x0 - 0.5, y0 - 0.5, x1 + 0.5, y1 + 0.5, 19, 23.5, BIN_LID));
  s.push(poly(flat(x0 + 1.6, y0 + 2, x1 - 1.6, y1 - 2, 23.5), "#1b1d21"), poly(faceY(y0 + 2, x0 + 1.6, x1 - 1.6, 21.6, 23.5), "#3a3e45"), poly(faceX(x0 + 1.6, y0 + 2, y1 - 2, 21.6, 23.5), "#2c2f35"));
  return { shapes: s, shadow: castShadow(corners(BIN_FOOTPRINT), 23.5, { op: 0.22 }) };
}

/* ------------------------------------------------------------------ assembly */

const HOUSES: HouseSpec[] = [
  { id: "house-1", x0: 0, x1: 15, h: 140, t: STUCCO.cream, boxes: [3], chimney: true },
  { id: "house-2", x0: 16, x1: 32, h: 122, t: STUCCO.apricot, boxes: [4, 5] },
  { id: "house-3", x0: 33, x1: 47, h: 150, t: STUCCO.rose, boxes: [1], chimney: true },
  { id: "house-4", x0: 48, x1: 66, h: 128, t: STUCCO.ochre, boxes: [0, 2] },
  { id: "house-5", x0: 67, x1: 81, h: 144, t: STUCCO.cream, boxes: [3], chimney: true },
  { id: "house-6", x0: 82, x1: 96, h: 118, t: STUCCO.apricot, boxes: [2], side: true },
];

const depth = (r: Rect) => (r.x0 + r.x1 + r.y0 + r.y1) / 2;

/** Every scenery item, sorted far to near (painter's order). */
export const SCENERY: readonly SceneryItem[] = [
  campanile(),
  ...HOUSES.map(house),
  cypress("cypress-rw-1", -14, -6, 104),
  cypress("cypress-rw-2", -13, 3, 86, 7.5),
  orangeTree("orange-rear-1", 9, 1),
  orangeTree("orange-rear-2", 40, 1),
  orangeTree("orange-rear-3", 88, 1),
  lamp("lamp-rear-1", 26, 4),
  lamp("lamp-rear-2", 78, 4),
  fountain(60, -1),
  cypress("cypress-re-1", 100, -15, 108),
  cypress("cypress-re-2", 103.5, -7, 90, 7.5),
  cafe("cafe-a", 14, 36, 58, STUCCO.ochre, [19.6, 29.6]),
  orangeTree("orange-west-1", -1.6, 40),
  cafe("cafe-b", 44, 68, 54, STUCCO.rose, [55], 63.4),
  orangeTree("orange-west-2", -1.6, 73),
  planter("planter-west", -12, 72, -7, 80, true),
  cypress("cypress-fw-1", -10, 90, 96),
  cypress("cypress-fw-2", -4.5, 97, 78, 7.5),
  planter("planter-east-1", 100, 18, 104, 26),
  bench("bench-east", "y", 38, 46, 100.2),
  planter("planter-east-2", 100, 56, 104, 64),
  bollard("bollard-east-1", 99.6, 74),
  bollard("bollard-east-2", 99.6, 82),
  planter("planter-front-1", 12, 96, 20, 100, true),
  bench("bench-front", "x", 28, 36, 96.6),
  bollard("bollard-front-1", 44, 96.6),
  bollard("bollard-front-2", 56, 96.6),
  planter("planter-front-2", 66, 96, 74, 100, true),
  bollard("bollard-front-3", 84, 96.6),
  roundPlanter("planter-front-east", 101.5, 97.5),
].sort((a, b) => depth(a.footprint) - depth(b.footprint));

const BIN_PARTS = bin();

/** Painter's layers of the static scene, back to front. Robots and cups are drawn after all of them. */
export const STATIC_LAYERS = {
  ground: [...ground(), ...tiles(), ...curb()],
  boundary: boundary(),
  shadows: [...SCENERY.flatMap((s) => s.shadows), BIN_PARTS.shadow],
  scenery: SCENERY,
  bin: BIN_PARTS.shapes,
} as const;

/** Every screen point the static layer draws, for framing checks. */
export function staticPoints(): Pt[] {
  const { ground: g, boundary: b, shadows, scenery, bin: n } = STATIC_LAYERS;
  return [...g, ...b, ...shadows, ...scenery.flatMap((s) => s.shapes), ...n].flatMap((s) => s.pts);
}

/** Tightly framed around the plate and the campanile (about 12 units of margin); 960 / 670 ≈ 1.433. */
export const VIEWBOX = { x: -460, y: -246, w: 960, h: 670 } as const;
