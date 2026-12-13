import { describe, expect, it, vi } from "vitest";
import { createCity } from "../../../../lib/worlds/clean-city/sim";
import { CROSSING } from "../../../../lib/worlds/clean-city/street";
import { toWorld } from "./actors/layout";
import { sweeperParts } from "./actors/models";
import {
  CITY_LOOK, DRAG_SLOP, MAP_INSETS, STREET_LOOK, TOWN_BOUNDS, ZOOM_STEP, boundsOf, cityFlat, createGesture, createMapCamera,
  flatten, gestureLook, keyLook, maxZoom, panLook, reachOf, resolveLook, streetFlat, toCanvas, toView, zoomLook,
  type Flat, type Look, type Size,
} from "./camera";
import { toScreen, type Vec3 } from "./framing";
import { SHAPES, partBounds } from "./town/kit";
import { buildTown } from "./town/layout";
import { BASE, BIN_APPROACHES, BINS, FOUNTAIN, WARD_LINES } from "./town/map";

/** Map boxes on the landing and in the shift: phones, short landscape, tablet, laptop, desktop, a wide hero. */
const SIZES: Size[] = [
  [320, 240], [358, 330], [390, 300], [390, 340], [390, 400], [430, 400], [520, 270], [768, 440], [640, 520], [820, 560], [980, 700], [1100, 520], [1440, 900],
  [883, 655], [896, 603], [1380, 1011], [1540, 974],
].map(([width, height]) => ({ width, height }));
const label = SIZES.map(s => [`${s.width}×${s.height}`, s] as const);

const PHONE: Size = { width: 390, height: 340 }, DESK: Size = { width: 980, height: 700 };
const inside = (view: Flat, size: Size, p: Vec3, slack = 0) => {
  const [x, y] = toCanvas(view, size, p);
  return x >= -slack && x <= size.width + slack && y >= -slack && y <= size.height + slack;
};
const town = buildTown();
/** The real corners of everything built, plus the board itself. */
const built: Vec3[] = SHAPES.flatMap(s => town.parts[s].flatMap(part => {
  const { min, max } = partBounds(part, s);
  return [min[0], max[0]].flatMap(x => [min[1], max[1]].flatMap(y => [min[2], max[2]].map(z => [x, y, z] as Vec3)));
}));

describe("the whole-city fit", () => {
  it("knows the town's real size: no roof, spire or kerb stands outside the bounds it fits", () => {
    const real = boundsOf(built), slack = 0.12;
    expect(real.x0).toBeGreaterThanOrEqual(TOWN_BOUNDS.x0 - slack);
    expect(real.x1).toBeLessThanOrEqual(TOWN_BOUNDS.x1 + slack);
    expect(real.y0).toBeGreaterThanOrEqual(TOWN_BOUNDS.y0 - slack);
    expect(real.y1).toBeLessThanOrEqual(TOWN_BOUNDS.y1 + slack);
    // And it is not padded with empty air either.
    expect(TOWN_BOUNDS.y1 - real.y1).toBeLessThan(1.2);
  });

  it.each(label)("shows every part of the town at %s, filling the canvas one way", (_, size) => {
    const view = cityFlat(size), points = built.map(p => toCanvas(view, size, p));
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const box = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    expect(box.x0).toBeGreaterThanOrEqual(0);
    expect(box.x1).toBeLessThanOrEqual(size.width);
    expect(box.y0).toBeGreaterThanOrEqual(0);
    expect(box.y1).toBeLessThanOrEqual(size.height - 56); // clear of the controls
    const fill = Math.max((box.x1 - box.x0) / (size.width - MAP_INSETS.left - MAP_INSETS.right), (box.y1 - box.y0) / (size.height - MAP_INSETS.top - MAP_INSETS.bottom));
    expect(fill).toBeGreaterThan(0.85);
  });
});

