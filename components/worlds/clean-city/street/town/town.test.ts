import * as T from "three";
import { describe, expect, it } from "vitest";
import { BACK } from "../framing";
import { NO_SHADOW, ROUND, SHAPES, geometryFor, partBounds, slabGeometry, type Part, type Shape, type V3 } from "./kit";
import { BLOCKS, outline } from "./ground";
import { buildTown } from "./layout";
import {
  BASE, BIN_APPROACHES, BIN_CLEAR, BINS, CORE, CROSS_STREETS, FOUNTAIN, RAIL_HALF_GAUGE, ROAD_HALF, ROADS_X, ROADS_Z,
  TRAM_Z, WALK_HALF, WALKS,
} from "./map";
import { C } from "./palette";

const town = buildTown();
type Placed = { shape: Shape; part: Part; min: V3; max: V3 };
const placed: Placed[] = SHAPES.flatMap(shape => town.parts[shape].map(part => ({ shape, part, ...partBounds(part, shape) })));
/** Paving, lawns, decks and paint: nothing at or below this height can hide or block anything. */
const GROUND = .09;
const standing = placed.filter(p => p.max[1] > GROUND);
const where = (p: Placed) => `${p.shape} ${p.part.color} at (${p.part.at.map(v => v.toFixed(2)).join(", ")})`;

/** Horizontal overlap of a part's footprint with an axis-aligned rectangle. */
const overlaps = (p: Placed, x0: number, x1: number, z0: number, z1: number) =>
  p.max[0] > x0 && p.min[0] < x1 && p.max[2] > z0 && p.min[2] < z1;

/** Distance in plan from a point to a part's footprint. */
const planDistance = (p: Placed, x: number, z: number) =>
  Math.hypot(Math.max(p.min[0] - x, 0, x - p.max[0]), Math.max(p.min[2] - z, 0, z - p.max[2]));

/** Plan outline points of a part, for checks against round edges: a circle for upright round shapes. */
function corners({ shape, part }: Placed): [number, number][] {
  const { at, size, spin, pitch, tilt } = part;
  if (ROUND.has(shape) && pitch === 0 && tilt === 0) {
    const r = Math.max(size[0], size[2]) / 2;
    return Array.from({ length: 16 }, (_, i) => [at[0] + r * Math.cos(i * Math.PI / 8), at[2] + r * Math.sin(i * Math.PI / 8)]);
  }
  const o = new T.Object3D();
  o.position.set(...at); o.scale.set(...size); o.rotation.set(pitch, spin, tilt, "YXZ"); o.updateMatrix();
  const out: [number, number][] = [];
  for (const x of [-.5, .5]) for (const y of [0, 1]) for (const z of [-.5, .5]) {
    const v = new T.Vector3(x, y, z).applyMatrix4(o.matrix);
    out.push([v.x, v.z]);
  }
  return out;
}

