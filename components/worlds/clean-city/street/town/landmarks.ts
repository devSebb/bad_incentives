/** One-off buildings: the fountain, church and campanile, station, market loggia, municipal depot and kiosks. */
import { C } from "./palette";
import { CURB, FOUNTAIN, PAVE } from "./map";
import { circle, mix, pick, type Frame, type Kit } from "./kit";
import { arcade, doorway, house, letters } from "./buildings";
import { fence, potPlant, trafficCone } from "./props";

const DARK = "#2e2920";

/** The garden fountain on its island: water surface at FOUNTAIN.water, nozzle top at FOUNTAIN.jet. */
export function fountain(k: Kit) {
  const { x, z, island, water, jet } = FOUNTAIN;
  k.slab(circle(x, z, island, 56), 0, CURB, C.curb);
  k.slab(circle(x, z, island - .1, 56), CURB, PAVE, C.paveWarm);
  k.slab(circle(x, z, 1.5, 56), PAVE, PAVE + .003, C.cotto);
  const f = k.frame(x, z, 0, PAVE);
  for (let i = 0; i < 24; i++) {
    const a = i * Math.PI / 12;
    f.paint(Math.cos(a) * 1.43, .003, Math.sin(a) * 1.43, .14, .002, .012, C.cottoBand, -a);
  }
  f.halo(0, 0, 3.4, 3.4, true);
  // basin: lathe of rim and walls; rim top at 0.43, water a little below it
  f.p("basin", 0, 0, 0, 2.72, .43 - PAVE, 2.72, C.stone);
  f.p("disc", 0, water - .05 - PAVE, 0, 2.14, .05, 2.14, C.water);
  for (let i = 0; i < 7; i++) {
    const a = i * .9 + .3, r = .45 + (i % 3) * .2;
    f.paint(Math.cos(a) * r, water - PAVE, Math.sin(a) * r, .16, .002, .028, C.waterLight, -a + Math.PI / 2);
  }
  // a stepped rock ring, pedestal, shaft and collar carrying the tazza
  f.p("round", 0, .2 - PAVE, 0, .66, .17, .66, C.stoneDeep);
  f.p("round", 0, .37 - PAVE, 0, .44, .14, .44, C.stone);
  f.p("round", 0, .51 - PAVE, 0, .16, .29, .16, C.trim);
  f.p("round", 0, .63 - PAVE, 0, .24, .045, .24, C.stone);
  f.p("bowl", 0, .8 - PAVE, 0, .92, .15, .92, C.trim);
  f.p("disc", 0, .915 - PAVE, 0, .66, .02, .66, C.water);
  f.p("round", 0, .93 - PAVE, 0, .075, jet - .93, .075, C.bronze);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4 + Math.PI / 8;
    potPlant(f, Math.cos(a) * 1.56, Math.sin(a) * 1.56, .62, 90 + i, "flowers");
  }
}

