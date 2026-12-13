// Geometry and materials for the street actors. Static pieces of each model are baked into one
// vertex-coloured geometry, so a sweeper's chassis, cab, bumpers and trim cost a single draw call.
// Static pieces are built lazily on first use and cached for the page's lifetime (like the Depot fleet).
import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Kit, materialOwners } from "../../../../world/kit";
import { finishes, plate } from "../../../../world/Livery";
import type { Paint } from "../../../../../lib/garage";
import { FOUNTAIN, fountainPoint, RIG, TAU, type Name } from "./layout";
import { LOOKS } from "./looks";
export { Kit } from "../../../../world/kit";

type V3 = readonly [number, number, number];
const ZERO: V3 = [0, 0, 0], ONE: V3 = [1, 1, 1];

const cache = new Map<string, unknown>();
function once<V>(key: string, make: () => V): V {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key) as V;
}

// ---------------------------------------------------------------------------------------------
// Palette (each sweeper's own colours are in looks.ts)

const MINT = "#9ee5c5", MINT_SHADE = "#86d6b5", GRAPHITE = "#39454a", RUBBER = "#262c2f";
const CREAM = "#fff6e2", CORAL = "#ff6b45", CORAL_DEEP = "#c9462b", CORAL_RIM = "#ffb592", STEEL = "#b8c3c5";
export const CUP_WHITE = "#f8f6f0", COBALT = "#2446c8";
export const AMBER = "#ffb02e", MARKER = "#ef8a3c";

const LEAF = "#a5e470";

// ---------------------------------------------------------------------------------------------
// Sweepers (front +z)

export const CAB = { y: 1.06, z: 0.14, w: 0.98, h: 0.46, d: 0.6 } as const;
/** The main body block: from the rear deck to just behind the front bumper. */
const HULL = { z: -0.09, d: 1.08 } as const;

/** Top of the cab roof. */
const ROOF = CAB.y + CAB.h / 2;
type Painter = (k: Kit, accent: string, dark: string) => void;

/** A belt all round the hull, `h` tall and centred at `y`. */
const belt = (k: Kit, color: string, y: number, h: number) =>
  k.box(1.172, h, HULL.d + 0.012, Math.min(0.05, h / 2), color, [0, y, HULL.z]);
/** A flat cap over the cab roof, `over` wider than it on each side. */
const cap = (k: Kit, color: string, over = 0.01, h = 0.07) =>
  k.box(CAB.w + 2 * over, h, CAB.d + 2 * over, Math.min(0.03, h / 2), color, [0, ROOF + 0.01, CAB.z]);
/** A round badge on each flank. */
const badge = (k: Kit, color: string, r = 0.1) => {
  for (const s of [-1, 1]) k.cyl(r, r, 0.02, color, [s * 0.59, 0.52, -0.1], [0, 0, Math.PI / 2], 20);
};

/**
 * Each sweeper's fixed roof and flank trim. The hopper lifts and tips forward over the cab, with the cup
 * leaving along the centre line, so nothing on that line stands above y 1.5 (checked in models.test.ts).
 */