describe("street town layout", () => {
  it("builds every primitive inside its unit cell, standing on its base", () => {
    for (const s of SHAPES) {
      const g = geometryFor(s);
      g.computeBoundingBox();
      const { min, max } = g.boundingBox!;
      expect(g.getAttribute("position").count, s).toBeGreaterThan(0);
      expect(min.y, s).toBeCloseTo(0, 6);
      expect(max.y, s).toBeCloseTo(1, 6);
      for (const v of [min.x, min.z]) expect(v, s).toBeGreaterThanOrEqual(-.5 - 1e-6);
      for (const v of [max.x, max.z]) expect(v, s).toBeLessThanOrEqual(.5 + 1e-6);
    }
  });

  it("lays out the same town every time", () => {
    const again = buildTown();
    for (const s of SHAPES) expect(again.parts[s]).toEqual(town.parts[s]);
    expect(again.halos).toEqual(town.halos);
    expect(again.slabs).toEqual(town.slabs);
  });

  it("keeps every part finite, inside the board and below the spire", () => {
    const bad = placed.filter(({ part, min, max }) =>
      [...part.at, ...part.size, part.spin, part.pitch, part.tilt].some(v => !Number.isFinite(v)) ||
      part.size.some(v => v <= 0) || !/^#[0-9a-f]{6}$/.test(part.color) ||
      min[0] < BASE.x0 - .05 || max[0] > BASE.x1 + .05 || min[2] < BASE.z0 - .05 || max[2] > BASE.z1 + .05 ||
      min[1] < -.55 || max[1] > 6.5);
    expect(bad.map(where)).toEqual([]);
    // the rounded board corners
    const r = BASE.r, cx = [BASE.x0 + r, BASE.x1 - r], cz = [BASE.z0 + r, BASE.z1 - r];
    const outside = placed.filter(p => corners(p).some(([x, z]) => {
      const qx = x < cx[0] ? cx[0] : x > cx[1] ? cx[1] : x, qz = z < cz[0] ? cz[0] : z > cz[1] ? cz[1] : z;
      return Math.hypot(x - qx, z - qz) > r + .05;
    }));
    expect(outside.map(where)).toEqual([]);
  });

  it("is dense and varied but stays within an instancing budget", () => {
    const counts = Object.fromEntries(SHAPES.map(s => [s, town.parts[s].length]));
    const total = placed.length;
    expect(total).toBeGreaterThan(6000);
    expect(total).toBeLessThan(20000);
    for (const s of SHAPES) expect(counts[s], s).toBeGreaterThan(0);
    expect(town.halos.length).toBeLessThan(1000);
    expect(new Set(placed.map(p => p.part.color)).size).toBeGreaterThan(60);
    // distinctive silhouettes, not a box skyline
    expect(counts.gable + counts.hip).toBeGreaterThan(40);
    expect(counts.arch).toBeGreaterThan(60);
    expect(counts.cypress).toBeGreaterThan(30);
  });

  it("builds one ground mesh with rounded kerbs and gardens cut round the roundabout", () => {
    const g = slabGeometry(town.slabs);
    const pos = g.getAttribute("position"), col = g.getAttribute("color");
    expect(pos.count).toBe(col.count);
    expect(pos.count % 3).toBe(0);
    expect(pos.count).toBeLessThan(250_000);
    g.computeBoundingBox();
    const box = g.boundingBox!;
    expect(box.min.x).toBeGreaterThanOrEqual(BASE.x0 - 1e-6);
    expect(box.max.x).toBeLessThanOrEqual(BASE.x1 + 1e-6);
    expect(box.min.y).toBeCloseTo(-.5, 6);
    expect(box.max.y).toBeLessThan(.12);
    g.dispose();
    expect(BLOCKS).toHaveLength(14);
    const carved = BLOCKS.filter(b => b.carved);
    expect(carved).toHaveLength(2);
    for (const b of carved) {
      const nearest = Math.min(...outline(b).map(([x, z]) => Math.hypot(x - FOUNTAIN.x, z - FOUNTAIN.z)));
      expect(nearest).toBeGreaterThanOrEqual(FOUNTAIN.ring - 1e-6);
    }
    expect(town.slabs.every(s => s.y1 > s.y0 && s.y1 <= .12 && s.pts.length >= 3)).toBe(true);
  });
});

