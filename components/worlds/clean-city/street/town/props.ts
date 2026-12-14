/** Street furniture, planting and market goods. Every helper draws in the given frame's local axes. */
import { C } from "./palette";
import { mix, pick, rng, type Frame } from "./kit";

const DARK = "#2e2920";

/** A round street tree: trunk and three overlapping crowns. Top ≈ 0.94 h. */
export function tree(f: Frame, x: number, z: number, h = 1.55, r = .55, seed = 1) {
  const n = rng(seed), tone = pick(C.leaf, n() * 5);
  f.p("round", x, 0, z, .085, h * .45, .085, C.trunk);
  f.p("leaf", x, h * .34, z, r * 2, h * .6, r * 2, tone, n() * 6);
  f.p("leaf", x + r * .42, h * .3, z + r * .22, r * 1.15, h * .38, r * 1.15, mix(tone, "#ffffff", .1), n() * 6);
  f.p("leaf", x - r * .36, h * .46, z - r * .28, r * 1.05, h * .36, r * 1.05, mix(tone, DARK, .07), n() * 6);
  f.halo(x, z, r * 2.5, r * 2.5, true);
}

/** A tapered Italian cypress: a faceted flame with a lighter inner lobe. */
export function cypress(f: Frame, x: number, z: number, h = 2.05, r = .23, seed = 1) {
  const n = rng(seed), tone = pick(C.cypress, n() * 3);
  f.p("round", x, 0, z, .07, .14, .07, C.trunk);
  f.p("cypress", x, .09, z, r * 2, h - .09, r * 2, tone, n() * 6);
  f.p("cypress", x + r * .2, .32, z + r * .18, r * 1.5, h * .6, r * 1.5, mix(tone, "#ffffff", .07), n() * 6);
  f.halo(x, z, r * 3.4, r * 3.4, true);
}

/** A gnarled olive: a leaning trunk and a broad, silvery crown. Top ≈ 0.9 s. */
export function olive(f: Frame, x: number, z: number, s = 1, seed = 1) {
  const n = rng(seed);
  f.box(x - .02 * s, 0, z, .1 * s, .42 * s, .1 * s, C.trunkDark, .12, .1);
  f.box(x + .05 * s, .26 * s, z, .06 * s, .26 * s, .06 * s, C.trunkDark, 0, -.6);
  f.box(x - .07 * s, .28 * s, z + .02 * s, .055 * s, .22 * s, .055 * s, C.trunk, -.3, .5);
  for (let i = 0; i < 5; i++) {
    const a = i * 1.26 + n(), d = i ? .26 * s : 0;
    f.p("leaf", x + Math.cos(a) * d, (.42 + n() * .08) * s, z + Math.sin(a) * d, .58 * s, .36 * s, .52 * s, i % 2 ? C.olive : C.oliveDark, n() * 6);
  }
  f.halo(x, z, 1.35 * s, 1.25 * s, true);
}

/** A small orange tree, in the ground or in a terracotta pot. */
export function citrus(f: Frame, x: number, z: number, s = 1, seed = 1, potted = false) {
  const n = rng(seed);
  let y = 0;
  if (potted) {
    f.p("pot", x, 0, z, .34 * s, .3 * s, .34 * s, C.terracotta);
    f.p("disc", x, .28 * s, z, .28 * s, .02, .28 * s, C.soil);
    y = .29 * s;
  }
  f.p("round", x, y, z, .05 * s, .34 * s, .05 * s, C.trunk);
  f.p("leaf", x, y + .24 * s, z, .62 * s, .56 * s, .62 * s, pick(C.leaf, 3), n() * 6);
  for (let i = 0; i < 7; i++) {
    const a = i * .9 + n() * .4, h = .3 + n() * .25;
    f.p("ball", x + Math.cos(a) * .27 * s, y + (.24 + h) * s, z + Math.sin(a) * .27 * s, .07 * s, .07 * s, .07 * s, C.fruit[0]);
  }
  f.halo(x, z, .8 * s, .8 * s, true);
}