const ROOFS: Record<Name, Painter> = {
  // Saffron belt-line all round, twin roof stripes and a round sun badge with an olive.
  Olive(k, accent) {
    belt(k, accent, 0.67, 0.07);
    badge(k, accent);
    for (const s of [-1, 1]) {
      k.box(0.1, 0.012, 0.28, 0.004, accent, [s * 0.17, ROOF + 0.002, CAB.z]);
      k.ball(0.04, "#56702a", [s * 0.602, 0.52, -0.1], [0.4, 1.15, 0.85]);
    }
  },
  // Dark teal skirt, a teal cap with a forward brim over the eyes, and a leaf on each flank.
  Basil(k, accent) {
    belt(k, accent, 0.43, 0.13);
    cap(k, accent);
    k.box(0.86, 0.035, 0.17, 0.015, accent, [0, ROOF, CAB.z + CAB.d / 2 + 0.06]);
    for (const s of [-1, 1]) {
      k.ball(1, LEAF, [s * 0.585, 0.6, -0.1], [0.02, 0.075, 0.14], [0.55, 0, 0]);
      k.box(0.012, 0.008, 0.2, 0, accent, [s * 0.598, 0.6, -0.1], [0.55, 0, 0]);
    }
  },
  // A peppermint dome: eight pink and white wedges round a button.
  Mint(k, accent, dark) {
    belt(k, accent, 0.67, 0.1);
    badge(k, "#ffffff", 0.11);
    badge(k, accent, 0.07);
    k.cyl(0.29, 0.3, 0.05, dark, [0, ROOF + 0.015, CAB.z], ZERO, 32);
    for (let i = 0; i < 8; i++) {
      const wedge = new T.SphereGeometry(0.28, 5, 6, i * TAU / 8, TAU / 8, 0, Math.PI / 2);
      k.add(wedge, i % 2 ? "#fffafc" : accent, [0, ROOF + 0.035, CAB.z], ZERO, [1, 0.5, 1]);
    }
    k.ball(0.05, dark, [0, ROOF + 0.17, CAB.z], [1, 0.5, 1]);
  },
  // Stepped terraces, like a planter, with a purple skirt.
  Sage(k, accent, dark) {
    belt(k, accent, 0.43, 0.13);
    cap(k, accent, 0.01, 0.06);
    k.box(0.74, 0.06, 0.42, 0.02, dark, [0, ROOF + 0.06, CAB.z]);
    k.box(0.5, 0.06, 0.26, 0.02, accent, [0, ROOF + 0.11, CAB.z]);
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
      k.box(0.014, 0.16 - i * 0.03, 0.05, 0.005, accent, [s * 0.586, 0.63, -0.26 + i * 0.16]);
    }
  },
  // A pitched, house-like roof in sky blue with a white ridge.
  Fennel(k, accent, dark) {
    belt(k, accent, 0.67, 0.12);
    const run = CAB.w / 2 + 0.05, rise = 0.17, slope = Math.atan2(rise, run), long = Math.hypot(rise, run);
    for (const s of [-1, 1]) {
      k.box(long, 0.04, CAB.d + 0.12, 0.01, accent, [s * run / 2, ROOF + rise / 2 + 0.005, CAB.z], [0, 0, -s * slope]);
      k.box(0.03, 0.05, CAB.d + 0.13, 0.01, dark, [s * run, ROOF, CAB.z]);
    }
    k.box(0.09, 0.03, CAB.d + 0.14, 0.012, "#ffffff", [0, ROOF + rise + 0.015, CAB.z]);
    for (const z of [CAB.z - CAB.d / 2 + 0.02, CAB.z + CAB.d / 2 - 0.02]) {
      const gable = new T.CylinderGeometry(0.58, 0.58, 0.02, 3);
      k.add(gable, "#e9f7ff", [0, ROOF + 0.055, z], [Math.PI / 2, Math.PI, 0], [0.86, 1, 0.19]);
    }
    badge(k, "#e9f7ff");
    badge(k, accent, 0.055);
  },
  // An alarm clock lying back on the roof, its face to the sky, reading ten past ten.
  Thyme(k, accent, dark) {
    belt(k, accent, 0.5, 0.2);
    belt(k, "#f3dcb2", 0.64, 0.05);
    const at = (x: number, y: number, z: number): V3 => [x, ROOF + y, CAB.z + z];
    k.cyl(0.29, 0.31, 0.1, accent, at(0, 0.05, 0.01), ZERO, 32);
    k.cyl(0.245, 0.245, 0.012, "#fff8e4", at(0, 0.104, 0.01), ZERO, 32);
    for (let i = 0; i < 12; i++) {
      const a = i * TAU / 12;
      k.box(0.022, 0.01, i % 3 ? 0.03 : 0.055, 0, dark, at(Math.sin(a) * 0.2, 0.113, 0.01 + Math.cos(a) * 0.2), [0, a, 0]);
    }
    k.box(0.034, 0.012, 0.15, 0, dark, at(-0.06, 0.118, 0.045), [0, -TAU / 6, 0]);
    k.box(0.026, 0.012, 0.19, 0, "#c9402a", at(0.07, 0.122, 0.05), [0, TAU / 6, 0]);
    badge(k, "#fff8e4");
    for (const s of [-1, 1]) k.box(0.012, 0.07, 0.016, 0, dark, [s * 0.602, 0.54, -0.1]);
  },
  // A red cap with a rolled rim and seed dots.
  Pepper(k, accent, dark) {
    belt(k, accent, 0.67, 0.12);
    k.box(CAB.w + 0.05, 0.05, CAB.d + 0.05, 0.02, dark, [0, ROOF - 0.01, CAB.z]);
    k.ball(1, accent, [0, ROOF, CAB.z], [0.47, 0.13, 0.29], ZERO, 24, 12);
    for (const [x, z] of [[-0.24, 0.05], [-0.12, -0.12], [-0.08, 0.14], [0.06, 0.02], [0.12, -0.16]] as const) {
      k.ball(0.026, "#ffe3a1", [x, ROOF + 0.125 - 0.25 * (x * x + z * z), CAB.z + z], [1, 0.6, 1]);
    }
    badge(k, accent, 0.11);
    for (const s of [-1, 1]) k.ball(1, "#3f8f3c", [s * 0.602, 0.61, -0.1], [0.02, 0.035, 0.05]);
  },
  // A flat lime cap crossed by dark stripes.
  Dill(k, accent, dark) {
    belt(k, accent, 0.5, 0.2);
    cap(k, accent);
    for (const x of [-0.3, 0, 0.3]) k.box(0.07, 0.012, CAB.d + 0.024, 0, dark, [x, ROOF + 0.044, CAB.z]);
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) {
      k.box(0.014, 0.2, 0.045, 0, dark, [s * 0.587, 0.5, -0.34 + i * 0.22]);
    }
  },
};