describe("the opening view", () => {
  const opening = createCity(123, undefined, undefined, 8).street;
  // Measure each model's actual on-screen silhouette, not its unprojected cab width.
  const bodies = opening.robots.map(bot => {
    const pos = sweeperParts(bot.name).body.getAttribute("position");
    return boundsOf(Array.from({ length: pos.count }, (_, i): Vec3 => {
      const offset = toWorld(bot.heading, pos.getX(i), pos.getZ(i));
      return [bot.x + offset.x, pos.getY(i), bot.z + offset.z];
    }));
  });
  it.each(label)("shows the ward line, both bins and both approaches at %s", (_, size) => {
    const view = streetFlat(size);
    for (const p of [CROSSING, ...BINS, ...BIN_APPROACHES]) expect(inside(view, size, [p.x, 0.5, p.z]), `${p.x},${p.z}`).toBe(true);
  });

  it.each(label)("keeps a sweeper at least 14 px wide, and the side streets' ward lines and the fountain in view, at %s", (_, size) => {
    const view = streetFlat(size);
    for (const body of bodies) {
      expect((body.x1 - body.x0) * view.zoom).toBeGreaterThanOrEqual(size.width >= 358 && size.height >= 300 ? 18 : 14);
      const left = size.width / 2 + (body.x0 - view.x) * view.zoom;
      expect(left).toBeGreaterThan(size.width >= 640 ? size.width * 0.073 : 0);
      expect(size.width / 2 + (body.x1 - view.x) * view.zoom).toBeLessThan(size.width);
      expect(size.height / 2 - (body.y1 - view.y) * view.zoom).toBeGreaterThan(0);
      expect(size.height / 2 - (body.y0 - view.y) * view.zoom).toBeLessThan(size.height - 56);
    }
    for (const cup of opening.cups) {
      const [x, y] = toCanvas(view, size, [cup.x, 0, cup.z]);
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(size.width);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(size.height - 56);
    }
    if (size.height >= 300) for (const p of [...WARD_LINES, FOUNTAIN]) expect(inside(view, size, [p.x, 0, p.z]), `${p.x},${p.z}`).toBe(true);
  });

  it.each(label)("is closer than the whole city, so there is something to zoom out to, at %s", (_, size) => {
    expect(streetFlat(size).zoom / cityFlat(size).zoom).toBeGreaterThan(1.3);
    expect(reachOf(STREET_LOOK, size)).toEqual({ canZoomIn: true, canZoomOut: true, canPan: true, whole: false });
    expect(reachOf(CITY_LOOK, size)).toEqual({ canZoomIn: true, canZoomOut: false, canPan: false, whole: true });
  });

  it("fills a desktop canvas with the working streets, down to the promenade road", () => {
    const view = streetFlat(DESK);
    for (const [x, z] of [[-11, 0], [11, 0], [-7, 9], [7, 9], [0, -5]]) expect(inside(view, DESK, [x, 0, z])).toBe(true);
  });
});

describe("zooming", () => {
  it("holds the point under the pointer still", () => {
    const at: [number, number] = [140, -90], from = resolveLook(STREET_LOOK, DESK);
    const to = resolveLook(zoomLook(STREET_LOOK, DESK, 1.5, at), DESK);
    expect(to.zoom).toBeCloseTo(from.zoom * 1.5, 6);
    expect(to.x + at[0] / to.zoom).toBeCloseTo(from.x + at[0] / from.zoom, 6);
    expect(to.y + at[1] / to.zoom).toBeCloseTo(from.y + at[1] / from.zoom, 6);
  });

  it.each(label)("stops at the whole city and at a close-up at %s, and says so", (_, size) => {
    let look: Look = STREET_LOOK;
    for (let i = 0; i < 12; i++) look = zoomLook(look, size, 1 / ZOOM_STEP);
    expect(look).toEqual(CITY_LOOK);
    expect(zoomLook(look, size, 1 / ZOOM_STEP)).toBe(look);
    for (let i = 0; i < 14; i++) look = zoomLook(look, size, ZOOM_STEP);
    expect(resolveLook(look, size).zoom).toBeCloseTo(maxZoom(size), 6);
    expect(reachOf(look, size).canZoomIn).toBe(false);
    expect(zoomLook(look, size, ZOOM_STEP)).toBe(look);
  });

  it("reaches the whole city in a few presses on a phone", () => {
    let look: Look = STREET_LOOK, presses = 0;
    while (!reachOf(look, PHONE).whole && presses < 10) {
      look = zoomLook(look, PHONE, 1 / ZOOM_STEP);
      presses++;
    }
    expect(presses).toBeLessThanOrEqual(3);
  });
});

