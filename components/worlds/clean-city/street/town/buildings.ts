/**
 * Mediterranean townhouses. A house is a limestone body with a plinth, string course and cornice,
 * one of four roofs, upper floors of shuttered windows or French windows on iron balconies, and a
 * ground floor that is a doorway, a shopfront with a striped awning, or an arcade. Openings read as
 * recessed: glass sits behind protruding sills, lintels, jambs and shutters, over a dark reveal.
 */
import { C } from "./palette";
import { mix, pick, rng, type Frame, type P2, type Shape } from "./kit";

export const GF = .86;
export const ST = .66;
const DARK = "#2e2920";

export type Roof = "eaves" | "gable" | "hip" | "terrace";
export type Ground = "door" | "cafe" | "bakery" | "bar" | "shop" | "arcade" | "windows" | "blank";
export type Deck = "pergola" | "garden" | "laundry" | "tank";
export type House = {
  w: number; d: number; floors: number; wall: string; roof: Roof; seed: number;
  gf?: number; storey?: number; bays?: number; sideBays?: number;
  ground?: Ground; sideGround?: Ground; awning?: readonly [string, string]; sign?: string;
  shutter?: string; door?: string; tiles?: string;
  balcony?: "none" | "first" | "all" | "centre" | "top";
  side?: boolean; chimney?: boolean; vines?: boolean; lanterns?: boolean; deck?: Deck;
};

/** Builds the house centred on the frame origin, front at local z = d / 2. Returns the roof top. */
export function house(f: Frame, h: House): number {
  const gf = h.gf ?? GF, st = h.storey ?? ST, H = gf + h.floors * st, r = rng(h.seed);
  f.box(0, 0, 0, h.w, H, h.d, h.wall);
  f.box(0, 0, 0, h.w + .024, .12, h.d + .024, mix(h.wall, C.stoneDeep, .6));
  if (h.floors > 0) f.box(0, gf - .016, 0, h.w + .03, .036, h.d + .03, C.trim);
  // Pale quoins on the street corners give the walls thickness.
  if (h.w > .8) for (const s of [-1, 1]) f.box(s * (h.w / 2 - .022), .12, h.d / 2 - .02, .06, H - .16, .05, mix(h.wall, C.trim, .45));
  const top = roof(f, h, H, r);
  facade(f.at(0, h.d / 2), h.w, h, true, r);
  if (h.side) facade(f.at(h.w / 2, 0, Math.PI / 2), h.d, h, false, r);
  f.halo(0, 0, h.w + .55, h.d + .55);
  return top;
}

function balconyAt(kind: House["balcony"], k: number, i: number, bays: number, floors: number) {
  switch (kind) {
    case "first": return k === 0;
    case "all": return true;
    case "centre": return Math.abs(i - (bays - 1) / 2) < .6;
    case "top": return k === floors - 1;
    default: return false;
  }
}

function facade(g: Frame, W: number, h: House, front: boolean, r: () => number) {
  const gf = h.gf ?? GF, st = h.storey ?? ST, shutter = h.shutter ?? pick(C.shutter, h.seed);
  const bays = front ? h.bays ?? Math.max(1, Math.round(W / .44)) : h.sideBays ?? Math.max(1, Math.round(W / .56));
  const pitch = W / bays, ww = Math.min(.24, pitch * .5), wh = st * .56;
  for (let k = 0; k < h.floors; k++) {
    const y0 = gf + k * st;
    for (let i = 0; i < bays; i++) {
      const u = -W / 2 + pitch * (i + .5);
      if (front && balconyAt(h.balcony, k, i, bays, h.floors)) {
        windowAt(g, u, y0 + .045, ww, st * .66, shutter, r());
        balcony(g, u, y0 + .045, Math.min(pitch - .05, ww + .3), r);
      } else {
        windowAt(g, u, y0 + st * .22, ww, wh, shutter, r());
        if (r() < .2) flowerBox(g, u, y0 + st * .22, ww, r);
      }
    }
  }
  groundFloor(g, W, gf, front ? h.ground ?? "door" : h.sideGround ?? "windows", h, r);
}

