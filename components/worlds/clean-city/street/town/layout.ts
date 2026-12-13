/**
 * The static town, composed district by district on the common map (see map.ts):
 * a backdrop terrace and Central Station across the tramway, the Old Town with its campanile (NW),
 * Café Row and the Market Square facing the boulevard, the station square and hotel (NE), the
 * Municipal Yard (SW), the low Fountain Gardens and promenade in front, and a walled villa garden (SE).
 * Bins, sweepers, cups, people, the tram and the fountain's jets belong to the actors.
 */
import { C } from "./palette";
import { FOUNTAIN, PAVE } from "./map";
import { Kit, carve, circle, pick, rng, roundRect, type Halo, type Part, type Shape, type Slab } from "./kit";
import { house, type House } from "./buildings";
import { ground } from "./ground";
import { campanile, church, depot, fountain, gateTower, kiosk, marketHall, station, tramStop } from "./landmarks";
import {
  bench, bicycle, bistro, bollard, citrus, crate, cypress, flowerBed, gardenWall, handCart, hedge, lamp, menuBoard,
  nasone, olive, parasolTable, planterBox, postbox, potPlant, stall, telescope, tree,
} from "./props";

const W = C.wall;
const LAWN = PAVE + .016;
type Row = [x0: number, w: number, spec: Omit<House, "w" | "d">][];

export type TownMarks = {
  fountain: { x: number; z: number; water: number; jet: number };
  clock: { x: number; y: number; z: number };
  campanile: { x: number; z: number; top: number };
};
export type TownModel = { parts: Record<Shape, Part[]>; halos: Halo[]; slabs: Slab[]; marks: TownMarks };

export function buildTown(): TownModel {
  const k = new Kit();
  ground(k);
  backdrop(k);
  const clock = station(k);
  const top = oldTown(k);
  cafeRow(k);
  market(k);
  stationSquare(k);
  yard(k);
  for (const s of [-1, 1] as const) garden(k, s);
  fountain(k);
  villa(k);
  promenade(k);
  edges(k);
  streetLife(k);
  return {
    parts: k.parts, halos: k.halos, slabs: k.slabs,
    marks: {
      fountain: { x: FOUNTAIN.x, z: FOUNTAIN.z, water: FOUNTAIN.water, jet: FOUNTAIN.jet },
      clock,
      campanile: { x: -9.95, z: -6.0, top },
    },
  };
}