/** A terracotta pot with a clipped shrub, flowers or a little cypress. */
export function potPlant(f: Frame, x: number, z: number, s = 1, seed = 1, kind: "shrub" | "flowers" | "cypress" = "shrub") {
  const n = rng(seed);
  f.p("pot", x, 0, z, .3 * s, .26 * s, .3 * s, C.terracotta);
  f.p("round", x, .25 * s, z, .31 * s, .03 * s, .31 * s, mix(C.terracotta, "#ffffff", .12));
  if (kind === "cypress") f.p("cypress", x, .24 * s, z, .3 * s, .8 * s, .3 * s, pick(C.cypress, seed), n() * 6);
  else f.p("leaf", x, .22 * s, z, .34 * s, .3 * s, .34 * s, pick(C.leaf, seed), n() * 6);
  if (kind === "flowers") for (let i = 0; i < 6; i++) {
    const a = i * 1.05 + n();
    f.p("ball", x + Math.cos(a) * .1 * s, (.36 + n() * .1) * s, z + Math.sin(a) * .1 * s, .07 * s, .06 * s, .07 * s, pick(C.flower, seed + (i % 2) * 5));
  }
  f.halo(x, z, .45 * s, .45 * s, true);
}

/** Slatted park bench; the seat faces local +z. Top ≈ 0.4. */
export function bench(f: Frame, x: number, z: number, turn = 0, wood: string = C.wood) {
  const g = f.at(x, z, turn);
  for (const s of [-1, 1]) {
    g.box(s * .28, 0, 0, .035, .17, .22, C.iron);
    g.box(s * .28, .15, -.09, .035, .22, .03, C.iron, -.16);
  }
  for (let i = 0; i < 3; i++) g.box(0, .17, -.055 + i * .055, .62, .022, .048, wood);
  for (let i = 0; i < 2; i++) g.box(0, .24 + i * .08, -.1 - i * .013, .62, .052, .02, wood, -.16);
  g.halo(0, 0, .82, .42);
}

/** A cast-iron street lamp with a cream lantern. */
export function lamp(f: Frame, x: number, z: number, h = 1.32) {
  f.p("round", x, 0, z, .11, .1, .11, C.iron);
  f.p("round", x, .1, z, .045, h - .34, .045, C.iron);
  f.p("round", x, h - .27, z, .075, .04, .075, C.iron);
  f.p("pot", x, h - .23, z, .13, .17, .13, C.lantern);
  f.p("spire", x, h - .06, z, .18, .1, .18, C.iron);
  f.p("ball", x, h + .035, z, .035, .035, .035, C.iron);
  f.halo(x, z, .3, .3, true);
}

export function bollard(f: Frame, x: number, z: number, color: string = C.stoneDeep) {
  f.p("round", x, 0, z, .09, .2, .09, color);
  f.p("ball", x, .18, z, .1, .07, .1, mix(color, "#ffffff", .15));
}

/** A timber planter box with a clipped hedge and flowers, e.g. bounding a café deck. */
export function planterBox(f: Frame, x: number, z: number, w: number, d: number, seed: number, turn = 0) {
  const g = f.at(x, z, turn), n = rng(seed);
  g.box(0, 0, 0, w, .18, d, C.wood);
  g.box(0, .18, 0, w + .02, .02, d + .02, C.woodDark);
  const m = Math.max(1, Math.round(w / .16));
  for (let i = 0; i < m; i++) {
    const u = -w / 2 + (i + .5) * w / m;
    g.p("leaf", u, .15, 0, w / m + .03, .16, d * .95, pick(C.leaf, i + seed), n() * 6);
    if (n() < .6) g.p("ball", u + (n() - .5) * .05, .25, (n() - .5) * d * .4, .06, .055, .06, pick(C.flower, seed + i));
  }
  g.halo(0, 0, w + .2, d + .2);
}

/** A bistro chair facing local +z after the turn. */
export function chair(f: Frame, x: number, z: number, face: number, color: string) {
  const g = f.at(x, z, face);
  g.box(0, .15, 0, .12, .022, .12, color);
  g.box(0, .15, -.055, .12, .17, .016, color);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.box(sx * .048, 0, sz * .048, .013, .15, .013, C.iron);
}