/** A shuttered window: glass behind a mullion, lintel and sill; leaves open, closed or one of each. */
export function windowAt(g: Frame, u: number, y: number, ww: number, wh: number, shutter: string, style: number) {
  g.box(u, y, .004, ww, wh, .014, C.glass);
  g.box(u, y, .012, .012, wh, .004, C.trim);
  g.box(u, y + wh * .55, .012, ww, .012, .004, C.trim);
  g.box(u, y + wh, .016, ww + .07, .044, .04, C.trim);
  g.box(u, y - .03, .022, ww + .08, .03, .052, C.trim);
  const slat = mix(shutter, DARK, .2);
  const leaf = (x: number, z: number, w: number, depth: number) => {
    g.box(x, y, z, w, wh, depth, shutter);
    for (const k of [.32, .64]) g.box(x, y + wh * k, z + depth / 2 + .002, w - .02, .012, .004, slat);
  };
  if (style < .6) for (const s of [-1, 1]) leaf(u + s * (ww * .75 + .008), .017, ww / 2, .02);
  else if (style < .85) {
    leaf(u, .016, ww, .024);
    g.box(u, y, .029, .008, wh, .004, slat);
  } else {
    leaf(u - ww / 4, .016, ww / 2, .024);
    leaf(u + ww * .75 + .008, .017, ww / 2, .02);
  }
}

function flowerBox(g: Frame, u: number, y: number, ww: number, r: () => number) {
  g.box(u, y - .03, .075, ww + .02, .055, .07, C.terracotta);
  for (let i = 0; i < 4; i++) {
    const c = r() < .35 ? pick(C.leaf, r() * 5) : pick(C.flower, r() * 6);
    g.p("ball", u - ww / 2 + (i + .5) * ww / 4, y + .01, .075 + (r() - .5) * .03, .07, .06, .07, c);
  }
}

function balcony(g: Frame, u: number, y: number, w: number, r: () => number) {
  const d = .27;
  g.box(u, y - .05, d / 2, w, .05, d, C.trim);
  g.box(u, y - .085, d / 2 - .02, w - .06, .035, d - .06, C.stoneDeep);
  g.box(u, y + .25, d - .012, w, .022, .022, C.iron);
  for (const s of [-1, 1]) g.box(u + s * (w / 2 - .011), y + .25, d / 2, .022, .022, d, C.iron);
  const n = Math.max(3, Math.round(w / .06));
  for (let i = 0; i <= n; i++) g.box(u - w / 2 + .011 + i * (w - .022) / n, y, d - .012, .011, .25, .011, C.iron);
  if (r() < .75) {
    const px = u + (r() < .5 ? -1 : 1) * (w / 2 - .09);
    g.p("pot", px, y, d * .52, .11, .1, .11, C.terracotta);
    g.p("leaf", px, y + .08, d * .52, .16, .14, .16, pick(C.leaf, r() * 5));
    for (let j = 0; j < 4; j++) {
      g.p("ball", px + (r() - .5) * .12, y + .14 + r() * .06, d * .52 + (r() - .5) * .1, .045, .045, .045, pick(C.flower, r() * 6));
    }
  }
}

function grille(g: Frame, u: number, y: number, ww: number, wh: number) {
  g.box(u, y, .004, ww, wh, .014, C.glass);
  g.box(u, y + wh, .016, ww + .07, .044, .04, C.trim);
  g.box(u, y - .03, .022, ww + .08, .03, .052, C.trim);
  for (let i = 0; i < 4; i++) g.box(u - ww / 2 + ww * (i + .5) / 4, y, .028, .011, wh, .011, C.iron);
  g.box(u, y + wh * .5, .028, ww, .011, .011, C.iron);
}

function groundFloor(g: Frame, W: number, gf: number, kind: Ground, h: House, r: () => number) {
  if (kind === "blank") return;
  if (kind === "windows") {
    const n = Math.max(1, Math.round(W / .62));
    for (let i = 0; i < n; i++) grille(g, -W / 2 + W / n * (i + .5), gf * .34, .2, gf * .36);
    return;
  }
  if (kind === "door") {
    const off = W > .95 ? (h.seed % 2 ? -1 : 1) * W * .22 : 0;
    doorway(g, off, .3, gf * .74, h.door ?? pick(C.door, h.seed), h.seed % 3 !== 0);
    if (W > .95) grille(g, -off, gf * .36, .22, gf * .34);
    if (h.vines) bougainvillea(g, off, gf, r);
    if (h.lanterns) wallLantern(g, off + .27, gf * .84);
    return;
  }
  if (kind === "arcade") { arcade(g, W, gf); return; }
  shopfront(g, W, gf, kind, h, r);
  if (h.vines) bougainvillea(g, W / 2 - .34, gf, r);
  if (h.lanterns) for (const s of [-1, 1]) wallLantern(g, s * (W / 2 - .06), gf * .86);
}