/** The far side of the tramway: a continuous terrace of tall houses, the Old Town gate, the station. */
function backdrop(k: Kit) {
  const front = -10.8, d = 1.55;
  const row: Row = [
    [-15.25, 1.2, { floors: 2, wall: W.greige, roof: "hip", ground: "door", balcony: "first", vines: true, seed: 101 }],
    [-14.05, 1.15, { floors: 3, wall: W.ochre, roof: "eaves", ground: "shop", awning: [C.sage, C.canvas], chimney: true, seed: 102 }],
    [-12.9, .85, { floors: 2, wall: W.rose, roof: "terrace", deck: "laundry", ground: "door", seed: 103 }],
    [-10.75, 1.15, { floors: 2, wall: W.apricot, roof: "gable", ground: "bar", awning: [C.coral, C.canvas], seed: 105 }],
    [-9.6, 1.0, { floors: 3, wall: W.butter, roof: "eaves", ground: "door", balcony: "centre", vines: true, seed: 106 }],
    [-8.6, 1.2, { floors: 2, wall: W.cream, roof: "terrace", deck: "pergola", ground: "shop", awning: [C.ochre, C.canvas], seed: 107 }],
    [-6.6, 1.35, { floors: 3, wall: W.butterPale, roof: "hip", ground: "arcade", balcony: "first", chimney: true, seed: 108 }],
    [-5.25, 1.0, { floors: 3, wall: W.rose, roof: "eaves", ground: "door", chimney: true, seed: 109 }],
    [-4.25, .95, { floors: 4, wall: W.ochre, roof: "hip", ground: "door", balcony: "top", seed: 110 }],
    [-3.3, 1.2, { floors: 3, wall: W.cream, roof: "terrace", deck: "garden", ground: "cafe", awning: [C.sage, C.canvas], seed: 111 }],
    [-2.1, 1.35, { floors: 2, wall: W.apricot, roof: "gable", ground: "shop", awning: [C.coral, C.canvas], balcony: "centre", seed: 112 }],
    [.6, 1.25, { floors: 3, wall: W.greige, roof: "eaves", ground: "door", balcony: "all", seed: 113 }],
    [1.85, 1.05, { floors: 2, wall: W.butter, roof: "hip", ground: "bakery", awning: [C.ochre, C.canvas], chimney: true, seed: 114 }],
    [2.9, 1.4, { floors: 3, wall: W.rose, roof: "terrace", deck: "pergola", ground: "arcade", seed: 115 }],
    [4.3, 1.0, { floors: 4, wall: W.sand, roof: "eaves", ground: "door", balcony: "first", seed: 116 }],
    [5.3, 1.15, { floors: 2, wall: W.cream, roof: "gable", ground: "shop", awning: [C.sage, C.canvas], seed: 117 }],
  ];
  for (const [x0, w, spec] of row) house(k.frame(x0 + w / 2, front - d / 2, 0, PAVE), { w, d, ...spec });
  gateTower(k, -11.4, front);
  tramStop(k, 9.05, -10.38);
  const f = k.frame(0, 0, 0, PAVE);
  // washing strung across the two alleys
  for (const [a, b] of [[-7.4, -6.6], [-.75, .6]] as const) {
    f.box((a + b) / 2, 2.05, -11.05, b - a, .008, .008, C.iron);
    for (let i = 0; i < 4; i++) {
      f.box(a + (i + .6) * (b - a) / 4.3, 1.86 - (i % 2) * .03, -11.05, .13, .19, .008, pick([C.canvas, C.coral, C.sage, C.flower[1], C.trim], i + Math.round(a)));
    }
  }
  for (const x of [-7, -.1, 7.02]) lamp(f, x, -10.45);
  potPlant(f, -7.25, -11.0, .8, 3, "cypress");
  potPlant(f, .35, -11.0, .8, 4, "flowers");
  cypress(f, 15.05, -11.35, 1.9, .22, 5);
  cypress(f, -15.65, -11.2, 1.6, .2, 6);
}

/** Old Town (NW): the parish church on its piazzetta, the campanile and a knot of houses. */
function oldTown(k: Kit): number {
  k.slab(roundRect(-12.42, -4.08, -10.28, -2.06, .18), PAVE, PAVE + .003, C.cottoBand);
  k.slab(roundRect(-12.3, -3.96, -10.4, -2.18, .1), PAVE + .003, PAVE + .005, C.cotto);
  church(k, -11.35, -4.15);
  const top = campanile(k, -9.95, -6.0);
  house(k.frame(-9.4, -2.775, 0, PAVE), {
    w: 1.7, d: 1.55, floors: 2, wall: W.apricot, roof: "hip", ground: "shop", awning: [C.sage, C.canvas],
    side: true, sideGround: "windows", balcony: "first", seed: 21,
  });
  house(k.frame(-9.05, -4.325, Math.PI / 2, PAVE), {
    w: 1.55, d: 1.0, floors: 3, wall: W.butter, roof: "terrace", deck: "laundry", ground: "door", vines: true, balcony: "centre", seed: 22,
  });
  house(k.frame(-9.05, -6.2, Math.PI / 2, PAVE), {
    w: 2.1, d: 1.0, floors: 2, wall: W.rose, roof: "eaves", ground: "door", lanterns: true, chimney: true, seed: 23,
  });
  house(k.frame(-9.98, -4.45, 0, PAVE), { w: .74, d: 1.7, floors: 1, wall: W.greige, roof: "terrace", deck: "garden", ground: "blank", seed: 24 });
  const f = k.frame(0, 0, 0, PAVE + .005);
  olive(f, -11.95, -2.6, .95, 7);
  // a stone wellhead with an iron hoop
  f.p("round", -10.78, 0, -2.85, .42, .3, .42, C.stone);
  f.p("round", -10.78, .3, -2.85, .46, .04, .46, C.trim);
  f.p("disc", -10.78, .26, -2.85, .3, .02, .3, C.reveal);
  for (const s of [-1, 1]) f.box(-10.78 + s * .17, .3, -2.85, .02, .42, .02, C.iron);
  f.box(-10.78, .72, -2.85, .36, .02, .02, C.iron);
  bench(f, -12.18, -3.4, Math.PI / 2);
  for (const x of [-11.83, -10.87]) potPlant(f, x, -3.98, .75, Math.round(x), "flowers");
  postbox(f, -8.33, -2.32, Math.PI / 2);
  return top;
}