function table(f: Frame, x: number, z: number) {
  f.p("disc", x, 0, z, .16, .015, .16, C.iron);
  f.p("round", x, 0, z, .028, .27, .028, C.iron);
  f.p("disc", x, .27, z, .32, .018, .32, C.trim);
}

function chairsAround(f: Frame, x: number, z: number, n: number, a0: number, color: string, radius = .24) {
  for (let i = 0; i < n; i++) {
    const a = a0 + i * Math.PI * 2 / n;
    chair(f, x + Math.sin(a) * radius, z + Math.cos(a) * radius, a + Math.PI, color);
  }
}

/** Café table under an eight-panel parasol. Top ≈ 1.0. */
export function parasolTable(f: Frame, x: number, z: number, canopy: string, seed: number, chairs = 3) {
  const n = rng(seed);
  table(f, x, z);
  f.p("round", x, .02, z, .022, .93, .022, C.woodDark);
  f.p("round", x, .7, z, .78, .05, .78, mix(canopy, DARK, .12));
  f.p("tent", x, .75, z, .84, .2, .84, canopy, n() * .4);
  f.p("ball", x, .94, z, .045, .05, .045, C.trim);
  chairsAround(f, x, z, chairs, n() * Math.PI, pick([C.wood, C.sageDeep, C.woodDark], seed));
  f.halo(x, z, .95, .95, true);
}

/** A small round table with chairs and no parasol. */
export function bistro(f: Frame, x: number, z: number, seed: number, chairs = 2) {
  const n = rng(seed);
  table(f, x, z);
  chairsAround(f, x, z, chairs, n() * Math.PI, pick([C.sageDeep, C.iron, C.wood], seed));
  f.halo(x, z, .62, .62, true);
}

/** A slatted crate, optionally heaped with fruit. */
export function crate(g: Frame, x: number, y: number, z: number, fruit: string | null, n: () => number, w = .28, d = .2) {
  g.box(x, y, z, w, .09, d, C.crate);
  g.box(x, y + .03, z + d / 2 + .002, w + .004, .022, .004, C.crateDark);
  if (!fruit) return;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
    const s = .075 + n() * .02;
    g.p("ball", x + (i - 1) * w * .3 + (n() - .5) * .02, y + .055 + n() * .02, z + (j - .5) * d * .45, s, s * .92, s, mix(fruit, "#ffffff", n() * .12));
  }
}

/** A generous market stall: trestle counter, two tiers of fruit, striped ridge canopy, stock beside. */
export function stall(f: Frame, x: number, z: number, stripes: readonly [string, string], seed: number, w = 1.1, d = .8,
  stock: { crates?: boolean; basket?: boolean } = {}) {
  const g = f.at(x, z), n = rng(seed);
  g.box(0, 0, .04, w - .1, .46, d * .5, C.crate);
  for (let i = 0; i < 3; i++) g.box(0, .08 + i * .13, .04 + d * .25 + .003, w - .12, .018, .006, C.crateDark);
  g.box(0, .46, .04, w - .04, .03, d * .58, C.wood);
  const cols = Math.max(2, Math.round((w - .1) / .32));
  for (let i = 0; i < cols; i++) {
    const cx = -(w - .1) / 2 + (w - .1) * (i + .5) / cols;
    crate(g, cx, .49, .04 + d * .14, pick(C.fruit, seed * 3 + i), n, .28, .2);
    crate(g, cx, .58, .04 - d * .1, pick(C.fruit, seed * 5 + i + 2), n, .28, .2);
  }
  // a price board and a brass scale
  g.box(w / 2 - .16, .49, .04 + d * .29, .14, .1, .012, C.ink);
  g.p("disc", -w / 2 + .14, .49, .04 + d * .27, .1, .02, .1, C.bronze);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.box(sx * (w / 2 - .03), 0, sz * (d / 2 - .03), .035, 1.0, .035, C.woodDark);
  const m = Math.max(6, Math.round((w + .1) / .11)), cw = (w + .1) / m;
  for (let i = 0; i < m; i++) {
    const cx = -(w + .1) / 2 + cw * (i + .5);
    g.p("gable", cx, 1.0, 0, d + .16, .27, cw + .002, stripes[i % 2], Math.PI / 2);
    g.box(cx, .93, (d + .16) / 2 - .006, cw + .002, .07, .012, stripes[i % 2]);
  }
  if (stock.crates) {
    crate(g, -w / 2 - .17, 0, .12, pick(C.fruit, seed + 4), n, .26, .2);
    crate(g, -w / 2 - .17, .09, .12, null, n, .26, .2);
    crate(g, -w / 2 - .17, .18, .12, pick(C.fruit, seed + 6), n, .26, .2);
  }
  if (stock.basket) {
    g.p("pot", w / 2 + .14, 0, .16, .2, .14, .2, C.crate);
    for (let i = 0; i < 4; i++) g.p("ball", w / 2 + .14 + (n() - .5) * .08, .11, .16 + (n() - .5) * .08, .08, .07, .08, pick(C.fruit, seed + 1));
  }
  g.halo(0, 0, w + .6, d + .5);
}