describe("panning", () => {
  it("moves the town with the pointer, pixel for pixel", () => {
    const close = zoomLook(STREET_LOOK, DESK, 1.6), from = resolveLook(close, DESK), to = resolveLook(panLook(close, DESK, 60, -25), DESK);
    const spot: Vec3 = [1, 0, 2], a = toCanvas(from, DESK, spot), b = toCanvas(to, DESK, spot);
    expect(b[0] - a[0]).toBeCloseTo(60, 4);
    expect(b[1] - a[1]).toBeCloseTo(25, 4);
  });

  it.each(label)("never leaves the town behind at %s, however far it is dragged", (_, size) => {
    for (const factor of [1, 1.6, 4]) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]) {
      let look = zoomLook(STREET_LOOK, size, factor);
      for (let i = 0; i < 60; i++) look = panLook(look, size, dx * 200, dy * 200);
      const view = resolveLook(look, size);
      expect(view.x).toBeGreaterThanOrEqual(TOWN_BOUNDS.x0);
      expect(view.x).toBeLessThanOrEqual(TOWN_BOUNDS.x1);
      expect(view.y).toBeGreaterThanOrEqual(TOWN_BOUNDS.y0);
      expect(view.y).toBeLessThanOrEqual(TOWN_BOUNDS.y1);
      // Pushing on at the edge changes nothing at all.
      expect(panLook(look, size, dx * 200, dy * 200)).toBe(look);
    }
  });

  it.each(label)("can bring every corner of the board into view at %s", (_, size) => {
    for (const x of [BASE.x0, BASE.x1]) for (const z of [BASE.z0, BASE.z1]) {
      let look = zoomLook(STREET_LOOK, size, 1.8);
      const [u, v] = flatten([x, 0, z]), at = resolveLook(look, size);
      look = panLook(look, size, (at.x - u) * at.zoom, (at.y - v) * at.zoom);
      expect(inside(resolveLook(look, size), size, [x, 0, z], 1), `${x},${z}`).toBe(true);
    }
  });

  it("does nothing when the whole city already fits", () => {
    expect(panLook(CITY_LOOK, PHONE, 80, 40)).toBe(CITY_LOOK);
  });
});

describe("resizing", () => {
  it("keeps the opening and whole-city views fitted, and a chosen view on the same spot at the same scale", () => {
    const chosen = panLook(zoomLook(STREET_LOOK, DESK, 2), DESK, 120, 40);
    const before = resolveLook(chosen, DESK), after = resolveLook(chosen, PHONE);
    expect(after.zoom / cityFlat(PHONE).zoom).toBeCloseTo(before.zoom / cityFlat(DESK).zoom, 6);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    expect(resolveLook(CITY_LOOK, PHONE)).toEqual(cityFlat(PHONE));
    expect(resolveLook(STREET_LOOK, PHONE)).toEqual(streetFlat(PHONE));
  });

  it("survives a canvas with no size", () => {
    for (const look of [STREET_LOOK, CITY_LOOK, { mode: "free", x: 3, y: 1, scale: 2 } as Look]) {
      const view = resolveLook(look, { width: 0, height: 0 });
      expect([view.x, view.y, view.zoom].every(Number.isFinite)).toBe(true);
      expect(view.zoom).toBeGreaterThan(0);
    }
  });
});

describe("the same view in 3D and in print", () => {
  it("puts a point in the same place through the three.js camera and the flat plan", () => {
    const flat = resolveLook(zoomLook(STREET_LOOK, DESK, 1.3), DESK), view = toView(flat);
    for (const p of [[-7, 0, 3], [0, 1, 6], [11, 5, -11]] as Vec3[]) {
      const [x, y] = toCanvas(flat, DESK, p), [sx, sy] = toScreen(view, p);
      expect(x).toBeCloseTo(DESK.width / 2 + sx, 6);
      expect(y).toBeCloseTo(DESK.height / 2 - sy, 6);
    }
  });
});