/** Café Row: four narrow cafés behind a parasol terrace, a second row behind them. */
function cafeRow(k: Kit) {
  const facade = -3.05, d = 2.3;
  const front: Row = [
    [-5.45, 1.1, { floors: 2, wall: W.butter, roof: "hip", ground: "cafe", awning: [C.coral, C.canvas], balcony: "first", lanterns: true, seed: 31 }],
    [-4.35, 1.05, { floors: 3, wall: W.rose, roof: "eaves", ground: "cafe", awning: [C.sage, C.canvas], balcony: "all", chimney: true, seed: 32 }],
    [-3.3, .85, { floors: 2, wall: W.cream, roof: "terrace", deck: "pergola", ground: "bakery", awning: [C.ochre, C.canvas], vines: true, seed: 33 }],
    [-2.45, .9, { floors: 3, wall: W.ochre, roof: "gable", ground: "bar", awning: [C.coral, C.canvas], side: true, sideGround: "door", balcony: "centre", seed: 34 }],
  ];
  for (const [x0, w, spec] of front) house(k.frame(x0 + w / 2, facade - d / 2, 0, PAVE), { w, d, ...spec });
  const back: Row = [
    [-5.45, 1.5, { floors: 2, wall: W.greige, roof: "terrace", deck: "tank", ground: "blank", seed: 35 }],
    [-3.95, 1.25, { floors: 1, wall: W.apricot, roof: "eaves", ground: "blank", seed: 36 }],
    [-2.7, 1.15, { floors: 2, wall: W.sand, roof: "hip", ground: "blank", side: true, sideGround: "door", chimney: true, seed: 37 }],
  ];
  for (const [x0, w, spec] of back) house(k.frame(x0 + w / 2, -6.4, 0, PAVE), { w, d: 1.75, ...spec });
  // the terrace: a timber deck bounded by planters, parasols, then the bakery bench and the bar's table
  const f = k.frame(0, 0, 0, PAVE);
  f.paint(-4.37, 0, -2.53, 2.1, .02, .9, C.deck);
  for (let x = -5.38; x < -3.34; x += .12) f.paint(x, .02, -2.53, .008, .002, .88, C.crateDark);
  const deck = k.frame(0, 0, 0, PAVE + .02);
  for (const x of [-5.33, -3.41]) planterBox(deck, x, -2.48, .72, .13, Math.round(-x * 10), Math.PI / 2);
  parasolTable(deck, -4.9, -2.45, C.coral, 1);
  parasolTable(deck, -3.88, -2.45, C.canvas, 2);
  bench(f, -2.88, -2.86);
  bistro(f, -2.13, -2.62, 5);
  potPlant(f, -1.72, -2.3, .9, 9, "shrub");
  menuBoard(f, -5.66, -2.42, .3);
}