/** Parish church with a pedimented front facing +z; zFront is the frontispiece face. */
export function church(k: Kit, x: number, zFront: number) {
  const w = 1.8, d = 2.6, H = 2.0, f = k.frame(x, zFront - .12 - d / 2, 0, PAVE), tile = pick(C.roof, 1);
  f.box(0, 0, 0, w, H, d, C.wall.cream);
  f.box(0, 0, 0, w + .03, .16, d + .03, C.stoneDeep);
  f.box(0, H - .04, 0, w + .07, .06, d + .07, C.trim);
  const o = .08, rh = .62, W = w + 2 * o, a = Math.atan2(rh, W / 2), L = Math.hypot(rh, W / 2);
  f.p("gable", 0, H, -o / 2, W, rh, d + o, tile);
  for (let i = 0; i < 34; i++) f.p("box", W / 4, H + rh / 2 - .006, -d / 2 - o + (i + .5) * (d + o) / 34, .028, .022, L * .97, mix(tile, DARK, .13), Math.PI / 2, a);
  f.box(0, H + rh - .035, -o / 2, .09, .06, d + o + .02, C.ridge);
  // flank: buttresses and tall round-headed windows
  const side = f.at(w / 2, 0, Math.PI / 2);
  for (const u of [-.95, 0, .95]) {
    side.box(u, 0, .05, .14, 1.5, .1, C.stone);
    side.box(u, 1.5, .04, .14, .08, .08, C.stoneDeep);
  }
  for (const u of [-.48, .48]) {
    side.p("arch", u, .72, .003, .3, .86, .008, C.reveal);
    side.p("arch", u, .75, .006, .22, .78, .01, C.glass);
    side.box(u, .69, .02, .34, .03, .05, C.trim);
  }
  // frontispiece
  const g = f.at(0, d / 2), fw = w + .18, fh = 2.3, wall = C.wall.butterPale;
  g.box(0, 0, .06, fw, fh, .12, wall);
  g.box(0, 0, .06, fw + .04, .18, .14, C.stoneDeep);
  for (const u of [-fw / 2 + .07, -.44, .44, fw / 2 - .07]) {
    g.box(u, .18, .13, .1, fh - .32, .03, C.trim);
    g.box(u, fh - .15, .135, .14, .05, .04, C.trim);
  }
  g.box(0, fh - .1, .13, fw + .06, .1, .05, C.trim);
  g.p("gable", 0, fh, .06, fw + .1, .5, .12, wall);
  const pa = Math.atan2(.5, (fw + .1) / 2), pl = Math.hypot(.5, (fw + .1) / 2);
  for (const s of [-1, 1]) g.box(s * (fw + .1) / 4, fh + .25 - .03, .13, pl, .05, .04, C.trim, 0, -s * pa);
  g.p("round", 0, fh + .16, .12, .14, .02, .14, C.reveal, 0, Math.PI / 2);
  g.box(0, fh + .5, .06, .025, .28, .025, C.iron);
  g.box(0, fh + .66, .06, .14, .025, .025, C.iron);
  const p = g.at(0, .12);
  doorway(p, 0, .44, .92, pick(C.door, 0), true);
  p.p("gable", 0, 1.08, .03, .64, .16, .06, C.trim);
  p.p("round", 0, 1.56, 0, .5, .03, .5, C.trim, 0, Math.PI / 2);
  p.p("round", 0, 1.56, .02, .38, .02, .38, C.glass, 0, Math.PI / 2);
  for (let i = 0; i < 4; i++) p.box(0, 1.56, .04, .36, .016, .006, C.trim, 0, i * Math.PI / 4 - .008);
  p.p("round", 0, 1.56, .045, .09, .012, .09, C.trim, 0, Math.PI / 2);
  for (const s of [-1, 1]) {
    p.p("arch", s * .66, .5, .002, .2, .5, .01, C.shade);
    p.p("round", s * .66, .52, .02, .07, .3, .07, C.trim);
    p.p("ball", s * .66, .8, .02, .09, .09, .09, C.trim);
  }
  for (let i = 0; i < 3; i++) p.box(0, 0, .3 - i * .1, 1.2 - i * .1, .03 * (i + 1), .1 + i * .001, C.stone);
  f.halo(0, .2, w + .8, d + 1);
}