/** The moving ornament on each roof, its pivot at the origin. Tall ones stand to one side of the cab. */
const ORNAMENTS: Record<Name, Painter> = {
  Olive(k, accent) {
    k.cyl(0.04, 0.05, 0.05, GRAPHITE, [0, 0.025, 0]);
    k.cyl(0.016, 0.02, 0.46, GRAPHITE, [0, 0.25, 0], ZERO, 8);
    k.cyl(0.035, 0.035, 0.03, CREAM, [0, 0.45, 0]);
    k.ball(0.12, accent, [0, 0.57, 0], ONE, ZERO, 20, 14);
    k.ball(0.03, "#fff4cf", [-0.045, 0.62, 0.07]);
  },
  Basil(k, accent) {
    k.cyl(0.018, 0.024, 0.2, accent, [0, 0.1, 0], ZERO, 8);
    k.ball(1, LEAF, [0.08, 0.24, 0], [0.16, 0.026, 0.075], [0, 0, 0.5]);
    k.ball(1, "#8fd35c", [-0.06, 0.2, 0.01], [0.11, 0.022, 0.055], [0, 0.3, -0.6]);
    k.box(0.15, 0.01, 0.01, 0, "#5f9a3d", [0.08, 0.245, 0], [0, 0, 0.5]);
  },
  // A striped candy stick.
  Mint(k, accent) {
    for (let i = 0; i < 6; i++) k.cyl(0.032, 0.032, 0.06, i % 2 ? accent : "#ffffff", [0, 0.03 + i * 0.06, 0], ZERO, 12);
    k.ball(0.05, accent, [0, 0.38, 0]);
  },
  // A flower spike: whorls of purple shrinking to a tip.
  Sage(k, accent, dark) {
    k.cyl(0.016, 0.022, 0.2, "#5f8a4a", [0, 0.1, 0], ZERO, 8);
    for (let i = 0; i < 5; i++) {
      k.cyl(0.03 + (4 - i) * 0.013, 0.07 + (4 - i) * 0.018, 0.1, i % 2 ? dark : accent, [0, 0.2 + i * 0.1, 0], ZERO, 10);
    }
    k.ball(0.045, "#e7c4f7", [0, 0.67, 0], [1, 1.4, 1]);
    for (const s of [-1, 1]) k.ball(1, "#9fb98a", [s * 0.07, 0.08, 0], [0.09, 0.018, 0.04], [0, 0, s * 0.5]);
  },
  // Feathery fronds, spread like a fan.
  Fennel(k, accent) {
    k.ball(1, "#f4fbff", [0, 0.05, 0], [0.09, 0.08, 0.08]);
    for (let i = -2; i <= 2; i++) {
      const a = i * 0.42, long = 0.46 - Math.abs(i) * 0.05, x = Math.sin(a) * long, y = 0.06 + Math.cos(a) * long;
      k.box(0.02, long, 0.02, 0, "#6fae5c", [x / 2, (y + 0.06) / 2, 0], [0, 0, -a]);
      k.ball(1, i % 2 ? accent : "#8ccb74", [x, y, 0], [0.045, 0.11, 0.045], [0, 0, -a], 10, 8);
    }
  },
  // The alarm clock's two bells and the hammer between them, in front of the face.
  Thyme(k, accent, dark) {
    for (const s of [-1, 1]) {
      k.cyl(0.02, 0.02, 0.08, dark, [s * 0.32, 0.02, 0], ZERO, 8);
      k.add(new T.SphereGeometry(0.12, 18, 8, 0, TAU, 0, Math.PI / 2), "#f2b63c", [s * 0.32, 0.05, 0], [0, 0, -s * 0.3]);
      k.ball(0.028, accent, [s * 0.36, 0.175, 0]);
    }
    k.box(0.5, 0.022, 0.03, 0.005, dark, [0, 0.02, 0]);
  },
  // A chilli standing on its cap, curling over at the tip.
  Pepper(k, accent, dark) {
    k.ball(1, "#3f8f3c", [0, 0.03, 0], [0.12, 0.05, 0.12]);
    let x = 0, y = 0.02, a = 0;
    for (let i = 0; i < 7; i++) {
      const r = 0.1 - i * 0.0125, long = 0.095;
      k.cyl(Math.max(0.012, r - 0.0125), r, long + 0.015, i > 4 ? dark : accent,
        [x + Math.sin(a) * long / 2, y + Math.cos(a) * long / 2, 0], [0, 0, -a], 12);
      x += Math.sin(a) * long; y += Math.cos(a) * long; a += 0.05 + i * 0.07;
    }
  },
  // An umbel: spokes from one stalk, each with a yellow-green head.
  Dill(k, accent) {
    k.cyl(0.014, 0.02, 0.34, "#4f7d1e", [0, 0.17, 0], ZERO, 8);
    for (let i = 0; i < 7; i++) {
      const a = i * TAU / 7, r = 0.16;
      k.box(0.01, 0.22, 0.01, 0, "#5f8f26", [Math.cos(a) * r / 2, 0.42, Math.sin(a) * r / 2], [Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7]);
      k.ball(0.052, i % 2 ? "#f1ea5a" : accent, [Math.cos(a) * r, 0.51, Math.sin(a) * r], ONE, ZERO, 10, 8);
    }
    k.ball(0.055, "#f1ea5a", [0, 0.54, 0], ONE, ZERO, 10, 8);
  },
};

