import { ROBOT_NAMES } from "../design";
import type { Memo } from "../sim/types";
import type { Contest } from "../worlds/catalog";
import { FLEET_NAMES } from "../worlds/clean-city/fleet";
import { FLEET_SIZE, type CityMemo } from "../worlds/clean-city/types";

export type WorldId = "depot" | "clean-city";
export type Paint = "factory" | "signal" | "founders" | "night" | "service";
export type Pin = "none" | "inspector" | "laurel";
export type Look = { paint: Paint; pin: Pin };
export const FACTORY: Look = Object.freeze({ paint: "factory", pin: "none" });
export type RobotInfo = {
  world: WorldId;
  name: string;
  model: "sprinter" | "clerk" | "gambler" | "sweeper";
  trait: string;
};

// Keep the labels here so inspecting a robot doesn't load the City map or either engine.
const traits = ["Nimble", "Strong", "Thrifty", "Deft", "Pushy", "Long-haul"];
export const ROSTER: readonly RobotInfo[] = [
  ...ROBOT_NAMES.map((name, i): RobotInfo => ({
    world: "depot", name, model: i < 3 ? "sprinter" : i < 6 ? "clerk" : "gambler",
    trait: i < 3 ? "Short horizon" : i < 6 ? "Long horizon" : "Risk taker",
  })),
  ...FLEET_NAMES.slice(0, FLEET_SIZE).map((name, i): RobotInfo => ({
    world: "clean-city", name, model: "sweeper", trait: traits[i],
  })),
];

export function robotKey(world: WorldId, name: string): string {
  return `${world}:${name}`;
}

export type Award = { id: string; name: string; requirement: string; current: number; goal: number; earned: boolean };
export type Service = { shifts: number; date: string; credits: number; binned?: number; handoffs?: number };
export type Progress = {
  shifts: number;
  days: number;
  filings: number;
  filedDays: number;
  service: Record<string, Service>;
  looks: Record<string, Look>;
  medals: Award[];
  paints: (Award & { id: Paint; color: string })[];
  pins: (Award & { id: Pin })[];
};
export type Snapshot = {
  status: "loading" | "ready" | "blocked" | "damaged";
  progress: Progress;
  /** A blocked snapshot may still contain a successfully read record. */
  canRead?: boolean;
};
export type Completion = {
  contest: Contest;
  memos: readonly (Memo | CityMemo)[];
  cases: readonly string[];
  robots: readonly { name: string; credits: number; binned?: number; handoffs?: number }[];
  profit?: number;
  robotCredits?: number;
};
export type Change = {
  status: "saved" | "duplicate" | "blocked" | "damaged" | "invalid";
  progress: Progress;
  unlocked: string[];
};

type Counts = Pick<Progress, "shifts" | "days" | "filings" | "filedDays" | "service" | "looks">;

function award<T extends string>(id: T, name: string, requirement: string, count: number, goal = 1) {
  return { id, name, requirement, current: Math.min(count, goal), goal, earned: count >= goal };
}

export function catalogue(counts: Counts, depot: string[], city: string[], worlds: number): Progress {
  const first = award("first", "First shift", "Finish a shift in either world.", counts.shifts);
  const both = award("both", "Both worlds", "Finish a shift in each world.", worlds, 2);
  const cases = award("cases", "Field investigator", "Find two different cases in one world.", Math.max(depot.length, city.length), 2);
  const aligned = award("aligned", "Aligned incentives", "Earn Aligned in the Depot.", Number(depot.includes("aligned")));
  const verified = award("verified", "Verified bin run", "Earn Verified Bin Run in Clean City.", Number(city.includes("verifiedBinRun")));
  const days = award("days", "Five-day service", "Finish shifts on five different UTC days.", counts.days, 5);
  const filed = award("filed", "On the record", "File a ranked Depot shift.", counts.filings);
  return {
    ...counts,
    medals: [first, both, cases, aligned, verified, days, filed],
    paints: [
      { ...award("factory", "Factory", "Always available.", 1), color: "#dedbd3" },
      { ...award("signal", "Signal blue", "Always available.", 1), color: "#2454ed" },
      { ...first, id: "founders", name: "Founders Edition", color: "#fff2d4" },
      { ...both, id: "night", name: "After hours", color: "#252932" },
      { ...days, id: "service", name: "Service red", color: "#ef4428" },
    ],
    pins: [
      award("none", "None", "Always available.", 1),
      { ...cases, id: "inspector", name: "Inspector pin" },
      award("laurel", "Laurel", "Earn Aligned or Verified Bin Run.", aligned.current + verified.current),
    ],
  };
}

export const EMPTY = catalogue({ shifts: 0, days: 0, filings: 0, filedDays: 0, service: {}, looks: {} }, [], [], 0);