/** Market Square: cotto paving, the market loggia, five stalls and produce spilling forward. */
function market(k: Kit) {
  k.slab(roundRect(1.52, -7.33, 5.48, -2.06, .2), PAVE, PAVE + .003, C.cottoBand);
  k.slab(roundRect(1.64, -7.21, 5.36, -2.18, .12), PAVE + .003, PAVE + .005, C.cotto);
  marketHall(k, 3.5, -5.95);
  const f = k.frame(0, 0, 0, PAVE + .005);
  stall(f, 2.15, -3.78, [C.coral, C.canvas], 61, 1.1, .8, { crates: true });
  stall(f, 3.5, -3.78, [C.sage, C.canvas], 62);
  stall(f, 4.85, -3.78, [C.ochre, C.canvas], 63, 1.1, .8, { basket: true });
  stall(f, 2.8, -5.02, [C.canvas, C.coralDeep], 64, 1.15, .75, { crates: true });
  stall(f, 4.2, -5.02, [C.sageDeep, C.canvas], 65, 1.15, .75, { basket: true });
  const n = rng(67);
  crate(f, 1.86, 0, -2.74, pick(C.fruit, 1), n);
  crate(f, 1.86, .09, -2.74, pick(C.fruit, 3), n);
  crate(f, 2.2, 0, -2.66, pick(C.fruit, 6), n);
  handCart(f, 5.05, -2.62, -.35, 66);
  for (const x of [1.66, 5.34]) bollard(f, x, -2.14);
  citrus(f, 1.86, -5.7, .9, 3, true);
  citrus(f, 5.14, -5.7, .9, 4, true);
}

/** NE: the station square by the tram stop, a kiosk, the corner bar and the hotel. */
function stationSquare(k: Kit) {
  k.slab(roundRect(8.5, -6.95, 12.5, -4.45, .25), PAVE, PAVE + .003, C.paveWarm);
  k.slab(circle(10.5, -5.7, .95), PAVE + .003, PAVE + .005, C.cottoBand);
  k.slab(circle(10.5, -5.7, .82), PAVE + .005, PAVE + .007, C.cotto);
  k.slab(circle(10.5, -5.7, .46), PAVE + .007, PAVE + .045, C.stone);
  k.slab(circle(10.5, -5.7, .4), PAVE + .045, PAVE + .05, C.soil);
  const f = k.frame(0, 0, 0, PAVE + .005), bed = k.frame(0, 0, 0, PAVE + .05);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    bed.p("ball", 10.5 + Math.cos(a) * .3, 0, -5.7 + Math.sin(a) * .3, .11, .09, .11, pick(C.flower, i % 3 ? 0 : 3));
  }
  olive(bed, 10.5, -5.7, .62, 11);
  kiosk(k, 12.15, -5.35);
  for (const x of [9.45, 11.55]) bench(f, x, -6.72, Math.PI);
  flowerBed(f, 10.5, -6.74, .9, .24, 72, [C.flower[0], C.flower[4], C.flower[3]]);
  // a bicycle rack by the square's west edge, and café tables in the lee of the hotel
  f.box(8.72, .12, -5.7, .03, .03, 1.05, C.iron);
  for (const z of [-6.2, -5.2]) f.box(8.72, 0, z, .03, .15, .03, C.iron);
  const bikes: [number, string, boolean][] = [[-6.05, C.coralDeep, true], [-5.72, C.sageDeep, false], [-5.38, C.ink, true]];
  for (const [z, c, basket] of bikes) bicycle(f, 8.86, z, 0, c, basket);
  bistro(f, 10.7, -4.88, 73);
  bistro(f, 11.35, -4.88, 74);
  house(k.frame(9.125, -2.675, 0, PAVE), {
    w: 1.15, d: 1.25, floors: 0, gf: 1.12, wall: W.butterPale, roof: "terrace", deck: "garden",
    ground: "bar", awning: [C.ochre, C.canvas], seed: 71,
  });
  hotel(k);
}