function sweeperBody(name: Name, paint: Paint) {
  const L = LOOKS[name], k = new Kit();
  const finish = finishes[paint], enamel = finish?.enamel ?? MINT;
  const front = HULL.z + HULL.d / 2, back = HULL.z - HULL.d / 2;
  k.box(1.0, 0.2, 1.16, 0.06, GRAPHITE, [0, 0.27, -0.1]);
  k.box(1.16, 0.48, HULL.d, 0.14, enamel, [0, 0.6, HULL.z], ZERO, 3);
  // Wheel arches and a recessed side door.
  for (const s of [-1, 1]) {
    for (const z of [-RIG.axleZ, RIG.axleZ]) k.box(0.05, 0.1, 0.46, 0.03, finish?.trim ?? MINT_SHADE, [s * 0.575, 0.44, z]);
    k.box(0.02, 0.26, 0.3, 0.01, finish?.shade ?? MINT_SHADE, [s * 0.585, 0.62, -0.12]);
    k.box(0.02, 0.025, 0.08, 0.008, GRAPHITE, [s * 0.596, 0.64, -0.02]);
  }
  // Grille, headlamps and tail lamps.
  k.box(0.5, 0.15, 0.03, 0.02, GRAPHITE, [0, 0.55, front]);
  for (let i = 0; i < 3; i++) k.box(0.42, 0.016, 0.012, 0, "#62737a", [0, 0.51 + i * 0.04, front + 0.017]);
  for (const s of [-1, 1]) {
    k.cyl(0.075, 0.075, 0.02, GRAPHITE, [s * 0.4, 0.58, front - 0.002], [Math.PI / 2, 0, 0]);
    k.cyl(0.058, 0.058, 0.03, CREAM, [s * 0.4, 0.58, front + 0.005], [Math.PI / 2, 0, 0]);
    k.box(0.13, 0.06, 0.02, 0.01, "#e2564a", [s * 0.4, 0.62, back - 0.005]);
  }
  // Rubber bumpers: a short front one between the wheels, a full one at the back, corner guards
  // and rub strips on the flanks.
  k.box(0.84, 0.14, 0.12, 0.05, RUBBER, [0, 0.33, RIG.nose - 0.06]);
  k.box(1.24, 0.15, 0.14, 0.06, RUBBER, [0, 0.31, back - 0.07]);
  for (const s of [-1, 1]) {
    k.box(0.08, 0.2, 0.1, 0.035, RUBBER, [s * 0.57, 0.5, front - 0.02]);
    k.box(0.05, 0.07, 0.8, 0.03, RUBBER, [s * 0.595, 0.4, HULL.z]);
  }
  // Brush pan, a main roller broom under the nose, and the arms to the side brushes.
  k.box(0.6, 0.06, 0.2, 0.02, GRAPHITE, [0, 0.17, front - 0.02]);
  k.cyl(0.075, 0.075, 0.56, L.bristle, [0, 0.085, front - 0.02], [0, 0, Math.PI / 2], 14);
  for (const s of [-1, 1]) {
    k.box(0.07, 0.05, 0.22, 0.02, GRAPHITE, [s * RIG.brush.x, 0.22, (front + RIG.brush.z) / 2]);
    k.cyl(0.05, 0.06, 0.08, GRAPHITE, [s * RIG.brush.x, 0.19, RIG.brush.z]);
  }
  // Cab with a rubber visor frame; the glass and eyes are separate meshes.
  k.box(CAB.w, CAB.h, CAB.d, L.cabRadius, enamel, [0, CAB.y, CAB.z], ZERO, 3);
  k.box(0.9, 0.34, 0.04, 0.05, RUBBER, [0, RIG.eye.y, CAB.z + CAB.d / 2 - 0.01]);
  k.cyl(0.075, 0.085, 0.04, GRAPHITE, [L.beacon[0], L.beacon[1] - 0.01, L.beacon[2]]);
  // Hopper cradle rails on the rear deck.
  for (const s of [-1, 1]) k.box(0.08, 0.03, 0.44, 0.01, GRAPHITE, [s * 0.36, RIG.bodyTop + 0.005, RIG.hopper.z]);
  ROOFS[name](k, L.accent, L.accentDark);
  if (finish) {
    // Leave each sweeper's distinctive roof, antenna, beacon and brushes in its own colours.
    k.box(1.08, .058, 1.016, .025, finish.trim, [0, .806, HULL.z]);
    plate(k, paint, .558, front + .033, 1.65);
    if (paint === "signal") {
      for (const s of [-1, 1]) for (const z of [-.071, .071]) {
        k.box(.018, .236, .072, .006, finish.trim, [s * .489, CAB.y, CAB.z + z], [.47, 0, 0]);
      }
    }
  }
  return k.build();
}

