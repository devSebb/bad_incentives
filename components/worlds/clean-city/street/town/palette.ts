/**
 * Town colours: warm cream board, butter limestone, terracotta roofs and muted greens, with coral,
 * sage and ochre as the only accents. Sweepers are mint and yellow and cups are bright cobalt, so the
 * scenery stays out of those hues (checked in town.test.ts). Teal belongs to the ward crossing alone.
 */
export const C = {
  boardEdge: "#e2d9c6", boardFoot: "#c8bea9",
  street: "#ddd6ca", boulevard: "#c8c0b0", lane: "#d3c9b7", setts: "#cfc6b5", settJoint: "#c0b6a4",
  rail: "#8d8a82", railHead: "#e2dfd6", groove: "#a9a194", gutter: "#c6bfb1", manhole: "#bbb3a4",
  curb: "#f3eee3", pave: "#e9e2d3", paveJoint: "#ddd4c2", paveWarm: "#ebe0cc", cotto: "#e2c8ab", cottoBand: "#f1e5d0",
  gravel: "#e1d9c7", concrete: "#d8d2c4", sand: "#e3d3b0",
  lawn: "#ccd6ae", lawnEdge: "#bccb9f", hedge: "#9fb489", hedgeDark: "#8fa57b", soil: "#c3a487",
  line: "#f8f4e8", wardTeal: "#1c7577", wardCream: "#fcf6e5",
  wall: {
    butter: "#f0dba8", butterPale: "#f5e6c1", ochre: "#e8c98c", cream: "#f5ead0", apricot: "#f0cfab",
    rose: "#ebd0c1", greige: "#e3d9c1", sand: "#e9d4ae", peach: "#f1c8a6",
  },
  stone: "#dbc9a4", stoneDeep: "#ccb78e", trim: "#f9f2e0", reveal: "#5c5348", shade: "#6f6658",
  roof: ["#c8734f", "#bf6948", "#d07e5a", "#b8664a", "#c67a59"] as const,
  ridge: "#a3573e", eave: "#9c5c46",
  shutter: ["#96a98b", "#a4a37a", "#8ea393", "#9aa4a4", "#a8866a", "#b39d6f"] as const,
  door: ["#7a573c", "#6b4a38", "#5e6954", "#8a4e41", "#6f6150"] as const,
  glass: "#5b6968", glassLit: "#7f8f8b", iron: "#565c57", lantern: "#f6eacb",
  coral: "#de8a6f", coralDeep: "#c8735a", sage: "#a3b494", sageDeep: "#879a7d", ochre: "#d7a85f", canvas: "#f6eedc",
  wood: "#b58d63", woodDark: "#8b694a", deck: "#d9c4a3", crate: "#c9a476", crateDark: "#a98659",
  terracotta: "#c98462",
  leaf: ["#a6b98b", "#9bb086", "#b2c299", "#95aa80", "#aebf92"] as const,
  cypress: ["#6f896a", "#7a9372", "#688264"] as const,
  olive: "#b4bd9f", oliveDark: "#a2ad8d", trunk: "#9b8670", trunkDark: "#84725e",
  flower: ["#e08d77", "#e3a3a1", "#dcb065", "#a99cbf", "#f3eee3", "#d7869b"] as const,
  water: "#a2c8cc", waterLight: "#d3e6e6",
  verdigris: "#92b1a1", verdigrisDeep: "#7a988a", zinc: "#bac0b9", slate: "#a1a9a5",
  clockFace: "#fbf6e8", bronze: "#a58856", ink: "#3c403d", bell: "#9b7d4b",
  fruit: ["#e8913c", "#d65d40", "#e2cf7c", "#93b062", "#704d66", "#cfd38c", "#efab79", "#b8463f"] as const,
  cone: "#e07c5c", municipal: "#93a59c", municipalDeep: "#71847c",
} as const;