/** A raised bed of flowers in coloured rows. */
export function flowerBed(f: Frame, x: number, z: number, w: number, d: number, seed: number, colors: readonly string[] = [C.flower[0], C.flower[4], C.flower[2]]) {
  const n = rng(seed);
  f.box(x, 0, z, w + .06, .03, d + .06, C.stone);
  f.box(x, 0, z, w, .045, d, C.soil);
  const nx = Math.max(1, Math.round(w / .12)), nz = Math.max(1, Math.round(d / .12));
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const s = .1 + n() * .04, c = n() < .22 ? pick(C.leaf, n() * 5) : colors[j % colors.length];
    f.p("ball", x - w / 2 + (i + .5) * w / nx + (n() - .5) * .03, .03, z - d / 2 + (j + .5) * d / nz + (n() - .5) * .03, s, s * .8, s, c);
  }
}

export function hedge(f: Frame, x: number, z: number, w: number, d: number, h = .16) {
  f.box(x, 0, z, w, h, d, C.hedge);
  f.box(x, 0, z, w + .02, .03, d + .02, C.hedgeDark);
}

/** An axis-aligned run of galvanised fence: posts, rails and pickets. */
export function fence(f: Frame, x0: number, z0: number, x1: number, z1: number, h = .52, color: string = C.zinc) {
  const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0), L = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
  const g = f.at((x0 + x1) / 2, (z0 + z1) / 2, alongX ? 0 : Math.PI / 2);
  const posts = Math.max(1, Math.round(L / .5));
  for (let i = 0; i <= posts; i++) g.box(-L / 2 + i * L / posts, 0, 0, .035, h, .035, mix(color, DARK, .15));
  for (const y of [.07, h - .05]) g.box(0, y, 0, L, .025, .02, color);
  const pickets = Math.max(1, Math.round(L / .075));
  for (let i = 0; i < pickets; i++) g.box(-L / 2 + (i + .5) * L / pickets, .05, 0, .01, h - .08, .01, color);
}

/** A low rendered garden wall with coping and piers. */
export function gardenWall(f: Frame, x0: number, z0: number, x1: number, z1: number, h = .3, color: string = C.wall.cream) {
  const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0), L = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
  const g = f.at((x0 + x1) / 2, (z0 + z1) / 2, alongX ? 0 : Math.PI / 2);
  g.box(0, 0, 0, L, h, .1, color);
  g.box(0, h, 0, L + .02, .03, .14, C.trim);
  const piers = Math.max(1, Math.round(L / 1.2));
  for (let i = 0; i <= piers; i++) {
    const u = -L / 2 + i * L / piers;
    g.box(u, 0, 0, .15, h + .07, .15, color);
    g.box(u, h + .07, 0, .18, .025, .18, C.trim);
  }
  g.halo(0, 0, L + .2, .32);
}