export function sweeperShell(name: Name, paint: Paint) {
  return paint === "factory" ? sweeperParts(name).body : sweeperBody(name, paint);
}

function sweeperAntenna(name: Name) {
  const k = new Kit();
  ORNAMENTS[name](k, LOOKS[name].accent, LOOKS[name].accentDark);
  return k.build();
}

function hopperGeometry() {
  const { w: W, d: D, h: H } = RIG.hopper, t = 0.045, k = new Kit();
  k.box(W, t, D, 0.015, CORAL, [0, t / 2, 0]);
  k.box(W - 0.1, 0.006, D - 0.1, 0, CORAL_DEEP, [0, t + 0.003, 0]);
  for (const s of [-1, 1]) {
    k.box(W, H, t, 0.015, CORAL, [0, H / 2, s * (D / 2 - t / 2)]);
    k.box(t, H, D, 0.015, CORAL, [s * (W / 2 - t / 2), H / 2, 0]);
    k.box(W - 2 * t, H - t, 0.004, 0, CORAL_DEEP, [0, H / 2 + t / 2, s * (D / 2 - t - 0.002)]);
    k.box(0.004, H - t, D - 2 * t, 0, CORAL_DEEP, [s * (W / 2 - t - 0.002), H / 2 + t / 2, 0]);
    k.box(W + 0.02, 0.035, 0.065, 0.015, CORAL_RIM, [0, H, s * (D / 2 - 0.02)]);
    k.box(0.065, 0.035, D + 0.02, 0.015, CORAL_RIM, [s * (W / 2 - 0.02), H, 0]);
    k.box(0.05, 0.05, 0.012, 0.01, "#ffe7a3", [s * 0.4, 0.09, -D / 2 - 0.006]);
  }
  // Municipal chevrons on the tail.
  for (let i = -2; i <= 2; i++) k.box(0.055, 0.2, 0.008, 0, CREAM, [i * 0.17, H / 2, -D / 2 - 0.004], [0, 0, 0.55]);
  return k.build();
}

function axleGeometry(name: Name) {
  const L = LOOKS[name], k = new Kit();
  for (const s of [-1, 1]) {
    k.cyl(RIG.wheelR, RIG.wheelR, 0.14, RUBBER, [s * RIG.wheelX, 0, 0], [0, 0, Math.PI / 2], 22);
    k.cyl(0.11, 0.11, 0.15, CREAM, [s * RIG.wheelX, 0, 0], [0, 0, Math.PI / 2], 18);
    k.box(0.012, 0.17, 0.04, 0, L.accentDark, [s * (RIG.wheelX + 0.076), 0, 0]);
    k.cyl(0.03, 0.03, 0.02, GRAPHITE, [s * (RIG.wheelX + 0.082), 0, 0], [0, 0, Math.PI / 2], 10);
  }
  return k.build();
}

/** A gutter brush: hub, cap and thirty splayed tufts whose tips touch the road. Hub at the origin. */
function brushGeometry(name: Name) {
  const L = LOOKS[name], k = new Kit(), tufts = 30;
  k.cyl(0.09, 0.1, 0.07, GRAPHITE, [0, 0.1, 0], ZERO, 18);
  k.cyl(0.062, 0.062, 0.02, CREAM, [0, 0.145, 0], ZERO, 16);
  k.box(0.11, 0.012, 0.026, 0, L.accentDark, [0, 0.157, 0]);
  for (let i = 0; i < tufts; i++) {
    const a = (i / tufts) * TAU, long = (RIG.brush.r - 0.07) * (i % 2 ? 0.92 : 1), r = 0.07 + long / 2;
    k.box(long, 0.028, 0.03, 0, i % 5 === 0 ? L.bristleDark : L.bristle,
      [Math.cos(a) * r, 0.056, Math.sin(a) * r], [0, -a, -0.27]);
  }
  return k.build();
}