function hotel(k: Kit) {
  const w = 2.6, d = 2.1, gf = .9, st = .62, f = k.frame(11.15, -3.05, 0, PAVE), H = gf + 3 * st, tile = C.roof[3];
  house(f, { w, d, floors: 3, gf, storey: st, wall: W.peach, roof: "hip", ground: "arcade", balcony: "all", side: true, sideBays: 4, bays: 5, tiles: tile, seed: 81 });
  for (const u of [-.8, 0, .8]) {
    f.box(u, H, .55, .26, .42, .34, W.peach);
    f.p("gable", u, H + .42, .55, .32, .14, .4, tile);
    f.box(u, H + .2, .725, .13, .15, .01, C.glass);
    f.box(u, H + .18, .735, .17, .025, .03, C.trim);
  }
  // a vertical name blade on the corner, two flags and an entrance canopy
  const side = f.at(w / 2, 0, Math.PI / 2);
  side.box(-d / 2 + .3, 1.05, .2, .05, .9, .3, C.verdigrisDeep);
  for (let i = 0; i < 5; i++) side.box(-d / 2 + .274, 1.75 - i * .15, .2, .004, .1, .14, C.canvas);
  const g = f.at(0, d / 2);
  for (const [u, c] of [[-.78, C.ochre], [.78, C.sage]] as const) {
    g.box(u, gf + .5, .23, .016, .016, .55, C.iron, -.55);
    g.box(u, gf + .2, .36, .01, .3, .22, c);
  }
  g.box(0, .74, .25, .7, .035, .5, C.verdigrisDeep);
  for (const s of [-1, 1]) g.box(s * .3, .58, .1, .016, .016, .26, C.iron, -.7);
}

/** SW: the Municipal Yard, fenced, with its gate opening beside the west bin. */
function yard(k: Kit) {
  k.slab(roundRect(-12.42, 2.16, -9.18, 7.42, .08), PAVE, PAVE + .004, C.concrete);
  depot(k);
}

/** One Fountain Garden (s = -1 west, +1 east): lawns, a box-hedged front, beds, benches, trees to the back. */
function garden(k: Kit, s: -1 | 1) {
  const R = FOUNTAIN.ring + .45;
  const lawn = (x0: number, x1: number, z0: number, z1: number) => {
    const a = Math.min(s * x0, s * x1), b = Math.max(s * x0, s * x1);
    k.slab(carve(roundRect(a, z0, b, z1, .2), FOUNTAIN.x, FOUNTAIN.z, R), PAVE, PAVE + .012, C.lawnEdge);
    k.slab(carve(roundRect(a + .05, z0 + .05, b - .05, z1 - .05, .15), FOUNTAIN.x, FOUNTAIN.z, R + .05), PAVE + .012, LAWN, C.lawn);
  };
  lawn(1.55, 5.45, 2.3, 3.12);
  lawn(3.85, 5.45, 3.45, 7.45);
  lawn(1.55, 3.55, 3.45, 5.2); // a crescent hugging the roundabout, stopped before it thins to a sliver
  const f = k.frame(0, 0, 0, LAWN), p = k.frame(0, 0, 0, PAVE), x = (v: number) => s * v;
  hedge(f, x(3.5), 2.4, 3.76, .1);
  flowerBed(f, x(2.6), 2.78, 1.1, .3, 20 + s, s > 0 ? [C.flower[0], C.flower[4], C.flower[2]] : [C.flower[3], C.flower[4], C.flower[1]]);
  flowerBed(f, x(4.4), 2.78, 1.1, .3, 22 + s, s > 0 ? [C.flower[3], C.flower[4], C.flower[1]] : [C.flower[0], C.flower[4], C.flower[2]]);
  flowerBed(f, x(4.65), 4.2, .8, 1.0, 24 + s, [C.flower[2], C.flower[3], C.flower[4]]);
  // to the back of the lawn, clear of the line from the camera to the west bin and its approach
  for (const z of [5.55, 6.5, 7.35]) cypress(f, x(5.12), z, 1.9 + (z % 2) * .12, .22, Math.round(z * 10) + s);
  if (s > 0) tree(f, 4.3, 6.45, 1.75, .6, 41);
  else olive(f, -4.3, 6.4, 1.25, 42);
  // the lawn by the roundabout is a thin crescent: one small tree where it is widest
  if (s > 0) citrus(f, 3.1, 4.05, 1, 43);
  else olive(f, -3.1, 4.05, .8, 44);
  // benches: facing the boulevard on its south pavement, and round the roundabout facing the fountain
  for (const bx of [2.6, 4.7]) bench(p, x(bx), 1.62, Math.PI);
  for (const bx of [3.65, 5.5]) planterBox(p, x(bx), 1.62, .5, .2, Math.round(bx * 10) + s);
  for (const deg of [-60, -15, 25]) {
    const a = deg * Math.PI / 180, r = FOUNTAIN.ring + .22;
    const bx = FOUNTAIN.x + s * Math.cos(a) * r, bz = FOUNTAIN.z + Math.sin(a) * r;
    bench(p, bx, bz, Math.atan2(FOUNTAIN.x - bx, FOUNTAIN.z - bz));
  }
  nasone(p, x(1.36), 2.2, s > 0 ? -Math.PI / 2 : Math.PI / 2);
  lamp(p, x(4.6), 7.68);
  lamp(p, x(2.95), 7.68);
}

