import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

// The print, the playhead and the browser hooks read frames only: none of them may load routing or a simulator.
vi.mock("../../../../lib/worlds/clean-city/street/map", () => { throw new Error("Street routing loaded"); });
vi.mock("../../../../lib/worlds/clean-city/street/sim", () => { throw new Error("Phase A simulation loaded"); });
vi.mock("../../../../lib/worlds/clean-city/sim", () => { throw new Error("City simulation loaded"); });
vi.mock("../../../../lib/sim", () => { throw new Error("Depot simulation loaded"); });

it("loads and prints the plan, the playhead and the browser hooks with routing and both simulators unavailable", async () => {
  const { default: CityPlan, planCups } = await import("./CityPlan");
  expect(CityPlan).toBeTypeOf("function");
  expect(planCups).toBeTypeOf("function");
  const { createPlayhead } = await import("./playhead");
  expect(createPlayhead).toBeTypeOf("function");
  const { useReducedMotion, usePageVisible } = await import("./client");
  expect(useReducedMotion).toBeTypeOf("function");
  expect(usePageVisible).toBeTypeOf("function");

  const frame = { time: 0, robots: [], cups: [], events: [], handoffs: 0, binned: 0 };
  const opening = { flat: { x: 0, y: 0, zoom: 20 }, size: { width: 800, height: 500 } };
  const html = renderToStaticMarkup(createElement(CityPlan, { frame, view: null, opening, motionMs: 0 }));
  expect(html).toContain('data-layer="cups"');
});