function pistonGeometry() {
  const k = new Kit();
  for (const s of [-1, 1]) k.cyl(0.03, 0.03, 1, STEEL, [s * 0.34, 0.5, 0], ZERO, 10);
  return k.build();
}

function roundedRect(w: number, h: number, r: number) {
  const s = new T.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return new T.ShapeGeometry(s, 6);
}

export type SweeperParts = {
  body: T.BufferGeometry; antenna: T.BufferGeometry; hopper: T.BufferGeometry; axle: T.BufferGeometry;
  brush: T.BufferGeometry; pistons: T.BufferGeometry; visor: T.BufferGeometry; eye: T.BufferGeometry;
  happy: T.BufferGeometry; beacon: T.BufferGeometry; blob: T.BufferGeometry; puff: T.BufferGeometry;
};
export function sweeperParts(name: Name): SweeperParts {
  return once(`sweeper:${name}`, () => ({
    body: sweeperBody(name, "factory"),
    antenna: sweeperAntenna(name),
    hopper: once("hopper", hopperGeometry),
    axle: axleGeometry(name),
    brush: brushGeometry(name),
    pistons: once("pistons", pistonGeometry),
    visor: once("visor", () => new RoundedBoxGeometry(0.84, 0.28, 0.04, 2, 0.045)
      .translate(0, RIG.eye.y, CAB.z + CAB.d / 2 + 0.012)),
    eye: once("eye", () => roundedRect(0.12, 0.17, 0.055)),
    happy: once("happy", () => {
      const arcs = [-1, 1].map((s) => new T.TorusGeometry(0.06, 0.02, 6, 14, Math.PI).translate(s * RIG.eye.x, -0.02, 0));
      const g = mergeGeometries(arcs)!;
      arcs.forEach((a) => a.dispose());
      return g;
    }),
    beacon: once("beacon", () => {
      const dome = new T.SphereGeometry(0.075, 16, 8, 0, TAU, 0, Math.PI / 2).translate(0, 0.05, 0);
      const band = new T.CylinderGeometry(0.075, 0.075, 0.05, 16).translate(0, 0.025, 0);
      const g = mergeGeometries([dome.toNonIndexed(), band.toNonIndexed()])!;
      dome.dispose(); band.dispose();
      return g;
    }),
    blob: once("blob", () => new T.CircleGeometry(1, 32).rotateX(-Math.PI / 2)),
    puff: once("puff", () => new T.IcosahedronGeometry(1, 1)),
  }));
}

// ---------------------------------------------------------------------------------------------
// Cups, litter and markers

export const CUP = { h: 0.64, lieY: 0.215, lean: 0.1 } as const;
function cupGeometry() {
  const k = new Kit();
  k.cyl(0.25, 0.18, 0.55, CUP_WHITE, [0, 0.275, 0], ZERO, 22);
  k.cyl(0.236, 0.208, 0.2, COBALT, [0, 0.27, 0], ZERO, 22);
  k.cyl(0.2271, 0.2229, 0.03, CUP_WHITE, [0, 0.27, 0], ZERO, 22);
  k.cyl(0.252, 0.249, 0.025, COBALT, [0, 0.5, 0], ZERO, 22);
  k.cyl(0.262, 0.262, 0.045, "#ffffff", [0, 0.575, 0], ZERO, 22);
  k.cyl(0.228, 0.25, 0.04, "#efeee9", [0, 0.615, 0], ZERO, 22);
  k.box(0.07, 0.012, 0.03, 0.005, "#33363a", [0, 0.636, 0.15]);
  return k.build();
}
export function cupParts() {
  return once("cups", () => ({
    cup: cupGeometry(),
    bit: new T.BoxGeometry(0.1, 0.008, 0.065).translate(0, 0.004, 0),
    stain: new T.CircleGeometry(0.4, 20).rotateX(-Math.PI / 2),
    puff: new T.IcosahedronGeometry(1, 1),
    ring: new T.RingGeometry(0.42, 0.47, 40).rotateX(-Math.PI / 2),
    pip: new T.SphereGeometry(0.045, 10, 6),
  }));
}

// ---------------------------------------------------------------------------------------------
// Bins (mouth facing +z, the lid hinged at the back)