/** SE: a walled villa garden with a bocce court, citrus, a pergola and the villa. The west gate faces the bin. */
function villa(k: Kit) {
  k.slab(roundRect(9.2, 2.2, 12.4, 7.4, .12), PAVE, PAVE + .012, C.lawnEdge);
  k.slab(roundRect(9.26, 2.26, 12.34, 7.34, .08), PAVE + .012, LAWN, C.lawn);
  k.slab(roundRect(9.5, 2.5, 12.15, 3.45, .04), LAWN, LAWN + .006, C.sand);
  const f = k.frame(0, 0, 0, LAWN), p = k.frame(0, 0, 0, PAVE);
  for (const [cx, cz, sx, sz] of [[10.825, 2.47, 2.7, .05], [10.825, 3.48, 2.7, .05], [9.47, 2.975, .05, 1.06], [12.18, 2.975, .05, 1.06]] as const) {
    f.box(cx, 0, cz, sx, .05, sz, C.woodDark);
  }
  gardenWall(p, 9.12, 4.0, 9.12, 7.48);
  gardenWall(p, 9.12, 7.48, 12.48, 7.48);
  gardenWall(p, 12.48, 2.12, 12.48, 7.48);
  gardenWall(p, 9.12, 2.12, 10.3, 2.12);
  gardenWall(p, 10.95, 2.12, 12.48, 2.12);
  house(k.frame(11.65, 5.45, 0, LAWN), {
    w: 1.4, d: 2.1, floors: 1, wall: W.peach, roof: "hip", ground: "door", vines: true, side: true, sideGround: "windows", seed: 51,
  });
  // pergola with a vine over a table
  for (const x of [9.5, 10.15, 10.8]) for (const z of [5.45, 7.15]) f.box(x, 0, z, .04, .92, .04, C.woodDark);
  for (const z of [5.45, 7.15]) f.box(10.15, .92, z, 1.42, .035, .04, C.woodDark);
  for (let x = 9.5; x <= 10.81; x += .13) f.box(x, .955, 6.3, .022, .022, 1.85, C.wood);
  for (let i = 0; i < 9; i++) f.p("leaf", 9.55 + (i % 3) * .58 + (i % 2) * .1, .9, 5.6 + Math.floor(i / 3) * .62, .5, .14, .44, pick(C.leaf, i), i);
  bistro(f, 10.15, 6.3, 52, 4);
  citrus(f, 9.62, 4.45, .95, 53);
  citrus(f, 10.5, 4.45, .95, 54);
  for (const bx of [10.1, 11.5]) bench(f, bx, 3.82, Math.PI);
}

