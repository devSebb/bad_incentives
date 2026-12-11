/**
 * Design tokens shared by the landing page, the 3D world and the HUD.
 * Look: a living architectural model on paper. Almost everything is warm white;
 * colour belongs to robots, parcels and money. One accent at a time.
 * (Inspired by the anatomy skill's light theme: paper tones, four tones by facing,
 *  one lit accent, mono numbers, "Fig." card frames with live readouts.)
 */
export const palette = {
  paper: "#F7F6F2", // page + infinite ground plane
  paperHi: "#FFFFFF", // top faces of buildings
  paperLo: "#ECEAE4", // side faces / panels
  line: "#DEDBD3", // hairlines, grid
  ink: "#17171B", // text, major strokes
  inkMid: "#6E6D72", // secondary text
  inkLo: "#A8A6A0", // tertiary, ticks

  road: "#E6E3DC",
  construction: "#FF8A1F", // with white stripes
  canal: "#BFE0EE",
  canalDeep: "#8EC5DC",
  charger: "#12B76A",

  // robots, by model
  sprinter: "#FF5A4E", // coral
  clerk: "#2F5BFF", // cobalt
  gambler: "#FFC21A", // sun

  parcel: "#D9A066", // kraft
  fragile: "#FF3D8B", // fragile sticker
  damaged: "#7A5A3A",

  profit: "#12B76A",
  loss: "#F04438",
  reward: "#7A5CFF", // robot credits (what robots see) — violet, never confused with money
} as const;

export const fonts = {
  // next/font Geist + Geist Mono are wired in app/layout.tsx as CSS vars
  sans: "var(--font-geist-sans)",
  mono: "var(--font-geist-mono)",
} as const;

/** Motion: calm, springy, never linear. */
export const motion = {
  ease: [0.22, 1, 0.36, 1] as const, // easeOutQuint-ish for UI
  spring: { stiffness: 170, damping: 22 },
} as const;

export const ROBOT_NAMES = ["Pip", "Bolt", "Rivet", "Nib", "Tock", "Dot", "Widget", "Gizmo"] as const;
