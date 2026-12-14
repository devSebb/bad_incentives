import { describe, expect, it } from "vitest";
import * as T from "three";
import { RIG } from "./layout";
import { binParts, cupParts, fountainParts, tramParts, sweeperParts, walkerParts } from "./models";

const size = (g: T.BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox!.getSize(new T.Vector3());
};

describe("sweeper models", () => {
  it("are 1.2–1.4 wide across the brushes, with the bumper short of a cup held at the brush", () => {
    for (const name of ["Olive", "Basil"] as const) {
      const p = sweeperParts(name);
      p.body.computeBoundingBox(); p.brush.computeBoundingBox();
      const body = p.body.boundingBox!, brush = p.brush.boundingBox!;
      const width = 2 * Math.max(body.max.x, RIG.brush.x + brush.max.x);
      expect(width, name).toBeGreaterThanOrEqual(1.2);
      expect(width, name).toBeLessThanOrEqual(1.4);
      // A cup lying under the brush sits RIG.reach ahead of the centre: about 0.22 deep, 0.64 long
      // across the nose and under 0.5 high. Nothing of the body may reach into that space.
      const pos = p.body.getAttribute("position");
      let nose = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        if (Math.abs(pos.getX(i)) < 0.34 && pos.getY(i) < 0.5) nose = Math.max(nose, pos.getZ(i));
      }
      expect(nose, name).toBeLessThanOrEqual(RIG.reach - 0.2);
      expect(nose, name).toBeCloseTo(RIG.nose, 2);
      expect(RIG.brush.z + brush.max.z, name).toBeGreaterThan(RIG.reach);
    }
  });
  it("bake each sweeper's static body into one coloured geometry, and tell Olive and Basil apart", () => {
    const olive = sweeperParts("Olive"), basil = sweeperParts("Basil");
    for (const p of [olive, basil]) {
      for (const g of [p.body, p.antenna, p.hopper, p.axle, p.brush, p.pistons]) {
        expect(g.getAttribute("color").count).toBe(g.getAttribute("position").count);
      }
    }
    expect(olive.body.getAttribute("position").count).not.toBe(basil.body.getAttribute("position").count);
    // Olive's big round antenna stands well above Basil's leaf sprout.
    expect(size(olive.antenna).y).toBeGreaterThan(size(basil.antenna).y + 0.2);
    // Shared pieces are built once.
    expect(olive.hopper).toBe(basil.hopper);
    expect(sweeperParts("Olive")).toBe(olive);
  });
  it("has a hopper the size the rig places cups in", () => {
    const s = size(sweeperParts("Olive").hopper);
    expect(s.x).toBeCloseTo(RIG.hopper.w + 0.02, 2);
    expect(s.z).toBeGreaterThanOrEqual(RIG.hopper.d);
  });
});

describe("cups, bins and street life", () => {
  it("makes a takeaway cup about half a unit across", () => {
    const s = size(cupParts().cup);
    expect(s.x).toBeGreaterThan(0.48);
    expect(s.x).toBeLessThan(0.54);
    expect(s.y).toBeCloseTo(0.64, 2);
  });
  it("builds a bin with its mouth on +z and a lid hinged at the back", () => {
    const { body, lid } = binParts();
    body.computeBoundingBox(); lid.computeBoundingBox();
    expect(body.boundingBox!.max.z).toBeGreaterThan(0.35);
    expect(lid.boundingBox!.min.z).toBeLessThan(0.05);
    expect(lid.boundingBox!.max.z).toBeGreaterThan(0.8);
  });
  it("keeps walkers small next to the sweepers and the tram a small car", () => {
    const w = walkerParts();
    const tall = Math.max(...[w.body, w.head, w.hair].map((g) => { g.computeBoundingBox(); return g.boundingBox!.max.y; }));
    expect(tall).toBeLessThan(0.8);
    const tram = size(tramParts().body);
    expect(tram.x).toBeGreaterThan(3);
    expect(tram.x).toBeLessThan(3.6);
    expect(tram.z).toBeLessThan(1.2);
  });
  it("draws the fountain's jets as one merged mesh", () => {
    const { stream } = fountainParts();
    stream.computeBoundingBox();
    expect(stream.boundingBox!.max.y).toBeGreaterThan(1);
    expect(stream.boundingBox!.min.y).toBeLessThan(0.4);
  });
});