/** Old Town bell tower: shaft, belfry with bells in the arches, pinnacles and a tiled spire. */
export function campanile(k: Kit, x: number, z: number): number {
  const f = k.frame(x, z, 0, PAVE), s = .74, shaft = 3.95, wall = C.wall.ochre;
  f.box(0, 0, 0, s + .1, .32, s + .1, C.stoneDeep);
  f.box(0, 0, 0, s, shaft, s, wall);
  for (const y of [1.35, 2.65]) f.box(0, y, 0, s + .05, .05, s + .05, C.trim);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) f.box(sx * (s / 2 - .03), .32, sz * (s / 2 - .03), .085, shaft - .32, .085, mix(wall, C.trim, .3));
  const faces = [f.at(0, s / 2), f.at(s / 2, 0, Math.PI / 2)];
  for (const g of faces) for (const y of [.9, 2.05, 3.2]) g.box(0, y, .004, .07, .26, .012, C.reveal);
  const b = shaft;
  f.box(0, b, 0, s + .06, .06, s + .06, C.trim);
  f.box(0, b + .06, 0, s, .74, s, wall);
  for (const g of faces) for (const u of [-.17, .17]) {
    g.p("arch", u, b + .15, .003, .22, .52, .008, C.reveal);
    g.p("pot", u, b + .55, .02, .13, .15, .13, C.bell, 0, Math.PI);
    g.box(u, b + .12, .02, .26, .03, .05, C.trim);
  }
  f.box(0, b + .8, 0, s + .12, .07, s + .12, C.trim);
  f.box(0, b + .87, 0, s - .06, .16, s - .06, wall);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) f.p("spire", sx * (s / 2 - .04), b + .87, sz * (s / 2 - .04), .1, .24, .1, C.trim);
  f.p("spire", 0, b + 1.03, 0, s - .02, .8, s - .02, pick(C.roof, 3));
  f.p("ball", 0, b + 1.8, 0, .06, .06, .06, C.bronze);
  f.box(0, b + 1.85, 0, .022, .26, .022, C.iron);
  f.box(0, b + 2.01, 0, .12, .022, .022, C.iron);
  f.halo(0, 0, s + .7, s + .7);
  return PAVE + b + 2.11;
}

function clockFace(g: Frame, y: number) {
  g.p("disc", 0, y, .002, .7, .03, .7, C.bronze, 0, Math.PI / 2);
  g.p("disc", 0, y, .03, .6, .012, .6, C.clockFace, 0, Math.PI / 2);
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    g.box(Math.sin(a) * .22, y + Math.cos(a) * .22, .043, .02, i % 3 ? .03 : .055, .004, C.ink, 0, -a);
  }
  // ten past ten
  g.box(0, y, .046, .03, .15, .006, C.ink, 0, Math.PI / 3);
  g.box(0, y, .05, .02, .235, .006, C.ink, 0, -Math.PI / 3);
  g.p("round", 0, y, .054, .045, .01, .045, C.ink, 0, Math.PI / 2);
}

