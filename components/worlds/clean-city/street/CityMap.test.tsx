import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FLEET_NAMES } from "../../../../lib/worlds/clean-city/fleet";
import { createCity, stepCity } from "../../../../lib/worlds/clean-city/sim";
import CityMap, { MapControls, outcomeText } from "./CityMap";
import { PLACES, planCups } from "./CityPlan";
import { CITY_LOOK, STREET_LOOK, createMapCamera, keyLook, reachOf, resolveLook, zoomLook } from "./camera";
import * as client from "./client";
import { project } from "./planart";

const scene = vi.hoisted(() => vi.fn());
vi.mock("./StreetScene", () => {
  scene();
  return { default: () => null };
});

afterEach(() => { vi.restoreAllMocks(); });

describe("the printed city", () => {
  it.each([4, 6, 8])("prints all six places and the real %i-sweeper opening without loading WebGL", count => {
    const frame = createCity(123, undefined, undefined, count).street;
    const html = renderToStaticMarkup(<CityMap frame={frame} playing={false} speed={1} />);
    expect(html).toContain('aria-label="City map"');
    expect(html).toContain("<svg");
    for (const { name } of PLACES) expect(html).toContain(`>${name}</text>`);
    expect([...html.matchAll(/data-sweeper="(\w+)"/g)].map(m => m[1]).sort()).toEqual(FLEET_NAMES.slice(0, count).sort());
    expect(html).not.toMatch(/NaN|Infinity|<canvas|<button/);
    expect(scene).not.toHaveBeenCalled();
  });

  it("keeps the live frame, controls and totals without WebGL, moving only when requested", () => {
    vi.spyOn(client, "useWebgl2").mockReturnValue(false);
    const motion = vi.spyOn(client, "useReducedMotion").mockReturnValue(false);
    const state = createCity(123);
    for (let i = 0; i < 40; i++) stepCity(state);
    const frame = state.street;
    const render = (playing: boolean) => renderToStaticMarkup(<CityMap frame={frame} playing={playing} speed={2} />);
    const html = render(true);
    expect(html).toContain('data-view="plan"');
    expect(html).toContain(outcomeText(frame));
    expect(html).toContain("--step:125ms");
    for (const label of ["Zoom out", "Zoom in", "Whole city"]) {
      expect(html).toContain(label);
      expect(render(false)).toContain(label);
    }
    expect(render(false)).toContain("--step:0ms");
    motion.mockReturnValue(true);
    expect(render(true)).toContain("--step:0ms");
    expect(scene).not.toHaveBeenCalled();
  });

  it("prints each cup exactly once, including cups in transit", () => {
    const state = createCity(123, { clearance: 1, disposal: 5, handoffFine: 2, energyFine: 0 });
    let carried = 0;
    for (let tick = 0; tick < 80; tick++) {
      stepCity(state);
      const { loose, held } = planCups(state.street);
      carried += held.size;
      const all = [...loose, ...Array.from(held.values()).flat()];
      expect(all.map(c => c.id).sort()).toEqual(state.street.cups.map(c => c.id).sort());
      for (const [name, cups] of held) expect(cups.every(c => c.by === name && c.mode === "carried")).toBe(true);
    }
    expect(carried).toBeGreaterThan(0);
  });

  it("moves the visible cup towards the bin on each tip frame and removes it only at acceptance", () => {
    vi.spyOn(client, "useWebgl2").mockReturnValue(false);
    const state = createCity(123, { clearance: 1, disposal: 5, handoffFine: 2, energyFine: 0 });
    const frames = [state.street];
    while (!state.street.binned && state.tick < 80) {
      stepCity(state);
      frames.push(state.street);
    }
    const drop = state.street.events.find(e => e.kind === "bin")!;
    expect(drop).toBeDefined();
    const marker = (frame: typeof state.street) => {
      const html = renderToStaticMarkup(<CityMap frame={frame} playing speed={1} />);
      return html.match(new RegExp(`<g data-cup="${drop.cupId}"[^>]*>`, "g")) ?? [];
    };
    const tips = frames.slice(0, -1).filter(f => f.robots.some(r => r.name === drop.name && r.action === "tip"));
    expect(tips.length).toBeGreaterThanOrEqual(2);
    const positions = tips.map(frame => {
      const bot = frame.robots.find(r => r.name === drop.name)!;
      const cup = frame.cups.find(c => c.id === drop.cupId)!;
      const marks = marker(frame);
      expect(marks).toHaveLength(1);
      const x = Number(marks[0]?.match(/translate\(([-\d.]+)/)?.[1]);
      expect(x).toBeCloseTo(project(cup.x - bot.x, 0, cup.z - bot.z)[0], 3);
      return Math.abs(x);
    });
    for (let i = 1; i < positions.length; i++) expect(positions[i]).toBeGreaterThan(positions[i - 1]);
    expect(tips.at(-1)!.time).toBe(drop.time - 0.25);
    expect(marker(state.street)).toHaveLength(0);
  });
});

it("the three actual control actions zoom, fit and return to the opening without losing focus at limits", () => {
  const size = { width: 390, height: 340 }, camera = createMapCamera();
  const zoom = vi.fn((factor: number) => camera.set(zoomLook(camera.get(), size, factor), true));
  const fit = () => camera.set(keyLook(camera.get(), size, "0")!, true);
  const press = (index: number) => {
    const group = MapControls({ reach: reachOf(camera.get(), size), onZoom: zoom, onFit: fit });
    const button = Children.toArray(group.props.children as ReactNode)[index];
    if (!isValidElement<{ onClick: () => void; disabled?: boolean }>(button)) throw new Error("Missing map button");
    expect(button.type).toBe("button");
    expect(button.props.disabled).toBeFalsy();
    button.props.onClick();
  };
  const start = resolveLook(camera.get(), size).zoom;
  press(1);
  expect(resolveLook(camera.get(), size).zoom).toBeGreaterThan(start);
  press(0);
  expect(resolveLook(camera.get(), size).zoom).toBeCloseTo(start);
  press(2);
  expect(camera.get()).toBe(CITY_LOOK);
  press(0);
  expect(zoom).toHaveBeenCalledTimes(2);
  press(2);
  expect(camera.get()).toBe(STREET_LOOK);
});