export const BIN = { lidY: 0.99, lidHinge: -0.41, mouthY: 0.92, depth: 0.72 } as const;
const BIN_GREEN = "#1f9a58", BIN_DEEP = "#147444", BIN_LID = "#ffcd2b";
function binBody() {
  const k = new Kit(), front = BIN.depth / 2;
  k.box(0.7, 0.08, 0.62, 0.02, "#2c3a33", [0, 0.06, 0]);
  k.box(0.78, 0.9, BIN.depth, 0.06, BIN_GREEN, [0, 0.53, 0], ZERO, 3);
  k.box(0.84, 0.06, 0.8, 0.025, BIN_DEEP, [0, 0.96, 0]);
  k.box(0.7, 0.006, 0.64, 0, "#17241d", [0, 0.993, 0]);
  k.box(0.56, 0.5, 0.02, 0.01, BIN_DEEP, [0, 0.55, front + 0.005]);
  // A cup pictogram: the bin that takes the cups.
  k.cyl(0.14, 0.14, 0.02, "#fbf7ea", [0, 0.62, front + 0.018], [Math.PI / 2, 0, 0], 24);
  k.cyl(0.05, 0.035, 0.12, COBALT, [0, 0.61, front + 0.03], ZERO, 12);
  k.box(0.12, 0.02, 0.012, 0.004, COBALT, [0, 0.68, front + 0.03]);
  k.box(0.6, 0.04, 0.012, 0.01, BIN_LID, [0, 0.32, front + 0.008]);
  // Handle, axle and wheels at the back.
  k.cyl(0.025, 0.025, 0.66, "#2c3a33", [0, 0.9, -front - 0.07], [0, 0, Math.PI / 2], 8);
  for (const s of [-1, 1]) {
    k.box(0.04, 0.1, 0.08, 0.015, "#2c3a33", [s * 0.3, 0.9, -front - 0.03]);
    k.cyl(0.1, 0.1, 0.07, RUBBER, [s * 0.3, 0.1, -front - 0.04], [0, 0, Math.PI / 2], 16);
    k.cyl(0.05, 0.05, 0.075, "#9aa39d", [s * 0.3, 0.1, -front - 0.04], [0, 0, Math.PI / 2], 10);
  }
  return k.build();
}
/** The lid, with its hinge at the origin; it extends forward along +z. */
function binLid() {
  const k = new Kit(), d = BIN.depth + 0.12;
  k.box(0.88, 0.07, d, 0.03, BIN_LID, [0, 0.035, d / 2]);
  k.box(0.88, 0.07, 0.05, 0.02, "#e8b414", [0, -0.01, d - 0.02]);
  k.box(0.2, 0.025, 0.06, 0.01, "#e8b414", [0, 0.07, d - 0.08]);
  k.cyl(0.03, 0.03, 0.86, "#d9a50f", [0, 0.02, 0], [0, 0, Math.PI / 2], 10);
  return k.build();
}
export function binParts() {
  return once("bins", () => ({
    body: binBody(),
    lid: binLid(),
    ring: new T.RingGeometry(0.62, 0.7, 48).rotateX(-Math.PI / 2),
  }));
}

// ---------------------------------------------------------------------------------------------
// Street life: walkers, tram, fountain (quiet, low contrast)

export function walkerParts() {
  return once("walkers", () => {
    const leg = new RoundedBoxGeometry(0.075, 0.27, 0.085, 1, 0.03).translate(0, -0.135, 0);
    const body = new Kit()
      .box(0.21, 0.27, 0.15, 0.06, "#ffffff", [0, 0.4, 0])
      .box(0.055, 0.22, 0.06, 0.025, "#ffffff", [-0.13, 0.41, 0], [0, 0, -0.12])
      .box(0.055, 0.22, 0.06, 0.025, "#ffffff", [0.13, 0.41, 0], [0, 0, 0.12])
      .build();
    const head = new T.SphereGeometry(0.085, 14, 10).translate(0, 0.62, 0);
    const hair = new T.SphereGeometry(0.09, 14, 8, 0, TAU, 0, Math.PI / 2).translate(0, 0.635, -0.008);
    return { leg, body, head, hair };
  });
}