describe("street town keeps the actors' space", () => {
  it("leaves both bin sites clear", () => {
    for (const b of BINS) {
      const near = standing.filter(p => planDistance(p, b.x, b.z) < BIN_CLEAR);
      expect(near.map(where), `bin at ${b.x}`).toEqual([]);
    }
  });

  it("keeps the pedestrian walks free of furniture", () => {
    for (const w of WALKS) {
      const hits = standing.filter(p => overlaps(p, w.x0, w.x1, w.z - WALK_HALF, w.z + WALK_HALF));
      expect(hits.map(where), `walk at z ${w.z}`).toEqual([]);
    }
  });

  it("puts nothing on a carriageway but paint, rails and the fountain island", () => {
    const e = .01, roadTop = .03;
    const tall = placed.filter(p => p.max[1] > roadTop);
    const onRoad = tall.filter(p =>
      ROADS_Z.some(z => overlaps(p, BASE.x0, BASE.x1, z - ROAD_HALF + e, z + ROAD_HALF - e)) ||
      ROADS_X.some(x => overlaps(p, x - ROAD_HALF + e, x + ROAD_HALF - e, CROSS_STREETS[0], CROSS_STREETS[1])));
    const island = (p: Placed) => corners(p).every(([x, z]) => Math.hypot(x - FOUNTAIN.x, z - FOUNTAIN.z) <= FOUNTAIN.island + e);
    expect(onRoad.filter(p => !island(p)).map(where)).toEqual([]);
    const ring = tall.filter(p => !island(p) && corners(p).some(([x, z]) => {
      const r = Math.hypot(x - FOUNTAIN.x, z - FOUNTAIN.z);
      return r > FOUNTAIN.island + e && r < FOUNTAIN.ring - e;
    }));
    expect(ring.map(where)).toEqual([]);
  });

  it("keeps the working centre low: facade relief and café parasols stop short of the boulevard", () => {
    const inCore = standing.filter(p => overlaps(p, CORE.x0, CORE.x1, CORE.z0, CORE.z1));
    expect(inCore.filter(p => p.max[1] > 1.15 && p.max[2] > -2.65).map(where)).toEqual([]);
    expect(inCore.filter(p => p.max[1] > .5 && p.max[2] > -1.75).map(where)).toEqual([]);
  });

  it("reserves the tramway with a street-running track", () => {
    const rails = town.parts.box.filter(p => p.color === C.rail);
    expect(rails.map(p => p.at[2]).sort((a, b) => a - b)).toEqual([TRAM_Z - RAIL_HALF_GAUGE, TRAM_Z + RAIL_HALF_GAUGE]);
    for (const r of rails) expect(r.size[0]).toBeGreaterThan(BASE.x1 - BASE.x0 - .1);
  });

  it("paints the ward crossing teal and cream on x = 0 across the boulevard, with no coloured floor", () => {
    const ward = town.parts.paint.filter(p => p.color === C.wardTeal || p.color === C.wardCream);
    expect(ward.filter(p => p.color === C.wardTeal).length).toBeGreaterThanOrEqual(5);
    expect(ward.filter(p => p.color === C.wardCream).length).toBeGreaterThanOrEqual(5);
    for (const p of ward) {
      const { min, max } = partBounds(p);
      expect(Math.max(Math.abs(min[0]), Math.abs(max[0]))).toBeLessThanOrEqual(.15);
      expect(min[2]).toBeGreaterThanOrEqual(ROADS_Z[1] - ROAD_HALF - 1e-9);
      expect(max[2]).toBeLessThanOrEqual(ROADS_Z[1] + ROAD_HALF + 1e-9);
      expect(p.size[0] * p.size[2]).toBeLessThan(.3);
    }
    expect(town.slabs.some(s => s.color === C.wardTeal)).toBe(false);
  });

  it("builds the fountain the actors aim at: water top 0.35 and nozzle top 1.0 at (0, 6)", () => {
    expect(town.marks.fountain).toEqual({ x: 0, z: 6, water: .35, jet: 1 });
    const at = (p: Placed) => Math.hypot(p.part.at[0] - FOUNTAIN.x, p.part.at[2] - FOUNTAIN.z) < 1e-9;
    const water = placed.filter(p => at(p) && p.part.color === C.water);
    expect(water.some(p => Math.abs(p.max[1] - FOUNTAIN.water) < 1e-9 && p.part.size[0] > 2)).toBe(true);
    const nozzle = placed.filter(p => at(p) && p.shape === "round" && p.part.color === C.bronze);
    expect(nozzle).toHaveLength(1);
    expect(nozzle[0].max[1]).toBeCloseTo(FOUNTAIN.jet, 9);
    // open air above the basin for the jets and spray
    const above = standing.filter(p => planDistance(p, FOUNTAIN.x, FOUNTAIN.z) < 1.5 && p.max[1] > FOUNTAIN.jet + 1e-9);
    expect(above.map(where)).toEqual([]);
  });

  it("keeps landmarks where the map puts them", () => {
    const { clock, campanile } = town.marks;
    expect(clock.z).toBeLessThan(ROADS_Z[0] - ROAD_HALF);
    expect(clock.x).toBeGreaterThan(7);
    expect(clock.y).toBeGreaterThan(2.5);
    expect(campanile.x).toBeLessThan(-7);
    expect(campanile.z).toBeLessThan(0);
    expect(campanile.top).toBeGreaterThan(5.5);
    expect(Math.max(...placed.map(p => p.max[1]))).toBeCloseTo(campanile.top, 1);
  });
});

