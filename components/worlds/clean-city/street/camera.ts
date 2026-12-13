/**
 * The city map's camera: where it starts, how far it zooms and where panning stops. Plain numbers on the
 * same orthographic angle as `framing.ts`, so the 3D scene and the printed plan share one view and it all
 * tests without WebGL.
 *
 * A position on the screen plane is `x` world units along the camera's right and `y` along its up. A `Look`
 * is what the viewer asked for and survives a resize; `resolveLook` turns it into a `Flat` for one canvas.
 */
import { BACK, CAMERA_DISTANCE, RIGHT, UP, boxCorners, type Box, type Insets, type Vec3, type View } from "./framing";
import { BASE } from "./town/map";

export type Size = { width: number; height: number };
export type Flat = { x: number; y: number; zoom: number };
export type Bounds = { x0: number; x1: number; y0: number; y1: number };
/** `scale` is the zoom relative to the whole-city fit, so it means the same thing on every canvas. */
export type Look = { mode: "street" } | { mode: "city" } | { mode: "free"; x: number; y: number; scale: number };

export const STREET_LOOK: Look = { mode: "street" };
export const CITY_LOOK: Look = { mode: "city" };

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const flatten = (p: Vec3): [number, number] => [dot(RIGHT, p), dot(UP, p)];

export function boundsOf(points: readonly Vec3[]): Bounds {
  const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const p of points) {
    const [x, y] = flatten(p);
    b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
  }
  return b;
}

/**
 * The whole model: the board's corners from its underside up, and the roofs and spires that rise past its
 * far edge. `camera.test.ts` checks every part of the built town against this.
 */
const BOARD = [BASE.x0, BASE.x1].flatMap(x => [BASE.z0, BASE.z1].flatMap(z => [[x, 0, z], [x, -.5, z]] as Vec3[]));
const SKYLINE: readonly Vec3[] = [
  [-14.14, 3.36, -12.44], // highest projected gable above the tramway
  [-12.1, 3.8, -12.4], // Old Town gate
  [-9.95, 6.1, -6], // the campanile
  [-3.8, 3.8, -12.35], // the terrace across the tramway
  [4.8, 3.8, -12.35],
  [11.05, 5.45, -11.6], // the station clock
];
export const TOWN_BOUNDS = boundsOf([...BOARD, ...SKYLINE]);

/** Where the shift happens: the boulevard, both side streets down to the promenade, both stations. */
export const WORK_BOX: Box = { minX: -11, maxX: 11, minZ: -5, maxZ: 10, top: 2.4 };
const WORK = boundsOf(boxCorners(WORK_BOX));

// Leave the entire model above the 46px controls and their 10px bottom offset at fit.
export const MAP_INSETS: Insets = { top: 14, right: 12, bottom: 60, left: 12 };
/** Share of the city's size left as paper round the whole-city fit. */
const CITY_MARGIN = 0.045;
const WORK_MARGIN = 0.04;
/** Closest zoom: about four sweepers across a phone. */
const CLOSE_ZOOM = 64;
/** One press of a zoom button or key. */
export const ZOOM_STEP = 1.4;
const SETTLED = 1e-3;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const free = (size: Size, insets = MAP_INSETS) => ({
  w: Math.max(1, size.width - insets.left - insets.right),
  h: Math.max(1, size.height - insets.top - insets.bottom),
});
const fitZoom = (b: Bounds, size: Size, margin: number) => {
  const { w, h } = free(size), pad = 1 + 2 * margin;
  return Math.max(0.01, Math.min(w / ((b.x1 - b.x0) * pad), h / ((b.y1 - b.y0) * pad)));
};
/** The canvas centre that puts (x, y) in the middle of the area inside the insets. */
const centred = (x: number, y: number, zoom: number): Flat => ({
  x: x - (MAP_INSETS.left - MAP_INSETS.right) / 2 / zoom,
  y: y - (MAP_INSETS.bottom - MAP_INSETS.top) / 2 / zoom,
  zoom,
});