/** A greengrocer's hand cart loaded with crates. */
export function handCart(f: Frame, x: number, z: number, turn: number, seed: number) {
  const g = f.at(x, z, turn), n = rng(seed);
  g.box(0, .13, 0, .52, .035, .34, C.wood);
  for (const s of [-1, 1]) g.p("round", .06, .14, s * .17, .26, .028, .26, C.woodDark, 0, s > 0 ? Math.PI / 2 : -Math.PI / 2);
  for (const s of [-1, 1]) g.box(-.4, .2, s * .12, .32, .022, .022, C.woodDark, 0, .32);
  g.box(-.14, 0, 0, .03, .13, .03, C.woodDark);
  crate(g, -.11, .165, 0, pick(C.fruit, seed), n, .22, .28);
  crate(g, .13, .165, 0, pick(C.fruit, seed + 3), n, .22, .28);
  crate(g, .02, .255, 0, pick(C.fruit, seed + 5), n, .22, .28);
  g.halo(0, 0, .75, .5);
}

/** A parked town bicycle along local x, some with a wicker basket. Top ≈ 0.35. */
export function bicycle(f: Frame, x: number, z: number, turn: number, color: string, basket = false) {
  const g = f.at(x, z, turn);
  for (const s of [-1, 1]) {
    g.p("round", s * .17, .15, -.007, .3, .014, .3, C.ink, 0, Math.PI / 2);
    g.p("round", s * .17, .15, -.009, .05, .018, .05, C.zinc, 0, Math.PI / 2);
  }
  g.box(-.17, .15, 0, .34, .018, .018, color, 0, .62);
  g.box(.02, .265, 0, .26, .018, .018, color);
  g.box(-.08, .15, 0, .018, .16, .018, color);
  g.box(-.08, .31, 0, .1, .025, .045, C.ink);
  g.box(.13, .15, 0, .018, .17, .018, color);
  g.box(.13, .32, 0, .02, .02, .17, C.ink);
  if (basket) g.box(.22, .25, 0, .11, .07, .13, C.crate);
}

export function trafficCone(f: Frame, x: number, z: number) {
  f.box(x, 0, z, .15, .02, .15, C.ink);
  f.p("tent", x, .02, z, .12, .25, .12, C.cone);
  f.p("round", x, .1, z, .07, .04, .07, C.canvas);
}

/** A cast-iron drinking fountain with a curled spout. Top ≈ 0.38. */
export function nasone(f: Frame, x: number, z: number, turn = 0) {
  const g = f.at(x, z, turn);
  g.p("round", 0, 0, 0, .13, .32, .13, C.sageDeep);
  g.p("ball", 0, .29, 0, .15, .09, .15, C.sageDeep);
  g.box(0, .2, .08, .025, .025, .08, C.iron);
  g.box(0, .02, .1, .14, .01, .12, C.iron);
  g.halo(0, 0, .3, .3, true);
}

export function postbox(f: Frame, x: number, z: number, turn = 0) {
  const g = f.at(x, z, turn);
  g.box(0, 0, 0, .05, .32, .05, C.iron);
  g.box(0, .32, 0, .16, .22, .12, C.coralDeep);
  g.p("round", 0, .54, 0, .16, .03, .12, C.coralDeep);
  g.box(0, .48, .061, .09, .012, .004, C.ink);
  g.halo(0, 0, .3, .26);
}

/** A sandwich board outside a café. */
export function menuBoard(f: Frame, x: number, z: number, turn = 0) {
  const g = f.at(x, z, turn);
  g.box(0, 0, .04, .2, .3, .02, C.woodDark, .14);
  g.box(0, 0, -.04, .2, .3, .02, C.woodDark, -.14);
  g.box(0, .07, .066, .15, .19, .004, C.ink, .14);
  for (let i = 0; i < 3; i++) g.box(0, .2 - i * .045, .08 - i * .006, .1 - i * .02, .012, .004, C.canvas, .14);
}

/** Coin-operated binoculars on the promenade, looking out to sea. */
export function telescope(f: Frame, x: number, z: number) {
  f.p("round", x, 0, z, .14, .04, .14, C.iron);
  f.p("round", x, .04, z, .05, .44, .05, C.iron);
  f.box(x, .48, z, .2, .12, .14, C.sageDeep, -.25);
  f.p("round", x, .52, z + .06, .07, .1, .07, C.ink, 0, Math.PI / 2 - .25);
  f.halo(x, z, .3, .3, true);
}
