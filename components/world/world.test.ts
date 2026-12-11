import { describe, expect, it } from "vitest";
import { createSim } from "../../lib/sim";
import { heightAt } from "./relief";
import { canShowThought } from "./visibility";

describe("the physical model", () => {
  it("keeps the water flat and drives continuously up to the hill plateau", () => {
    const { world } = createSim(411);
    const canal = world.tiles.indexOf("canal") % world.size;
    const original = JSON.stringify(world);
    expect(heightAt(world, canal + .5, 4)).toBe(0);
    expect(heightAt(world, canal + 1, 4)).toBe(0);
    expect(heightAt(world, canal + 2, 4)).toBeCloseTo(.23);
    expect(heightAt(world, canal + 3, 4)).toBeCloseTo(.46);
    expect(heightAt(world, canal + 4, 4)).toBeCloseTo(.46);
    expect(JSON.stringify(world)).toBe(original);
  });

  it("shows only recent decisions, caps the count and deduplicates adjacent notes", () => {
    const sim = createSim(411);
    sim.tick = 50;
    sim.robots.forEach((r,i) => {
      r.thought = "Dispatch.";
      r.thoughtTick = 50-i;
      r.pos = { x:i*3, y:3 };
    });
    const visible = (max:number) => sim.robots.filter(r => canShowThought(sim,r,max)).map(r => r.id);
    expect(visible(3)).toEqual([0,1,2]);
    expect(visible(1)).toEqual([0]);
    sim.robots[1].pos = {x:.2,y:3};
    expect(visible(3)).toEqual([0,2]);
    sim.tick = 90;
    expect(visible(3)).toEqual([]);
  });
});