/** A recessed doorway: dark reveal, panelled leaf, stone jambs, head or keystone, and a step. */
export function doorway(g: Frame, u: number, w: number, hgt: number, color: string, arched: boolean) {
  const shape: Shape = arched ? "arch" : "box";
  g.p(shape, u, 0, .003, w + .07, hgt + .04, .008, C.reveal);
  g.p(shape, u, 0, .007, w, hgt, .012, color);
  for (const s of [-1, 1]) g.box(u + s * w * .25, hgt * .12, .0135, .01, hgt * (arched ? .48 : .7), .003, mix(color, DARK, .25));
  g.box(u + w * .36, hgt * .46, .015, .02, .02, .01, C.bronze);
  const jamb = arched ? hgt * .62 + .02 : hgt + .03;
  for (const s of [-1, 1]) g.box(u + s * (w / 2 + .055), 0, .02, .05, jamb, .042, C.trim);
  if (arched) g.box(u, hgt - .02, .022, .075, .09, .046, C.trim);
  else g.box(u, hgt + .03, .022, w + .17, .07, .046, C.trim);
  g.box(u, 0, .075, w + .16, .035, .15, C.stone);
}

/** Painted shop lettering: a row of short dashes that reads as a word at street scale. */
export function letters(g: Frame, x: number, y: number, z: number, width: number, color: string, seed: number, h = .03) {
  const r = rng(seed + 7);
  let u = -width / 2;
  while (u < width / 2 - .02) {
    const w = .016 + r() * .02;
    g.box(x + u + w / 2, y, z, w, h, .004, color);
    u += w + (r() < .2 ? .035 : .011);
  }
}

/** Striped canvas sloping out from the wall, with a valance and iron arms. */
export function awning(g: Frame, u: number, w: number, top: number, depth: number, drop: number, colors: readonly [string, string]) {
  const n = Math.max(3, Math.round(w / .1)), sw = w / n, a = Math.atan2(drop, depth), L = Math.hypot(depth, drop);
  for (let i = 0; i < n; i++) {
    const x = u - w / 2 + sw * (i + .5), c = colors[i % 2];
    g.box(x, top - drop / 2, depth / 2, sw + .002, .016, L, c, a);
    g.box(x, top - drop - .08, depth - .006, sw + .002, .08, .012, c);
  }
  for (const s of [-1, 1]) g.box(u + s * (w / 2 - .02), top - drop / 2 - .025, depth / 2, .012, .012, L * .96, C.iron, a);
  g.box(u, top - .02, .025, w + .03, .045, .05, mix(colors[0], DARK, .3));
}