/** A small double-ended vintage tram, long axis along x, wheels on y = 0. */
export const TRAM_ROOF = 1.42;
function tramBody() {
  const k = new Kit(), cream = "#ede1c6", lower = "#a46a59", roof = "#cdc4b2", glass = "#56666c", dark = "#4a4846";
  k.box(2.9, 0.16, 0.86, 0.03, dark, [0, 0.2, 0]);
  for (const x of [-0.95, 0.95]) for (const z of [-0.36, 0.36]) {
    k.cyl(0.13, 0.13, 0.06, dark, [x - 0.2, 0.13, z], [Math.PI / 2, 0, 0], 12);
    k.cyl(0.13, 0.13, 0.06, dark, [x + 0.2, 0.13, z], [Math.PI / 2, 0, 0], 12);
  }
  k.box(3.3, 0.44, 1.0, 0.07, lower, [0, 0.5, 0]);
  k.box(3.32, 0.05, 1.02, 0.02, cream, [0, 0.74, 0]);
  k.box(3.3, 0.54, 1.0, 0.08, cream, [0, 1.0, 0]);
  // Side windows with mullions, end windows and destination boards.
  for (const z of [-0.502, 0.502]) for (let i = 0; i < 6; i++) {
    k.box(0.38, 0.32, 0.01, 0.02, glass, [-1.25 + i * 0.5, 1.04, z]);
  }
  for (const x of [-1.652, 1.652]) {
    k.box(0.01, 0.32, 0.36, 0.02, glass, [x, 1.04, -0.22]);
    k.box(0.01, 0.32, 0.36, 0.02, glass, [x, 1.04, 0.22]);
    k.box(0.02, 0.1, 0.5, 0.02, "#3d4144", [x, 1.29, 0]);
    k.cyl(0.06, 0.06, 0.02, "#f6eccd", [x, 0.52, 0], [0, 0, Math.PI / 2], 14);
    k.box(0.06, 0.07, 0.94, 0.03, dark, [x * 1.02, 0.32, 0]);
  }
  // Roof with a clerestory and pole bases.
  k.box(3.42, 0.1, 1.1, 0.05, roof, [0, 1.33, 0]);
  k.box(2.4, 0.12, 0.6, 0.04, roof, [0, 1.43, 0]);
  for (const z of [-0.302, 0.302]) for (let i = 0; i < 8; i++) k.box(0.18, 0.06, 0.008, 0, glass, [-1.0 + i * 0.285, 1.43, z]);
  for (const x of [-0.35, 0.35]) k.box(0.16, 0.06, 0.16, 0.02, dark, [x, TRAM_ROOF + 0.06, 0]);
  return k.build();
}
function tramPole() {
  const k = new Kit(), dark = "#4a4846";
  k.cyl(0.018, 0.018, 1.3, dark, [0.65, 0, 0], [0, 0, Math.PI / 2], 6);
  k.cyl(0.04, 0.04, 0.03, "#7d7a74", [1.3, 0.03, 0], [Math.PI / 2, 0, 0], 10);
  k.box(0.12, 0.05, 0.06, 0.015, dark, [0.02, 0, 0]);
  return k.build();
}
export function tramParts() {
  return once("tram", () => ({ body: tramBody(), pole: tramPole() }));
}

export function fountainParts() {
  return once("fountain", () => {
    const streams = Array.from({ length: FOUNTAIN.jets }, (_, jet) => {
      const pts = Array.from({ length: 12 }, (_, i) => {
        const p = fountainPoint(jet, i / 11);
        return new T.Vector3(p.x, p.y, p.z);
      });
      return new T.TubeGeometry(new T.CatmullRomCurve3(pts), 18, 0.02, 5, false);
    });
    const stream = mergeGeometries(streams)!;
    streams.forEach((s) => s.dispose());
    return {
      stream,
      drop: new T.IcosahedronGeometry(0.032, 0),
      ripple: new T.RingGeometry(0.75, 1, 20).rotateX(-Math.PI / 2),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Materials, shared per page

export function materials() {
  return once("materials", () => ({
    enamel: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0 }),
    matte: new T.MeshLambertMaterial({ vertexColors: true }),
    paper: new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0 }),
    visor: new T.MeshStandardMaterial({ color: "#16232a", roughness: 0.16, metalness: 0.25 }),
    blob: new T.MeshBasicMaterial({
      color: "#0f1a1c", transparent: true, opacity: 0.17, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false,
    }),
    dust: new T.MeshLambertMaterial({ color: "#e4ddcc", transparent: true, opacity: 0.72, depthWrite: false }),
    bit: new T.MeshLambertMaterial({ color: "#ffffff" }),
    stain: new T.MeshBasicMaterial({
      color: "#6a6252", transparent: true, opacity: 0.2, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false,
    }),
    marker: new T.MeshBasicMaterial({
      color: MARKER, transparent: true, opacity: 0.9, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, toneMapped: false,
    }),
    pip: new T.MeshBasicMaterial({ color: MARKER, toneMapped: false }),
    life: new T.MeshLambertMaterial({ vertexColors: true }),
    tint: new T.MeshLambertMaterial({ color: "#ffffff" }),
    water: new T.MeshLambertMaterial({ color: "#dcf1fa", transparent: true, opacity: 0.45, depthWrite: false }),
    drop: new T.MeshLambertMaterial({ color: "#eef8fd", transparent: true, opacity: 0.85 }),
    ripple: new T.MeshBasicMaterial({
      color: "#f2fbff", transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }),
  }));
}
export const retainStreetMaterials = materialOwners(() => Object.values(materials()));

/** Each mounted sweeper owns its changing beacon, even during a transition between maps. */
export function sweeperMaterials(name: Name) {
  return {
    eye: new T.MeshBasicMaterial({ color: LOOKS[name].eye, toneMapped: false, side: T.DoubleSide }),
    beacon: new T.MeshBasicMaterial({ color: AMBER, toneMapped: false }),
  };
}
