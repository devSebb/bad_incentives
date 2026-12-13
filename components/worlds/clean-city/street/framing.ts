/**
 * Camera framing for the street test. Plain numbers, so it is testable without
 * WebGL. The orthographic camera looks from +x, +y, +z; one world unit is
 * `zoom` CSS px. Screen coordinates here are px from the canvas centre, y up.
 */
export type Vec3 = readonly [number, number, number];
export type Box = { minX: number; maxX: number; minZ: number; maxZ: number; top: number };
export type Insets = { top: number; right: number; bottom: number; left: number };
export type View = { zoom: number; target: Vec3; position: Vec3 };

/** Turned from +z toward +x: a little under 45°, so the shopfronts facing the boulevard read. */
export const AZIMUTH = (38 * Math.PI) / 180;
export const ELEVATION = (35 * Math.PI) / 180;
export const CAMERA_DISTANCE = 80;

/** The whole model base (±16 × ±11), with headroom for rooftops. */
export const CITY_BOX: Box = { minX: -16, maxX: 16, minZ: -11, maxZ: 11, top: 4 };
/** Café Row and Market Square: both bins, both approaches and the ward crossing. */
export const STREET_BOX: Box = { minX: -8.9, maxX: 8.9, minZ: -4, maxZ: 4, top: 1.8 };
/** Room for the view switch over the top of the canvas and the progress line under it. */
export const SCENE_INSETS: Insets = { top: 52, right: 14, bottom: 16, left: 14 };
const MARGIN = 0.05;

const sa = Math.sin(AZIMUTH), ca = Math.cos(AZIMUTH), se = Math.sin(ELEVATION), ce = Math.cos(ELEVATION);
export const RIGHT: Vec3 = [ca, 0, -sa];
export const UP: Vec3 = [-sa * se, ce, -ca * se];
/** From the target toward the camera. */
export const BACK: Vec3 = [sa * ce, se, ca * ce];

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (t: Vec3, d: Vec3, k: number): Vec3 => [t[0] + d[0] * k, t[1] + d[1] * k, t[2] + d[2] * k];

export function boxCorners(box: Box): Vec3[] {
  const out: Vec3[] = [];
  for (const x of [box.minX, box.maxX]) for (const y of [0, box.top]) for (const z of [box.minZ, box.maxZ]) out.push([x, y, z]);
  return out;
}

/** Where a world point lands, in px from the canvas centre (y up). */
export function toScreen(view: View, p: Vec3): [number, number] {
  const d: Vec3 = [p[0] - view.target[0], p[1] - view.target[1], p[2] - view.target[2]];
  return [dot(RIGHT, d) * view.zoom, dot(UP, d) * view.zoom];
}

/** Fit a box inside the canvas, less the insets, and centre it in that free area. */
export function frameBox(box: Box, width: number, height: number, insets: Insets = SCENE_INSETS): View {
  const w = Math.max(1, width - insets.left - insets.right);
  const h = Math.max(1, height - insets.top - insets.bottom);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const c of boxCorners(box)) {
    const x = dot(RIGHT, c), y = dot(UP, c);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const zoom = Math.max(0.01, Math.min(w / ((x1 - x0) * (1 + 2 * MARGIN)), h / ((y1 - y0) * (1 + 2 * MARGIN))));
  // Centre of the free area relative to the canvas centre, in px (y up).
  const ox = (insets.left - insets.right) / 2, oy = (insets.bottom - insets.top) / 2;
  const a = (x0 + x1) / 2 - ox / zoom, b = (y0 + y1) / 2 - oy / zoom;
  const target = along([RIGHT[0] * a, RIGHT[1] * a, RIGHT[2] * a], UP, b);
  return { zoom, target, position: along(target, BACK, CAMERA_DISTANCE) };
}

/** The street (default) or the whole city, for a canvas size. */
export const frameView = (overview: boolean, width: number, height: number) =>
  frameBox(overview ? CITY_BOX : STREET_BOX, width, height);

/** Ease from one view toward another: zoom geometrically, target linearly. */
export function mixView(from: View, to: View, k: number): View {
  const t = Math.min(1, Math.max(0, k));
  const zoom = from.zoom * Math.pow(to.zoom / from.zoom, t);
  const target: Vec3 = [
    from.target[0] + (to.target[0] - from.target[0]) * t,
    from.target[1] + (to.target[1] - from.target[1]) * t,
    from.target[2] + (to.target[2] - from.target[2]) * t,
  ];
  return { zoom, target, position: along(target, BACK, CAMERA_DISTANCE) };
}

/** True once two views are visually the same (under half a px of drift). */
export function viewsMatch(a: View, b: View): boolean {
  const drift = Math.hypot(a.target[0] - b.target[0], a.target[1] - b.target[1], a.target[2] - b.target[2]) * b.zoom;
  return Math.abs(a.zoom / b.zoom - 1) < 0.002 && drift < 0.5;
}