/** Central Station on the far side of the tramway: wings of tall arched windows, a grand arch and a clock tower. */
export function station(k: Kit) {
  const x0 = 7.6, x1 = 14.5, front = -10.8, d = 1.6, W = x1 - x0, pw = 2.3, ph = 2.45;
  const f = k.frame((x0 + x1) / 2, front - d / 2 - .12, 0, PAVE), wing = (W - pw) / 2;
  for (const s of [-1, 1]) {
    const g = f.at(s * (pw / 2 + wing / 2), .06);
    g.box(0, 0, 0, wing, 1.55, d - .1, C.wall.cream);
    g.box(0, 0, 0, wing + .03, .16, d - .07, C.stoneDeep);
    g.box(0, 1.5, 0, wing + .06, .06, d - .04, C.trim);
    g.p("hip", 0, 1.56, -.08, d - .34, .32, wing - .12, C.slate, Math.PI / 2);
    const p = g.at(0, (d - .1) / 2 - .05);
    p.box(0, 1.56, 0, wing, .04, .08, C.trim);
    p.box(0, 1.76, 0, wing + .02, .035, .1, C.trim);
    const n = Math.round(wing / .085);
    for (let i = 0; i < n; i++) p.p("round", -wing / 2 + (i + .5) * wing / n, 1.6, 0, .04, .16, .04, C.trim);
    // three tall windows in the run between the central pavilion and the end pavilion
    const face = g.at(0, (d - .1) / 2), lo = s > 0 ? -wing / 2 : -wing / 2 + .72, hi = s > 0 ? wing / 2 - .72 : wing / 2;
    for (let i = 0; i < 3; i++) {
      const u = lo + (hi - lo) * (i + .5) / 3;
      face.p("arch", u, .22, .003, .36, 1.0, .008, C.reveal);
      face.p("arch", u, .24, .006, .3, .94, .01, C.glass);
      face.box(u, .24, .013, .014, .9, .004, C.trim);
      face.box(u, .66, .013, .3, .012, .004, C.trim);
      face.box(u, 1.18, .02, .07, .09, .04, C.trim);
      face.box(u, .19, .024, .42, .03, .05, C.trim);
    }
    // end pavilion
    const e = f.at(s * (W / 2 - .36), .06), ef = e.at(0, d / 2);
    e.box(0, 0, 0, .72, 1.95, d, C.wall.butterPale);
    e.box(0, 0, 0, .75, .16, d + .03, C.stoneDeep);
    e.box(0, 1.9, 0, .78, .06, d + .06, C.trim);
    e.p("hip", 0, 1.96, 0, .8, .44, d + .08, C.verdigris);
    ef.p("arch", 0, .2, .003, .34, .95, .008, C.reveal);
    ef.p("arch", 0, .22, .006, .28, .9, .01, C.glass);
    ef.p("round", 0, 1.55, .004, .24, .02, .24, C.trim, 0, Math.PI / 2);
    ef.p("round", 0, 1.55, .01, .16, .02, .16, C.glass, 0, Math.PI / 2);
  }
  // central pavilion and grand arch
  f.box(0, 0, .06, pw, ph, d + .12, C.wall.butterPale);
  f.box(0, 0, .06, pw + .03, .18, d + .15, C.stoneDeep);
  const g = f.at(0, d / 2 + .12);
  g.p("arch", 0, 0, .004, 1.24, 1.66, .008, C.trim);
  g.p("arch", 0, 0, .008, 1.06, 1.52, .01, C.reveal);
  g.p("arch", 0, .78, .012, .92, .66, .006, C.glassLit);
  for (let i = 0; i < 5; i++) g.box(0, 1.0, .016, .012, .4, .004, C.trim, 0, (i - 2) * .45);
  g.box(0, .76, .016, .96, .03, .006, C.trim);
  for (const u of [-.31, 0, .31]) {
    g.box(u, 0, .013, .28, .74, .008, pick(C.door, 2));
    g.box(u, .32, .018, .18, .34, .003, C.glassLit);
  }
  g.box(0, 1.5, .02, .12, .15, .05, C.trim);
  for (const s of [-1, 1]) {
    g.box(s * (pw / 2 - .08), .18, .02, .12, ph - .6, .04, C.trim);
    g.box(s * .7, .18, .02, .1, ph - .6, .035, C.trim);
    g.p("arch", s * .885, .5, .004, .2, .64, .008, C.reveal);
    g.p("arch", s * .885, .52, .008, .15, .58, .008, C.glass);
    g.p("round", s * .885, 1.52, .006, .16, .012, .16, C.reveal, 0, Math.PI / 2);
  }
  g.box(0, ph - .44, .022, pw + .06, .08, .05, C.trim);
  g.box(0, ph - .36, .015, pw - .24, .2, .03, C.verdigrisDeep);
  letters(g, 0, ph - .29, .032, 1.5, C.canvas, 77, .05);
  g.box(0, ph - .14, .03, pw + .1, .1, .07, C.trim);
  // glazed canopy over the doors, kept back from the kerb
  g.box(0, 1.62, .25, 1.6, .045, .5, C.verdigrisDeep);
  g.box(0, 1.665, .25, 1.56, .01, .46, C.glassLit);
  for (const s of [-1, 1]) g.box(s * .7, 1.35, .14, .02, .02, .34, C.iron, -.75);
  // clock tower with an open lantern and a verdigris dome
  const t = f.at(0, .06), ty = ph, tw = .92, clockY = ty + .72;
  t.box(0, ty, 0, tw, 1.32, tw, C.wall.butterPale);
  t.box(0, ty, 0, tw + .05, .06, tw + .05, C.trim);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) t.box(sx * (tw / 2 - .03), ty + .06, sz * (tw / 2 - .03), .08, 1.24, .08, C.trim);
  clockFace(t.at(0, tw / 2), clockY);
  clockFace(t.at(tw / 2, 0, Math.PI / 2), clockY);
  t.box(0, ty + 1.32, 0, tw + .12, .07, tw + .12, C.trim);
  t.box(0, ty + 1.39, 0, .76, .03, .76, C.stone);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) t.p("round", sx * .32, ty + 1.42, sz * .32, .07, .48, .07, C.trim);
  t.p("pot", 0, ty + 1.8, 0, .22, .22, .22, C.bell, 0, Math.PI);
  t.box(0, ty + 1.9, 0, .86, .06, .86, C.trim);
  t.p("tent", 0, ty + 1.96, 0, 1.0, .62, 1.0, C.verdigris, Math.PI / 8);
  t.p("ball", 0, ty + 2.54, 0, .09, .09, .09, C.bronze);
  t.box(0, ty + 2.6, 0, .02, .3, .02, C.iron);
  f.halo(0, 0, W + .5, d + .7);
  const [cx, cz] = t.at(0, tw / 2).world(0, 0);
  return { x: cx, y: PAVE + clockY, z: cz };
}