function shopfront(g: Frame, W: number, gf: number, kind: Ground, h: House, r: () => number) {
  const frame = kind === "bakery" ? C.woodDark : kind === "bar" ? "#5f6a5a" : kind === "cafe" ? pick(C.door, h.seed + 1) : "#6d6a5c";
  const sw = W - .14, top = gf * .72;
  g.box(0, 0, .003, sw + .05, top + .035, .008, C.reveal);
  g.box(0, 0, .009, sw, .16, .016, frame);
  g.box(0, .16, .004, sw, top - .16, .01, C.glass);
  const n = Math.max(2, Math.round(sw / .3)), bay = sw / n, doorBay = Math.floor(n / 2);
  for (let i = 0; i <= n; i++) g.box(-sw / 2 + i * bay, .16, .012, .022, top - .16, .014, frame);
  g.box(0, top - .03, .013, sw + .02, .034, .02, frame);
  const du = -sw / 2 + bay * (doorBay + .5);
  g.box(du, 0, .013, bay - .03, top - .04, .012, frame);
  g.box(du, top * .3, .0195, bay - .1, top * .5, .003, C.glassLit);
  // A glimpse of stock on the sill of each window bay.
  for (let i = 0; i < n; i++) {
    if (i === doorBay) continue;
    const u = -sw / 2 + bay * (i + .5);
    g.box(u, .16, .016, bay - .06, .012, .03, frame);
    for (let j = 0; j < 3; j++) {
      const c = kind === "bakery" ? pick([C.ochre, "#e9c58b", "#c99257"], j + i) : kind === "shop" ? pick(C.fruit, i * 3 + j + h.seed) : pick([C.canvas, C.terracotta, C.sage, C.ochre], i + j);
      g.p(kind === "bakery" || kind === "shop" ? "ball" : "box", u + (j - 1) * (bay - .1) / 3, .172, .016, .06, kind === "bakery" ? .04 : .07, .03, c);
    }
  }
  const accent = h.awning?.[0] ?? C.sage;
  g.box(0, top + .1, .02, Math.min(sw * .9, 1.1), .12, .022, h.sign ?? mix(accent, DARK, .3));
  letters(g, 0, top + .145, .032, Math.min(sw * .62, .8), C.canvas, h.seed);
  if (h.awning) awning(g, 0, W - .03, top + .06, .5, .17, h.awning);
  if (kind === "cafe" || kind === "bar" || kind === "bakery") {
    // a hanging blade sign on an iron bracket at the shop's left edge
    const bu = -W / 2 + .07, by = gf * .97;
    g.box(bu, by, .1, .014, .014, .2, C.iron);
    g.box(bu, by - .17, .165, .014, .16, .13, mix(accent, DARK, .3));
    g.box(bu + .009, by - .135, .165, .004, .07, .07, C.canvas);
  }
  if (kind === "shop") {
    g.box(-sw / 4, 0, .16, sw * .42, .2, .18, C.woodDark);
    for (const s of [-1, 1]) {
      g.box(-sw / 4 + s * sw * .1, .2, .16, sw * .18, .07, .16, C.crate);
      for (let j = 0; j < 3; j++) g.p("ball", -sw / 4 + s * sw * .1 + (j - 1) * sw * .05, .25, .16 + (r() - .5) * .06, .07, .065, .07, pick(C.fruit, h.seed + j + s));
    }
  }
}

/** A loggia of round arches between pale piers. */
export function arcade(g: Frame, W: number, gf: number, n = Math.max(2, Math.round(W / .5))) {
  const p = W / n, aw = p * .64, ah = gf * .8;
  for (let i = 0; i < n; i++) {
    const u = -W / 2 + p * (i + .5);
    g.p("arch", u, 0, .003, aw + .05, ah + .03, .008, C.reveal);
    g.p("arch", u, 0, .006, aw, ah, .01, C.shade);
    g.box(u, ah - .005, .02, .065, .075, .044, C.trim);
    g.box(u, 0, .02, aw - .02, .02, .03, C.stone);
  }
  for (let i = 0; i <= n; i++) {
    const u = -W / 2 + p * i;
    g.box(u, 0, .022, .085, ah * .64, .044, C.trim);
    g.box(u, ah * .64, .026, .11, .045, .052, C.trim);
  }
}

/** Bougainvillea trained up one jamb and over a door head. */
export function bougainvillea(g: Frame, u: number, gf: number, r: () => number) {
  const path: P2[] = [[-.3, .08], [-.32, .34], [-.3, .58], [-.22, gf * .86], [0, gf * .97], [.22, gf * .9], [.3, gf * .7]];
  g.box(u - .3, 0, .02, .02, gf * .8, .015, C.trunkDark);
  for (const [x, y] of path) for (let j = 0; j < 3; j++) {
    const s = .07 + r() * .05;
    const c = r() < .62 ? (r() < .7 ? C.flower[5] : C.flower[1]) : pick(C.leaf, r() * 5);
    g.p("ball", u + x + (r() - .5) * .1, y + (r() - .5) * .08, .03 + r() * .04, s, s * .9, s, c);
  }
}