describe("fingers and keys", () => {
  it("leaves a click alone until it has moved, then drags", () => {
    const g = createGesture();
    g.down(1, 100, 100);
    expect(g.move(1, 100 + DRAG_SLOP - 1, 100)).toBeNull();
    expect(g.dragging).toBe(false);
    expect(g.move(1, 120, 110)).toMatchObject({ factor: 1 });
    expect(g.dragging).toBe(true);
    expect(g.move(1, 130, 110)).toMatchObject({ dx: 10, dy: 0, factor: 1 });
    g.up(1);
    expect(g.dragging).toBe(false);
    expect(g.move(1, 200, 200)).toBeNull();
  });

  it("pinches about the midpoint, ignores a third finger, and goes back to one", () => {
    const g = createGesture();
    g.down(1, 100, 100);
    g.down(2, 200, 100);
    g.down(3, 300, 300);
    expect(g.move(3, 310, 300)).toBeNull();
    const step = g.move(2, 300, 100)!;
    expect(step.factor).toBeCloseTo(2);
    expect(step.at).toEqual([200, 100]);
    g.up(2);
    expect(g.move(1, 104, 100)).toMatchObject({ dx: 4, factor: 1 });
  });

  it("zooms the town under a pinch and keeps its midpoint still", () => {
    const step = { dx: 0, dy: 0, factor: 1.5, at: [300, 200] as [number, number] };
    const from = resolveLook(STREET_LOOK, DESK), to = resolveLook(gestureLook(STREET_LOOK, DESK, step), DESK);
    const px = 300 - DESK.width / 2, py = DESK.height / 2 - 200;
    expect(to.zoom).toBeCloseTo(from.zoom * 1.5);
    expect(to.x + px / to.zoom).toBeCloseTo(from.x + px / from.zoom, 6);
    expect(to.y + py / to.zoom).toBeCloseTo(from.y + py / from.zoom, 6);
  });

  it("follows both fingers when spreading from the whole-city fit", () => {
    const step = { dx: 22, dy: -15, factor: 2, at: [217, 155] as [number, number] };
    const from = cityFlat(PHONE), to = resolveLook(gestureLook(CITY_LOOK, PHONE, step), PHONE);
    expect((from.x - to.x) * to.zoom).toBeCloseTo(step.dx);
    expect((to.y - from.y) * to.zoom).toBeCloseTo(step.dy);
  });

  it("pans with arrows towards the arrow, zooms with + and −, and toggles the fit with 0", () => {
    const close = zoomLook(STREET_LOOK, DESK, 1.6), at = resolveLook(close, DESK);
    expect(resolveLook(keyLook(close, DESK, "ArrowRight")!, DESK).x).toBeGreaterThan(at.x);
    expect(resolveLook(keyLook(close, DESK, "ArrowLeft")!, DESK).x).toBeLessThan(at.x);
    expect(resolveLook(keyLook(close, DESK, "ArrowUp")!, DESK).y).toBeGreaterThan(at.y);
    expect(resolveLook(keyLook(close, DESK, "ArrowDown")!, DESK).y).toBeLessThan(at.y);
    expect(resolveLook(keyLook(close, DESK, "+")!, DESK).zoom).toBeGreaterThan(at.zoom);
    expect(resolveLook(keyLook(close, DESK, "-")!, DESK).zoom).toBeLessThan(at.zoom);
    expect(keyLook(close, DESK, "0")).toBe(CITY_LOOK);
    expect(keyLook(CITY_LOOK, DESK, "0")).toBe(STREET_LOOK);
  });

  it("leaves the page its keys: arrows with nowhere to go, Tab, Space and Page Down", () => {
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) expect(keyLook(CITY_LOOK, PHONE, key)).toBeNull();
    for (const key of ["Tab", " ", "PageDown", "Enter", "Escape", "a"]) expect(keyLook(STREET_LOOK, PHONE, key)).toBeNull();
    let look: Look = zoomLook(STREET_LOOK, DESK, 2), next = keyLook(look, DESK, "ArrowDown");
    for (let i = 0; next && i < 50; i++) {
      look = next;
      next = keyLook(look, DESK, "ArrowDown");
    }
    expect(next).toBeNull();
  });
});

describe("the camera store", () => {
  it("tells its listeners how to get there, once per change, and forgets them", () => {
    const camera = createMapCamera(), heard = vi.fn(), stop = camera.subscribe(heard);
    camera.set(CITY_LOOK, true);
    camera.set(CITY_LOOK, true);
    expect(heard.mock.calls).toEqual([[true]]);
    expect(camera.get()).toBe(CITY_LOOK);
    stop();
    camera.set(STREET_LOOK, false);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
