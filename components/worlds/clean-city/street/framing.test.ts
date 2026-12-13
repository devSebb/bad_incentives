import { describe, expect, it } from "vitest";
import {
  BACK, CITY_BOX, RIGHT, SCENE_INSETS, STREET_BOX, UP, boxCorners, frameBox, frameView, mixView, toScreen, viewsMatch,
  type Box, type Vec3, type View,
} from "./framing";

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const deg = (r: number) => (r * 180) / Math.PI;

/** Canvas sizes: phone portrait, short landscape beside the rail, tablet, laptop and desktop beside the rail. */
const SIZES: [number, number][] = [[390, 405], [360, 330], [594, 350], [768, 492], [1000, 746], [1130, 846], [1600, 1030]];

function extents(view: View, box: Box) {
  const pts = boxCorners(box).map(c => toScreen(view, c));
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

function expectInside(view: View, box: Box, width: number, height: number) {
  const e = extents(view, box), eps = 1e-6;
  const left = -width / 2 + SCENE_INSETS.left, right = width / 2 - SCENE_INSETS.right;
  const bottom = -height / 2 + SCENE_INSETS.bottom, top = height / 2 - SCENE_INSETS.top;
  expect(e.x0).toBeGreaterThanOrEqual(left - eps);
  expect(e.x1).toBeLessThanOrEqual(right + eps);
  expect(e.y0).toBeGreaterThanOrEqual(bottom - eps);
  expect(e.y1).toBeLessThanOrEqual(top + eps);
  // Centred in the free area, and filling it along the tighter side.
  expect((e.x0 + e.x1) / 2).toBeCloseTo((left + right) / 2, 6);
  expect((e.y0 + e.y1) / 2).toBeCloseTo((bottom + top) / 2, 6);
  expect(Math.max((e.x1 - e.x0) / (right - left), (e.y1 - e.y0) / (top - bottom))).toBeGreaterThan(0.88);
}

describe("street camera", () => {
  it("looks from +x, +y, +z at an isometric elevation between 32° and 38°", () => {
    expect(BACK.every(v => v > 0)).toBe(true);
    const elevation = deg(Math.asin(BACK[1]));
    expect(elevation).toBeGreaterThanOrEqual(32);
    expect(elevation).toBeLessThanOrEqual(38);
    for (const [a, b] of [[RIGHT, UP], [RIGHT, BACK], [UP, BACK]] as const) expect(dot(a, b)).toBeCloseTo(0, 12);
    for (const v of [RIGHT, UP, BACK]) expect(dot(v, v)).toBeCloseTo(1, 12);
  });

  it("puts Café Row on the left of Market Square, and the boulevard's far side up the screen", () => {
    const view = frameView(false, 1000, 746);
    expect(toScreen(view, [-3.5, 0, 0])[0]).toBeLessThan(toScreen(view, [3.5, 0, 0])[0]);
    expect(toScreen(view, [0, 0, -4])[1]).toBeGreaterThan(toScreen(view, [0, 0, 4])[1]);
  });

  it.each(SIZES)("fits both bins, both approaches and the crossing at %i×%i", (width, height) => {
    expectInside(frameView(false, width, height), STREET_BOX, width, height);
  });

  it.each(SIZES)("fits the whole city footprint in the City view at %i×%i", (width, height) => {
    expectInside(frameView(true, width, height), CITY_BOX, width, height);
  });

  it.each(SIZES)("frames the street closer than the city at %i×%i", (width, height) => {
    expect(frameView(false, width, height).zoom).toBeGreaterThan(frameView(true, width, height).zoom * 1.6);
  });

  it("keeps a sweeper legible on a 390px phone (at least 18px across)", () => {
    expect(1.1 * frameView(false, 390, 405).zoom).toBeGreaterThanOrEqual(18);
  });

  it("survives a zero-size canvas", () => {
    const view = frameBox(STREET_BOX, 0, 0);
    expect(Number.isFinite(view.zoom) && view.zoom > 0).toBe(true);
    expect(view.target.every(Number.isFinite)).toBe(true);
  });

  it("eases between views and settles exactly on the goal", () => {
    const from = frameView(false, 1000, 746), to = frameView(true, 1000, 746);
    expect(mixView(from, to, 0).zoom).toBeCloseTo(from.zoom);
    expect(mixView(from, to, 1).zoom).toBeCloseTo(to.zoom);
    const half = mixView(from, to, 0.5);
    expect(half.zoom).toBeCloseTo(Math.sqrt(from.zoom * to.zoom));
    expect(viewsMatch(from, to)).toBe(false);
    expect(viewsMatch(mixView(from, to, 0.9999), to)).toBe(true);
  });
});