export function wallLantern(g: Frame, u: number, y: number) {
  g.box(u, y, .06, .016, .016, .12, C.iron);
  g.box(u, y - .13, .12, .065, .1, .065, C.lantern);
  g.p("spire", u, y - .03, .12, .09, .05, .09, C.iron);
  g.box(u, y - .14, .12, .075, .015, .075, C.iron);
}

function chimney(f: Frame, x: number, y: number, z: number, rh: number, wall: string) {
  f.box(x, y, z, .13, rh + .3, .13, wall);
  f.box(x, y + rh + .3, z, .18, .035, .18, C.trim);
  f.p("spire", x, y + rh + .335, z, .14, .07, .14, pick(C.roof, 2));
}

function roof(f: Frame, h: House, H: number, r: () => number): number {
  const o = .085, W = h.w + 2 * o, D = h.d + 2 * o, tile = h.tiles ?? pick(C.roof, h.seed), rib = mix(tile, DARK, .13);
  if (h.roof === "terrace") return terrace(f, h, H, r);
  f.box(0, H - .035, 0, h.w + .06, .05, h.d + .06, C.trim);
  if (h.roof === "eaves") {
    // Ridge parallel to the street: a sloping field of tile courses faces the camera.
    const rh = Math.min(.5, D * .26), a = Math.atan2(rh, D / 2), L = Math.hypot(rh, D / 2);
    f.p("gable", 0, H, 0, D, rh, W, tile, Math.PI / 2);
    const n = Math.max(4, Math.round(W / .075));
    for (let i = 0; i < n; i++) f.box(-W / 2 + (i + .5) * W / n, H + rh / 2 - .006, D / 4, .028, .022, L * .97, rib, a);
    f.box(0, H + rh - .035, 0, W + .02, .06, .09, C.ridge);
    f.box(0, H - .028, D / 2 - .025, W, .04, .05, C.eave);
    if (h.chimney) chimney(f, W * .28, H, -h.d * .22, rh, h.wall);
    return H + rh;
  }
  if (h.roof === "gable") {
    // Gable to the street: a rendered pediment with a raking cornice, an oculus and tiled verges.
    const rh = Math.min(.56, W * .32), a = Math.atan2(rh, W / 2), L = Math.hypot(rh, W / 2);
    const front = h.d / 2 + .004, back = D / 2, pw = h.w, ph = rh * pw / W;
    f.p("gable", 0, H, (front - back) / 2, W, rh, front + back, tile);
    f.p("gable", 0, H, front + .005, pw, ph, .01, h.wall);
    for (const s of [-1, 1]) {
      f.box(s * W / 4, H + rh / 2 - .028, front + o / 2, L, .042, o + .01, tile, 0, -s * a);
      f.box(s * pw / 4, H + ph / 2 - .018, front + .013, Math.hypot(ph, pw / 2), .03, .018, C.trim, 0, -s * Math.atan2(ph, pw / 2));
    }
    f.p("round", 0, H + ph * .34, front + .008, .17, .014, .17, C.trim, 0, Math.PI / 2);
    f.p("round", 0, H + ph * .34, front + .013, .11, .014, .11, C.glass, 0, Math.PI / 2);
    const n = Math.max(4, Math.round((front + back) / .075));
    for (let i = 0; i < n; i++) f.p("box", W / 4, H + rh / 2 - .006, -back + (i + .5) * (front + back) / n, .028, .022, L * .97, rib, Math.PI / 2, a);
    f.box(0, H + rh - .035, (front - back) / 2, .09, .06, front + back + .02, C.ridge);
    if (h.chimney) chimney(f, -h.w * .2, H, -h.d * .25, rh, h.wall);
    return H + rh;
  }
  const rh = Math.min(.48, Math.min(W, D) * .34);
  if (W >= D) {
    f.p("hip", 0, H, 0, D, rh, W, tile, Math.PI / 2);
    f.box(0, H + rh - .03, 0, W * .56 + .04, .05, .07, C.ridge);
  } else {
    f.p("hip", 0, H, 0, W, rh, D, tile);
    f.box(0, H + rh - .03, 0, .07, .05, D * .56 + .04, C.ridge);
  }
  f.box(0, H - .028, D / 2 - .025, W, .04, .05, C.eave);
  if (h.chimney) chimney(f, W * .22, H, -h.d * .18, rh, h.wall);
  return H + rh;
}

