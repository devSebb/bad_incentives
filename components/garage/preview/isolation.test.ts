import { expect, it, vi } from "vitest";

// Exercise the actual lazy entry and its transitive imports, not just the top-level preview.
vi.mock("../../../lib/worlds/clean-city/street/sim", () => { throw new Error("Phase A simulation loaded"); });
vi.mock("../../../lib/worlds/clean-city/street/map", () => { throw new Error("Street routing loaded"); });
vi.mock("../../../lib/worlds/clean-city/sim", () => { throw new Error("City simulation loaded"); });
vi.mock("../../../lib/sim", () => { throw new Error("Depot simulation loaded"); });

it("loads the City preview and its rig with both simulators unavailable", async () => {
  const { default: City } = await import("./City");
  expect(City).toBeTypeOf("function");
  const { RIG } = await import("../../worlds/clean-city/street/actors/layout");
  expect(RIG.reach).toBe(.75);
});