/** The covered market: an arcaded loggia under a hipped roof with a little bell-cote. */
export function marketHall(k: Kit, cx: number, zFront: number) {
  const w = 3.5, d = 1.2, H = 1.34, f = k.frame(cx, zFront - d / 2, 0, PAVE), wall = C.wall.sand, tile = pick(C.roof, 4);
  f.box(0, 0, 0, w, H, d, wall);
  f.box(0, 0, 0, w + .03, .14, d + .03, C.stoneDeep);
  f.box(0, H - .035, 0, w + .07, .05, d + .07, C.trim);
  const g = f.at(0, d / 2);
  arcade(g, w, 1.25, 5);
  g.box(0, 1.06, .02, 1.3, .14, .022, C.sageDeep);
  letters(g, 0, 1.1, .033, .9, C.canvas, 12);
  const side = f.at(w / 2, 0, Math.PI / 2);
  arcade(side, d, 1.25, 2);
  f.p("hip", 0, H, 0, d + .17, .44, w + .17, tile, Math.PI / 2);
  f.box(0, H + .41, 0, (w + .17) * .56 + .04, .05, .07, C.ridge);
  f.box(0, H - .028, (d + .17) / 2 - .025, w + .17, .04, .05, C.eave);
  f.box(0, H + .25, 0, .36, .5, .1, wall);
  f.p("arch", 0, H + .44, .052, .16, .24, .006, C.reveal);
  f.p("pot", 0, H + .66, .06, .1, .12, .1, C.bell, 0, Math.PI);
  f.p("gable", 0, H + .75, 0, .44, .15, .14, tile);
  f.halo(0, 0, w + .6, d + .6);
}