/** A flat roof terrace: parapet, tiled deck, stair hut and one lived-in feature. */
function terrace(f: Frame, h: House, H: number, r: () => number): number {
  const { w, d } = h, ph = .17;
  f.box(0, H, d / 2 - .03, w, ph, .06, h.wall);
  f.box(0, H, -d / 2 + .03, w, ph, .06, h.wall);
  for (const s of [-1, 1]) f.box(s * (w / 2 - .03), H, 0, .06, ph, d - .12, h.wall);
  f.box(0, H + ph, d / 2 - .03, w + .03, .028, .09, C.trim);
  f.box(0, H + ph, -d / 2 + .03, w + .03, .028, .09, C.trim);
  for (const s of [-1, 1]) f.box(s * (w / 2 - .03), H + ph, 0, .09, .028, d - .12, C.trim);
  f.box(0, H, 0, w - .1, .02, d - .1, "#d8c8ab");
  // stair hut at the back corner
  const hx = -w / 2 + .26, hz = -d / 2 + .24;
  f.box(hx, H, hz, .34, .44, .3, h.wall);
  f.box(hx, H + .44, hz, .4, .03, .36, C.trim);
  f.box(hx, H + .02, hz + .151, .14, .3, .006, C.reveal);
  const deck = h.deck ?? "garden", y = H + .02;
  if (deck === "pergola") {
    const x0 = -w / 2 + .62, x1 = w / 2 - .14, z0 = -d / 2 + .16, z1 = Math.min(d / 2 - .16, z0 + 1.0);
    if (x1 - x0 > .2) {
      for (const x of [x0, x1]) for (const z of [z0, z1]) f.box(x, y, z, .03, .5, .03, C.woodDark);
      for (const z of [z0, z1]) f.box((x0 + x1) / 2, y + .5, z, x1 - x0 + .08, .03, .03, C.woodDark);
      for (let x = x0; x <= x1 + 1e-6; x += .1) f.box(x, y + .53, (z0 + z1) / 2, .018, .018, z1 - z0 + .1, C.wood);
      for (let i = 0; i < 5; i++) {
        f.p("leaf", x0 + (x1 - x0) * r(), y + .5, z0 + (z1 - z0) * r(), .3, .1, .26, pick(C.leaf, r() * 5), r() * 6);
      }
      f.p("disc", (x0 + x1) / 2, y, (z0 + z1) / 2, .2, .2, .2, C.trim);
    }
  } else if (deck === "laundry") {
    const x0 = -w / 2 + .5, x1 = w / 2 - .12;
    if (x1 - x0 > .25) {
      for (const x of [x0, x1]) f.box(x, y, .05, .025, .46, .025, C.iron);
      f.box((x0 + x1) / 2, y + .44, .05, x1 - x0, .008, .008, C.iron);
      const n = Math.max(2, Math.floor((x1 - x0) / .14));
      for (let i = 0; i < n; i++) {
        f.box(x0 + (i + .5) * (x1 - x0) / n, y + .25 + r() * .05, .05, .1, .19 - r() * .05, .008,
          pick([C.canvas, C.coral, C.sage, C.flower[1], C.trim, C.ochre], i + h.seed));
      }
    }
  } else if (deck === "tank") {
    const x = w / 2 - .3, z = -d / 2 + .3;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) f.box(x + sx * .1, y, z + sz * .1, .03, .18, .03, C.iron);
    f.p("round", x, y + .18, z, .32, .3, .32, C.zinc);
    f.p("round", x, y + .48, z, .34, .03, .34, mix(C.zinc, DARK, .1));
  }
  // pots along the front parapet
  const pots = Math.max(1, Math.round(w / .5));
  for (let i = 0; i < pots; i++) {
    const x = -w / 2 + (i + .5) * w / pots, z = d / 2 - .16;
    f.p("pot", x, y, z, .14, .12, .14, C.terracotta);
    f.p("leaf", x, y + .1, z, .2, .2, .2, pick(C.leaf, i + h.seed), r() * 6);
    if (deck === "garden" || r() < .4) f.p("ball", x, y + .26, z, .07, .06, .07, pick(C.flower, i + h.seed));
  }
  return H + .64;
}
