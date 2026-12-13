import { SIM_VERSION } from "../sim/types";
import { SIM_VERSION as CITY_SIM_VERSION } from "./clean-city/types";

export type WorldDefinition = {
  readonly id: string;
  readonly slug: string; // bare path segment; "" for the Depot (route "/")
  readonly name: string;
  readonly scenario: string;
  readonly simVersion: number;
  readonly scoreLabel: string;
  readonly robotMetricLabel: string;
};

export type Contest = {
  readonly world: string;
  readonly date: string; // "YYYY-MM-DD", UTC calendar date
  readonly scenario: string;
  readonly simVersion: number;
};

const TOKEN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const RESERVED_SLUGS: readonly string[] = ["api", "_next", "depot", "garage", "account"];

function isToken(value: unknown): value is string {
  return typeof value === "string" && value.length <= 40 && TOKEN.test(value);
}

function isSlug(value: unknown) {
  return isToken(value) && !RESERVED_SLUGS.includes(value);
}

function isLabel(value: unknown) {
  return typeof value === "string" && value !== "" && value === value.trim();
}

function isSimVersion(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647;
}

function isDate(value: unknown) {
  if (typeof value !== "string" || !DATE.test(value)) return false;
  const year = Number(value.slice(0, 4)), month = Number(value.slice(5, 7)), day = Number(value.slice(8, 10));
  if (year === 0) return false;
  const utc = new Date(`${value}T00:00:00Z`);
  return utc.getUTCFullYear() === year && utc.getUTCMonth() === month - 1 && utc.getUTCDate() === day;
}

function check(valid: boolean, field: string): asserts valid {
  if (!valid) throw new Error(`Invalid ${field}`);
}

function checkWorld(world: WorldDefinition) {
  check(typeof world === "object" && world !== null, "world");
  check(isToken(world.id), "world id");
  check(world.slug === "" ? world.id === "depot" : isSlug(world.slug), "world slug");
  check(isLabel(world.name), "world name");
  check(isToken(world.scenario), "world scenario");
  check(isSimVersion(world.simVersion), "world simVersion");
  check(isLabel(world.scoreLabel), "world scoreLabel");
  check(isLabel(world.robotMetricLabel), "world robotMetricLabel");
}

function checkCatalog(worlds: readonly WorldDefinition[]) {
  check(Array.isArray(worlds) && worlds.length > 0, "world catalog: expected a non-empty array");
  const ids = new Set<string>(), slugs = new Set<string>();
  for (const world of worlds) {
    checkWorld(world);
    if (ids.has(world.id)) throw new Error(`Duplicate world id: "${world.id}"`);
    if (slugs.has(world.slug)) throw new Error(`Duplicate world slug: "${world.slug}"`);
    ids.add(world.id);
    slugs.add(world.slug);
  }
}

function checkContest(contest: Contest) {
  check(typeof contest === "object" && contest !== null, "contest");
  check(isToken(contest.world), "contest world");
  check(isDate(contest.date), "contest date");
  check(isToken(contest.scenario), "contest scenario");
  check(isSimVersion(contest.simVersion), "contest simVersion");
}

export const DEPOT: WorldDefinition = Object.freeze({
  id: "depot",
  slug: "",
  name: "Depot",
  scenario: "daily",
  simVersion: SIM_VERSION,
  scoreLabel: "Profit",
  robotMetricLabel: "Reward credits",
});

export const CLEAN_CITY: WorldDefinition = Object.freeze({
  id: "clean-city",
  slug: "clean-city",
  name: "Clean City",
  scenario: "daily",
  simVersion: CITY_SIM_VERSION,
  scoreLabel: "City score",
  robotMetricLabel: "Ward clearances",
});

export const RELEASED_WORLDS: readonly WorldDefinition[] = Object.freeze([DEPOT, CLEAN_CITY]);

export function worldById(id: string, worlds: readonly WorldDefinition[] = RELEASED_WORLDS): WorldDefinition | undefined {
  checkCatalog(worlds);
  return worlds.find(world => world.id === id);
}

export function worldBySlug(slug: string, worlds: readonly WorldDefinition[] = RELEASED_WORLDS): WorldDefinition | undefined {
  checkCatalog(worlds);
  return worlds.find(world => world.slug === slug);
}

export function worldPath(world: WorldDefinition): string {
  checkWorld(world);
  return world.slug === "" ? "/" : `/${world.slug}`;
}

export function contestFor(world: WorldDefinition, date: string): Contest {
  checkWorld(world);
  check(isDate(date), "contest date");
  return Object.freeze({ world: world.id, date, scenario: world.scenario, simVersion: world.simVersion });
}

export function contestKey(contest: Contest): string {
  checkContest(contest);
  return JSON.stringify([contest.world, contest.date, contest.scenario, contest.simVersion]);
}

export function boardUrl(contest: Contest): string {
  checkContest(contest);
  const { world, date, scenario, simVersion } = contest;
  return `/api/runs?${new URLSearchParams({ world, date, scenario, simVersion: String(simVersion) })}`;
}

export function sameContest(a: Contest, b: Contest): boolean {
  checkContest(a);
  checkContest(b);
  return a.world === b.world && a.date === b.date && a.scenario === b.scenario && a.simVersion === b.simVersion;
}