/** The Municipal Yard: sawtooth-roofed sweeper depot with three bays onto the apron, office and stock. */
export function depot(k: Kit) {
  const f = k.frame(-11.2, 3.9, 0, PAVE), w = 2.3, d = 3.3, H = 1.32, wall = C.wall.greige;
  f.box(0, 0, 0, w, H, d, wall);
  f.box(0, 0, 0, w + .03, .2, d + .03, C.concrete);
  f.box(0, H - .03, 0, w + .05, .05, d + .05, C.trim);
  const teeth = 4, td = d / teeth;
  for (let i = 0; i < teeth; i++) {
    const zc = -d / 2 + (i + .5) * td;
    f.p("wedge", 0, H + .02, zc, td, .44, w + .06, C.zinc, -Math.PI / 2);
    f.box(0, H + .06, zc + td / 2 + .004, w - .1, .34, .014, C.glassLit);
    for (let j = 0; j < 8; j++) f.box(-w / 2 + .05 + (j + .5) * (w - .1) / 8, H + .06, zc + td / 2 + .013, .012, .34, .006, C.iron);
  }
  const side = f.at(w / 2, 0, Math.PI / 2);
  for (const u of [-1.05, 0, 1.05]) {
    side.box(u, 0, .004, .86, .95, .012, C.reveal);
    side.box(u, 0, .01, .8, .92, .012, C.municipal);
    for (let j = 0; j < 8; j++) side.box(u, .06 + j * .11, .018, .78, .016, .004, C.municipalDeep);
    side.box(u, .95, .022, .98, .08, .045, C.concrete);
    for (const s of [-1, 1]) {
      side.box(u + s * .47, 0, .07, .06, .34, .06, C.ochre);
      side.box(u + s * .47, .12, .07, .065, .07, .065, C.ink);
    }
  }
  for (const u of [-.52, .52]) {
    side.box(u, 0, .06, .13, .4, .1, "#cfd2cb");
    side.box(u, .3, .112, .05, .05, .004, C.sage);
  }
  side.box(-.15, 1.05, .02, 2.3, .17, .02, C.municipalDeep);
  letters(side, -.25, 1.1, .032, 1.6, C.canvas, 5);
  side.p("disc", 1.18, 1.135, .012, .22, .02, .22, C.canvas, 0, Math.PI / 2);
  side.p("disc", 1.18, 1.135, .03, .15, .01, .15, C.coral, 0, Math.PI / 2);
  const front = f.at(0, d / 2);
  for (const u of [-.75, -.25, .25, .75]) {
    front.box(u, .45, .004, .3, .6, .012, C.glass);
    front.box(u, .45, .012, .012, .6, .004, C.trim);
    front.box(u, .42, .02, .36, .03, .05, C.trim);
    front.box(u, 1.05, .016, .36, .04, .04, C.trim);
  }
  f.halo(0, 0, w + .6, d + .6);
  house(k.frame(-11.55, 6.55, 0, PAVE), {
    w: 1.6, d: 1.2, floors: 0, gf: 1.05, wall: C.wall.cream, roof: "terrace", deck: "tank",
    ground: "door", side: true, sideGround: "windows", seed: 41, door: C.municipalDeep,
  });
  // the apron: bay lines from each door, stock against the fence
  const y = k.frame(0, 0, 0, PAVE + .004);
  for (const bz of [2.85, 3.9, 4.95]) for (const s of [-1, 1]) y.paint(-9.6, 0, bz + s * .45, .8, .003, .04, C.line);
  for (const [x, z] of [[-9.55, 6.05], [-9.4, 6.3], [-9.72, 6.4], [-9.5, 6.65]] as const) trafficCone(y, x, z);
  // spare brush rollers lying along the fence, one stacked on the pair
  for (const [z, cy, c] of [[6.98, .125, C.ink], [7.26, .125, C.coral], [7.12, .345, C.coral]] as const) {
    y.p("round", -9.98, cy, z, .25, .5, .25, c, Math.PI / 2, Math.PI / 2);
  }
  y.box(-10.3, 0, 6.95, .5, .08, .4, C.wood);
  for (let i = 0; i < 4; i++) y.p("leaf", -10.42 + (i % 2) * .24, .08, 6.86 + Math.floor(i / 2) * .18, .22, .14, .16, "#d9ccb0");
  // fence along the boulevard, the south side and the road, gate left open by the bin
  fence(y, -12.45, 2.1, -9.15, 2.1);
  fence(y, -9.15, 4.15, -9.15, 7.45);
  fence(y, -10.6, 7.45, -9.15, 7.45);
  for (const gz of [2.1, 4.15]) {
    y.box(-9.15, 0, gz, .15, .62, .15, C.concrete);
    y.p("ball", -9.15, .62, gz, .12, .1, .12, C.concrete);
  }
}