describe("street town sightlines", () => {
  // Orthographic views from +x, +y, +z at azimuth 45°. 30° is lower (more occlusion) than the Depot's ~33°.
  // The last view is the street camera itself (framing.ts: azimuth 38°, altitude 35°).
  const views = [
    ...[30, 36].map(e => new T.Vector3(1, Math.tan(e * Math.PI / 180) * Math.SQRT2, 1).normalize()),
    new T.Vector3(...BACK),
  ];
  /** Slender posts (lamps, poles, pickets) cannot hide a sweeper or a person. */
  const occluders = standing.filter(p => !NO_SHADOW.has(p.shape) && (p.max[0] - p.min[0] > .08 || p.max[2] - p.min[2] > .08));
  const material = new T.MeshBasicMaterial({ side: T.DoubleSide });
  const meshes = new Map<Part, T.Mesh>();
  const meshOf = ({ shape, part }: Placed) => {
    let m = meshes.get(part);
    if (!m) {
      m = new T.Mesh(geometryFor(shape), material);
      m.position.set(...part.at); m.scale.set(...part.size); m.rotation.set(part.pitch, part.spin, part.tilt, "YXZ");
      m.updateMatrixWorld(true);
      meshes.set(part, m);
    }
    return m;
  };
  const crossesBox = (o: V3, d: T.Vector3, { min, max }: Placed) => {
    let t0 = 1e-4, t1 = 80;
    const dv = [d.x, d.y, d.z];
    for (let i = 0; i < 3; i++) {
      if (Math.abs(dv[i]) < 1e-12) { if (o[i] < min[i] || o[i] > max[i]) return false; continue; }
      let a = (min[i] - o[i]) / dv[i], b = (max[i] - o[i]) / dv[i];
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a); t1 = Math.min(t1, b);
      if (t0 > t1) return false;
    }
    return true;
  };
  const blockers = (target: V3) => views.flatMap(d => {
    const ray = new T.Raycaster(new T.Vector3(...target), d, 1e-3, 80);
    return occluders.filter(p => crossesBox(target, d, p) && ray.intersectObject(meshOf(p), false).length > 0).map(where);
  });
  const check = (targets: V3[]) => {
    const hidden = targets.map(t => ({ t, by: blockers(t) })).filter(h => h.by.length);
    expect(hidden.map(h => `${h.t.map(v => v.toFixed(2)).join(",")} ← ${h.by[0]}`)).toEqual([]);
  };
  const range = (a: number, b: number, step: number) => Array.from({ length: Math.floor((b - a) / step + 1e-9) + 1 }, (_, i) => a + i * step);

  it("sees the whole working boulevard and the ward crossing", () => {
    const t: V3[] = [];
    for (const x of range(CORE.x0, CORE.x1, .5)) for (const z of [-1, -.5, 0, .5, 1]) for (const y of [.02, .6]) t.push([x, y, z]);
    for (const z of range(-ROAD_HALF, ROAD_HALF, .275)) t.push([0, .01, z]);
    check(t);
  });

  it("sees the pedestrian walks, the bins and their approaches", () => {
    const t: V3[] = [];
    for (const w of WALKS) for (const x of range(w.x0, w.x1, .5)) for (const y of [.1, .6]) t.push([x, y, w.z]);
    for (const b of BINS) for (const y of [.1, .5, .9]) t.push([b.x, y, b.z]);
    for (const a of BIN_APPROACHES) for (const y of [.02, .5]) t.push([a.x, y, a.z]);
    check(t);
  });

  it("sees the fountain's water and jet origin", () => {
    check([[FOUNTAIN.x, FOUNTAIN.jet + .02, FOUNTAIN.z], [FOUNTAIN.x, FOUNTAIN.jet + .6, FOUNTAIN.z], [FOUNTAIN.x, FOUNTAIN.water + .01, FOUNTAIN.z + .85]]);
  });
});

describe("street town palette", () => {
  const hsl = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    if (!d) return { h: 0, s: 0, l };
    const s = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? 60 * (((g - b) / d) % 6) : max === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
    return { h: (h + 360) % 360, s, l };
  };

  it("stays out of the robots' mint and yellow and the cups' cobalt", () => {
    const colors = new Set([...placed.map(p => p.part.color), ...town.slabs.map(s => s.color)]);
    const clash = [...colors].filter(c => {
      const { h, s, l } = hsl(c);
      const cobalt = h >= 205 && h <= 250 && s > .35;
      const mint = h >= 135 && h <= 175 && s > .3 && l > .55;
      const yellow = h >= 45 && h <= 65 && s > .7 && l > .5;
      return cobalt || mint || yellow;
    });
    expect(clash).toEqual([]);
  });
});