/** The whole town, as large as it goes. Also the furthest zoom out. */
export function cityFlat(size: Size): Flat {
  const b = TOWN_BOUNDS;
  return centred((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, fitZoom(b, size, CITY_MARGIN));
}

/**
 * At 09:00 Thyme and Fennel span −15.7 to +13.9 across the screen plane, including their brushes.
 * Fit that row even on a phone; on larger screens leave extra paper on the left for the hero fade.
 * Show the skyline when it fits without putting the south crossing under the controls.
 */
export function streetFlat(size: Size): Flat {
  const wide = clamp((size.width - 460) / 180, 0, 1);
  const zoom = Math.max(0.01, Math.min(size.width / (30.4 + wide * 2.5), fitZoom(WORK, size, WORK_MARGIN)));
  const sky = TOWN_BOUNDS.y1 + 0.3 - size.height / (2 * zoom);
  const south = (size.height / 2 - MAP_INSETS.bottom) / zoom - (7 - wide);
  return boundCentre({ x: -0.92 - wide * 0.78, y: Math.min(south, Math.max(0, sky)), zoom }, size);
}

export const maxZoom = (size: Size) => Math.max(CLOSE_ZOOM, streetFlat(size).zoom * 1.5);

/** Keep a view on the town: centred along an axis the town fits in, otherwise never past its edge. */
function boundCentre({ x, y, zoom }: Flat, size: Size): Flat {
  const { w, h } = free(size), offset = centred(0, 0, zoom);
  const axis = (v: number, lo: number, hi: number, half: number) => {
    const pad = (hi - lo) * CITY_MARGIN, a = lo - pad + half, b = hi + pad - half;
    return a >= b ? (lo + hi) / 2 : clamp(v, a, b);
  };
  return centred(
    axis(x - offset.x, TOWN_BOUNDS.x0, TOWN_BOUNDS.x1, w / 2 / zoom),
    axis(y - offset.y, TOWN_BOUNDS.y0, TOWN_BOUNDS.y1, h / 2 / zoom),
    zoom,
  );
}

export function boundFlat(view: Flat, size: Size): Flat {
  return boundCentre({ ...view, zoom: clamp(view.zoom, cityFlat(size).zoom, maxZoom(size)) }, size);
}

export function resolveLook(look: Look, size: Size): Flat {
  if (look.mode === "city") return cityFlat(size);
  if (look.mode === "street") return streetFlat(size);
  return boundFlat({ x: look.x, y: look.y, zoom: look.scale * cityFlat(size).zoom }, size);
}

const freeLook = (view: Flat, size: Size): Look => {
  const bound = boundFlat(view, size), city = cityFlat(size).zoom;
  return bound.zoom <= city * (1 + SETTLED) ? CITY_LOOK : { mode: "free", x: bound.x, y: bound.y, scale: bound.zoom / city };
};

/** Zoom by `factor`, holding still the point `at` px from the canvas centre (y up). */
export function zoomLook(look: Look, size: Size, factor: number, at: readonly [number, number] = [0, 0]): Look {
  const from = resolveLook(look, size), zoom = clamp(from.zoom * factor, cityFlat(size).zoom, maxZoom(size));
  if (Math.abs(zoom / from.zoom - 1) < SETTLED) return look;
  const k = 1 / from.zoom - 1 / zoom;
  return freeLook({ x: from.x + at[0] * k, y: from.y + at[1] * k, zoom }, size);
}

/** Drag the town by (dx, dy) px, y up: the view moves the other way. Returns the same look at an edge. */
export function panLook(look: Look, size: Size, dx: number, dy: number): Look {
  const from = resolveLook(look, size);
  const to = boundFlat({ x: from.x - dx / from.zoom, y: from.y - dy / from.zoom, zoom: from.zoom }, size);
  if (Math.hypot(to.x - from.x, to.y - from.y) * from.zoom < 0.01) return look;
  return freeLook(to, size);
}

export type Reach = { canZoomIn: boolean; canZoomOut: boolean; canPan: boolean; whole: boolean };
/** What the controls can still do from here. */
export function reachOf(look: Look, size: Size): Reach {
  const at = resolveLook(look, size), city = cityFlat(size), whole = at.zoom <= city.zoom * (1 + SETTLED);
  return { canZoomIn: at.zoom < maxZoom(size) * (1 - SETTLED), canZoomOut: !whole, canPan: !whole, whole };
}

/** The same view as a three.js camera placement. */
export function toView({ x, y, zoom }: Flat): View {
  const target: Vec3 = [RIGHT[0] * x + UP[0] * y, RIGHT[1] * x + UP[1] * y, RIGHT[2] * x + UP[2] * y];
  return {
    zoom, target,
    position: [target[0] + BACK[0] * CAMERA_DISTANCE, target[1] + BACK[1] * CAMERA_DISTANCE, target[2] + BACK[2] * CAMERA_DISTANCE],
  };
}

/** Where a world point lands on the canvas, in px from its top left corner. */
export function toCanvas(view: Flat, size: Size, p: Vec3): [number, number] {
  const [x, y] = flatten(p);
  return [size.width / 2 + (x - view.x) * view.zoom, size.height / 2 - (y - view.y) * view.zoom];
}

/**
 * Holds the current look outside React, so a drag moves the camera without rendering the page. `ease` says
 * whether the scene should glide to the new look (a button) or follow it at once (a drag).
 */
export type MapCamera = {
  get: () => Look;
  set: (look: Look, ease: boolean) => void;
  subscribe: (listener: (ease: boolean) => void) => () => void;
};
export function createMapCamera(initial: Look = STREET_LOOK): MapCamera {
  let current = initial;
  const listeners = new Set<(ease: boolean) => void>();
  return {
    get: () => current,
    set(look, ease) {
      if (look === current) return;
      current = look;
      for (const listener of [...listeners]) listener(ease);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Gestures and keys

/** A press only becomes a drag after this many px, so a click never nudges the view. */
export const DRAG_SLOP = 4;
export type GestureStep = { dx: number; dy: number; factor: number; at: [number, number] };
export type Gesture = {
  down: (id: number, x: number, y: number) => void;
  /** Returns what to do to the view, or null while the press is still a click. px from the top left, y down. */
  move: (id: number, x: number, y: number) => GestureStep | null;
  up: (id: number) => void;
  reset: () => void;
  readonly dragging: boolean;
};

/** One pointer drags; two pinch and drag together about their midpoint. Further pointers are ignored. */
export function createGesture(): Gesture {
  const points = new Map<number, { x: number; y: number }>();
  let dragging = false, start: { x: number; y: number } | null = null;
  const measure = () => {
    const [a, b] = [...points.values()];
    return b
      ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.max(12, Math.hypot(a.x - b.x, a.y - b.y)) }
      : { x: a.x, y: a.y, spread: 0 };
  };
  return {
    down(id, x, y) {
      if (points.size >= 2 && !points.has(id)) return;
      points.set(id, { x, y });
      if (points.size === 1) {
        start = { x, y };
        dragging = false;
      } else dragging = true;
    },
    move(id, x, y) {
      if (!points.has(id)) return null;
      if (!dragging) {
        if (!start || Math.hypot(x - start.x, y - start.y) < DRAG_SLOP) return null;
        dragging = true;
      }
      const before = measure();
      points.set(id, { x, y });
      const after = measure();
      return {
        dx: after.x - before.x, dy: after.y - before.y,
        factor: before.spread > 0 && after.spread > 0 ? after.spread / before.spread : 1,
        at: [after.x, after.y],
      };
    },
    up(id) {
      points.delete(id);
      if (points.size === 0) dragging = false;
    },
    reset() {
      points.clear();
      dragging = false;
      start = null;
    },
    get dragging() {
      return dragging;
    },
  };
}

/** Apply a gesture step: the town follows the fingers, and the pinch keeps its midpoint still. */
export function gestureLook(look: Look, size: Size, step: GestureStep): Look {
  if (step.factor === 1) return panLook(look, size, step.dx, -step.dy);
  // Apply both changes before clamping. At whole-city fit a separate pan would be discarded.
  const from = resolveLook(look, size), zoom = clamp(from.zoom * step.factor, cityFlat(size).zoom, maxZoom(size));
  const x = step.at[0] - size.width / 2, y = size.height / 2 - step.at[1];
  return freeLook({
    x: from.x + (x - step.dx) / from.zoom - x / zoom,
    y: from.y + (y + step.dy) / from.zoom - y / zoom,
    zoom,
  }, size);
}

/** Share of the canvas one arrow press moves. */
const KEY_PAN = 0.16;
/**
 * The look a key asks for, or null if the key is not ours. An arrow that cannot move the view any further
 * is not ours either, so the page still scrolls.
 */
export function keyLook(look: Look, size: Size, key: string): Look | null {
  const px = KEY_PAN * Math.min(size.width, size.height);
  const pan = (dx: number, dy: number) => {
    const next = panLook(look, size, dx, dy);
    return next === look ? null : next;
  };
  switch (key) {
    case "ArrowLeft": return pan(px, 0);
    case "ArrowRight": return pan(-px, 0);
    case "ArrowUp": return pan(0, -px);
    case "ArrowDown": return pan(0, px);
    case "+": case "=": return zoomLook(look, size, ZOOM_STEP);
    case "-": case "_": return zoomLook(look, size, 1 / ZOOM_STEP);
    case "0": return reachOf(look, size).whole ? STREET_LOOK : CITY_LOOK;
    default: return null;
  }
}