/** A newspaper kiosk, racks of magazines on its visible faces. */
export function kiosk(k: Kit, x: number, z: number) {
  const f = k.frame(x, z, 0, PAVE), w = .74, d = .6, H = .92;
  f.box(0, 0, 0, w, H, d, C.verdigrisDeep);
  f.box(0, 0, 0, w + .03, .08, d + .03, C.ink);
  const faces: [Frame, number][] = [[f.at(0, d / 2), w], [f.at(w / 2, 0, Math.PI / 2), d]];
  for (const [g, W] of faces) {
    const n = Math.max(1, Math.round((W - .1) / .1));
    for (let row = 0; row < 3; row++) for (let i = 0; i < n; i++) {
      g.box(-W / 2 + .1 + i * (W - .2) / Math.max(1, n - 1), .18 + row * .2, .012, .075, .15, .012,
        pick([C.coral, C.canvas, C.ochre, C.sage, C.flower[1], C.trim], row * 3 + i));
    }
  }
  f.box(0, H, 0, w + .2, .04, d + .2, C.verdigris);
  f.p("tent", 0, H + .04, 0, w + .1, .3, d + .1, C.verdigris, Math.PI / 8);
  f.p("ball", 0, H + .33, 0, .07, .07, .07, C.bronze);
  f.halo(0, 0, w + .5, d + .5);
}

/** A tram stop flag on a slender post. */
export function tramStop(k: Kit, x: number, z: number) {
  const f = k.frame(x, z, 0, PAVE);
  f.p("round", 0, 0, 0, .045, 1.3, .045, C.iron);
  f.p("disc", 0, 1.14, .03, .28, .02, .28, C.sageDeep, 0, Math.PI / 2);
  f.p("disc", 0, 1.14, .05, .21, .01, .21, C.canvas, 0, Math.PI / 2);
  f.box(0, 1.07, .062, .035, .12, .004, C.sageDeep);
  f.box(0, 1.17, .062, .11, .03, .004, C.sageDeep);
  f.box(0, .55, .03, .2, .3, .02, C.canvas);
  f.box(0, .55, .042, .16, .25, .004, mix(C.canvas, DARK, .15));
  f.halo(0, 0, .3, .3, true);
}

/** Old Town gate tower: a rusticated passage arch, crest, corbels and swallowtail merlons. */
export function gateTower(k: Kit, cx: number, zFront: number) {
  const w = 1.3, d = 1.55, H = 3.15, f = k.frame(cx, zFront - d / 2, 0, PAVE), wall = C.wall.sand;
  f.box(0, 0, 0, w, H, d, wall);
  f.box(0, 0, 0, w + .03, .22, d + .03, C.stoneDeep);
  for (const s of [-1, 1]) for (let i = 0; i < 9; i++) f.box(s * (w / 2 - .04), .25 + i * .32, d / 2 - .04, i % 2 ? .1 : .14, .14, .1, C.stone);
  const g = f.at(0, d / 2);
  g.p("arch", 0, 0, .004, .8, 1.44, .008, C.trim);
  g.p("arch", 0, 0, .008, .64, 1.3, .01, C.reveal);
  g.box(0, 1.3, .02, .1, .15, .045, C.trim);
  g.p("disc", 0, 1.86, .004, .3, .02, .3, C.canvas, 0, Math.PI / 2);
  g.p("disc", 0, 1.86, .024, .2, .01, .2, C.coralDeep, 0, Math.PI / 2);
  for (const y of [2.3, 2.66]) for (const u of [-.32, .32]) g.box(u, y, .004, .06, .2, .012, C.reveal);
  f.box(0, H, 0, w + .14, .1, d + .14, C.stone);
  for (let i = 0; i < 9; i++) g.box(-w / 2 - .02 + i * (w + .04) / 8, H - .12, .03, .05, .12, .06, C.stoneDeep);
  const edge = (x: number, z: number) => {
    f.box(x, H + .1, z, .13, .18, .13, wall);
    for (const s of [-1, 1]) f.box(x + s * .035, H + .28, z, .05, .08, .13, wall);
  };
  for (let i = 0; i < 5; i++) {
    const x = -w / 2 + i * w / 4;
    edge(x, d / 2 + .02);
    edge(x, -d / 2 - .02);
  }
  for (let i = 1; i < 5; i++) {
    const z = d / 2 - i * d / 5;
    edge(w / 2 + .02, z);
    edge(-w / 2 - .02, z);
  }
  f.box(0, H + .1, 0, w - .1, .02, d - .1, C.stoneDeep);
  f.halo(0, 0, w + .6, d + .6);
}