/** The promenade along the front edge: balustrade, lamps, benches looking out, binoculars. */
function promenade(k: Kit) {
  const f = k.frame(0, 0, 0, PAVE), z = 10.98, x0 = -14.4, x1 = 14.4;
  f.box(0, 0, z, x1 - x0, .07, .12, C.stone);
  f.box(0, .27, z, x1 - x0, .045, .13, C.trim);
  for (let x = x0 + .08; x < x1; x += .16) {
    f.p("round", x, .07, z, .05, .2, .05, C.trim);
    f.p("ball", x, .13, z, .07, .07, .07, C.trim);
  }
  for (let x = x0; x <= x1 + 1e-6; x += 2.4) f.box(x, 0, z, .15, .34, .15, C.stone);
  for (const s of [-1, 1]) {
    for (const x of [2.3, 6.6, 10.9]) lamp(f, s * x, 10.42);
    for (const x of [4.45, 8.75, 13.0]) bench(f, s * x, 10.62);
    for (const x of [5.5, 9.8]) potPlant(f, s * x, 10.62, .85, Math.round(x * 3), "flowers");
    potPlant(f, s * .95, 10.55, 1.05, 7, "cypress");
  }
  telescope(f, 0, 10.75);
  f.halo(0, z, x1 - x0, .3);
}

/** The east and west edges: a low wall and a line of cypresses, Tuscan-avenue style. */
function edges(k: Kit) {
  const f = k.frame(0, 0, 0, PAVE);
  for (const s of [-1, 1]) for (const [z0, z1] of [[-7.9, -1.1], [1.1, 7.9]] as const) {
    gardenWall(f, s * 15.93, z0 + .12, s * 15.93, z1 - .12, .26);
    let i = 0;
    for (let z = z0 + .7; z < z1 - .4; z += 1.25) cypress(f, s * 15.5, z, 1.75 + (i++ % 2) * .3, .22, Math.round(z * 7) + s);
  }
}

/** Lamps, trees, bollards and small things along the pavements, kept off the walks and the centre. */
function streetLife(k: Kit) {
  const f = k.frame(0, 0, 0, PAVE);
  // boulevard pavements outside the working centre
  tree(f, -12.3, -1.6, 1.6, .45, 61);
  lamp(f, -8.38, -1.5);
  lamp(f, 8.38, -1.5);
  tree(f, 12.35, -1.6, 1.6, .45, 62);
  for (const x of [-12.3, -10.9]) tree(f, x, 1.6, 1.55, .45, Math.round(-x * 10));
  tree(f, 12.2, 1.6, 1.55, .45, 63);
  lamp(f, 9.75, 1.42);
  lamp(f, -9.5, 1.42);
  // side streets
  for (const [x, z] of [[-5.68, -4.6], [5.68, -4.6], [-8.33, -6.9], [8.32, -4.2], [-12.68, -4.5], [12.68, -5.0],
    [-15.32, -4.07], [15.32, 4.92], [-8.55, 6.2], [8.6, 6.3], [-5.68, 5.4], [-12.68, 4.6], [12.68, 3.6]] as const) lamp(f, x, z);
  for (const z of [-3.9, -5.2, -6.5]) {
    bollard(f, -5.68, z);
    bollard(f, 5.68, z);
  }
  // the tramway's south pavement, away from the station walk
  for (const x of [-12.6, -3.5, 3.5]) lamp(f, x, -7.6);
  for (const x of [-10.2, -1.9, 2.1]) bollard(f, x, -7.6);
  // the south row's back pavements
  for (const x of [-10.5, 10.5]) lamp(f, x, 7.68);
  potPlant(f, 8.33, -2.3, .8, 13, "flowers");
}
