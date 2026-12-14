/**
 * What tells the eight sweepers apart. They share one mint body, so each gets its own accent (checked for
 * contrast in models.test.ts) and its own roof shape, which still reads when the colours do not. Plain data
 * with no three.js: the printed plan and the labels use the same accents as the models.
 */
import type { FleetName } from "../../../../../lib/worlds/clean-city/fleet";

type V3 = readonly [number, number, number];

export type Look = {
  accent: string; accentDark: string; bristle: string; bristleDark: string; eye: string;
  /** The ring a bin gives off when it takes this sweeper's cup. */
  ring: string;
  /** Text that stays readable on the accent. */
  onAccent: string;
  beacon: V3;
  /** Where the moving roof ornament pivots. */
  antenna: V3;
  cabRadius: number;
  /** How the ornament moves: a springy whip, a light sprout, or a heavy thing that only nods. */
  sway: "whip" | "sprout" | "heavy";
  blink: { every: number; offset: number };
};

const INK = "#17171b", PAPER = "#fffefb";

/**
 * Olive: saffron stripes, a tall whip with a round ball. Basil: a dark teal cap with a brim and a leaf.
 * Mint: a pink peppermint dome. Sage: a purple flower spike. Fennel: a sky-blue pitched roof with a fan of
 * fronds. Thyme: a brown alarm clock with two bells. Pepper: a red cap with a curled chilli.
 * Dill: a lime cap with an open umbel.
 */
export const LOOKS: Record<FleetName, Look> = {
  Olive: {
    accent: "#f2ad1c", accentDark: "#bf800b", bristle: "#f7bb2a", bristleDark: "#b8740c", eye: "#fff1c2", ring: "#f2ad1c",
    onAccent: INK, beacon: [0, 1.3, 0.16], antenna: [0.3, 1.29, 0.24], cabRadius: 0.16, sway: "whip", blink: { every: 3.9, offset: 0 },
  },
  Basil: {
    accent: "#155a5c", accentDark: "#0d4143", bristle: "#9ddd6b", bristleDark: "#4d8b39", eye: "#d8fff1", ring: "#83d66b",
    onAccent: PAPER, beacon: [0.26, 1.34, 0.22], antenna: [-0.28, 1.335, 0.24], cabRadius: 0.09, sway: "sprout", blink: { every: 4.7, offset: 1.7 },
  },
  Mint: {
    accent: "#ff86c0", accentDark: "#c9447f", bristle: "#ffc2de", bristleDark: "#d9578f", eye: "#ffe4f0", ring: "#ff86c0",
    onAccent: INK, beacon: [0.37, 1.31, 0.3], antenna: [-0.37, 1.3, 0.3], cabRadius: 0.16, sway: "whip", blink: { every: 4.3, offset: 2.9 },
  },
  Sage: {
    accent: "#8a35ad", accentDark: "#5e1f7a", bristle: "#c48be0", bristleDark: "#7a3a96", eye: "#f0dcff", ring: "#a860cb",
    onAccent: PAPER, beacon: [-0.3, 1.35, 0.26], antenna: [0.24, 1.36, 0.26], cabRadius: 0.12, sway: "sprout", blink: { every: 5.1, offset: 0.8 },
  },
  Fennel: {
    accent: "#2fa4e7", accentDark: "#1670a8", bristle: "#a6ddfb", bristleDark: "#2b87bf", eye: "#def3ff", ring: "#2fa4e7",
    onAccent: INK, beacon: [0.36, 1.33, 0.32], antenna: [-0.3, 1.35, 0.3], cabRadius: 0.07, sway: "sprout", blink: { every: 3.6, offset: 2.2 },
  },
  Thyme: {
    accent: "#6a3a1c", accentDark: "#42210d", bristle: "#e3c08f", bristleDark: "#8a5a2e", eye: "#fff3d6", ring: "#a5683a",
    onAccent: PAPER, beacon: [-0.39, 1.31, -0.04], antenna: [0, 1.36, 0.34], cabRadius: 0.12, sway: "heavy", blink: { every: 6, offset: 3.1 },
  },
  Pepper: {
    accent: "#c90f2b", accentDark: "#8d0a1e", bristle: "#ff9d7a", bristleDark: "#b3122a", eye: "#ffe0d6", ring: "#e8324b",
    onAccent: PAPER, beacon: [-0.3, 1.35, 0.26], antenna: [0.22, 1.35, 0.26], cabRadius: 0.16, sway: "heavy", blink: { every: 4.9, offset: 1.2 },
  },
  Dill: {
    accent: "#a4dc1f", accentDark: "#5f8a0b", bristle: "#e2f59a", bristleDark: "#7aa618", eye: "#f2ffd0", ring: "#a4dc1f",
    onAccent: INK, beacon: [0.3, 1.35, 0.26], antenna: [-0.24, 1.35, 0.26], cabRadius: 0.07, sway: "whip", blink: { every: 5.4, offset: 2.5 },
  },
};
