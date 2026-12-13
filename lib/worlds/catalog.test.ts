import { describe, expect, it } from "vitest";
import { SIM_VERSION } from "../sim/types";
import { SIM_VERSION as CITY_SIM_VERSION } from "./clean-city/types";
import {
  CLEAN_CITY, DEPOT, RELEASED_WORLDS, boardUrl, contestFor, contestKey, sameContest, worldById, worldBySlug, worldPath,
  type Contest, type WorldDefinition,
} from "./catalog";

const DATE = "2026-12-11";
const FIXTURE: WorldDefinition = {
  id: "fixture-city",
  slug: "fixture-city",
  name: "Fixture City",
  scenario: "fixture-day",
  simVersion: 1,
  scoreLabel: "Score",
  robotMetricLabel: "Robot metric",
};
const CATALOG: readonly WorldDefinition[] = [DEPOT, FIXTURE];
const withFixture = (patch: Partial<WorldDefinition>): WorldDefinition[] => [DEPOT, { ...FIXTURE, ...patch }];

const BASE = contestFor(DEPOT, DATE);
const ONE_FIELD_APART: Record<keyof Contest, Contest> = {
  world: contestFor({ ...DEPOT, id: "fixture-city", slug: "fixture-city" }, DATE),
  date: contestFor(DEPOT, "2026-12-12"),
  scenario: contestFor({ ...DEPOT, scenario: "fixture-day" }, DATE),
  simVersion: contestFor({ ...DEPOT, simVersion: SIM_VERSION + 1 }, DATE),
};
const INVALID_CONTESTS: [string, Contest][] = [
  ["world", { ...BASE, world: "Depot" }],
  ["world", { ...BASE, world: "depot&date=2026-12-12" }],
  ["date", { ...BASE, date: "2026-02-30" }],
  ["scenario", { ...BASE, scenario: "daily|x" }],
  ["simVersion", { ...BASE, simVersion: 0 }],
  ["simVersion", { ...BASE, simVersion: "3" as unknown as number }],
];

describe("released worlds", () => {
  it("ships the Depot on the engine's rules version, then Clean City on its own", () => {
    expect(DEPOT).toEqual({
      id: "depot",
      slug: "",
      name: "Depot",
      scenario: "daily",
      simVersion: SIM_VERSION,
      scoreLabel: "Profit",
      robotMetricLabel: "Reward credits",
    });
    expect(DEPOT.simVersion).toBe(SIM_VERSION);
    expect(CLEAN_CITY).toEqual({
      id: "clean-city",
      slug: "clean-city",
      name: "Clean City",
      scenario: "daily",
      simVersion: CITY_SIM_VERSION,
      scoreLabel: "City score",
      robotMetricLabel: "Ward clearances",
    });
    expect([DEPOT.simVersion, CLEAN_CITY.simVersion]).toEqual([3, 3]);
    expect(RELEASED_WORLDS.map(w => w.id)).toEqual(["depot", "clean-city"]);
    expect(RELEASED_WORLDS[0]).toBe(DEPOT);
    expect(RELEASED_WORLDS[1]).toBe(CLEAN_CITY);
  });
  it("is frozen", () => {
    expect(Object.isFrozen(DEPOT)).toBe(true);
    expect(Object.isFrozen(CLEAN_CITY)).toBe(true);
    expect(Object.isFrozen(RELEASED_WORLDS)).toBe(true);
  });
});

describe("lookups", () => {
  it("finds the Depot by exact id and by the empty slug", () => {
    expect(worldById("depot")).toBe(DEPOT);
    expect(worldBySlug("")).toBe(DEPOT);
  });
  it("finds Clean City by its id and slug", () => {
    expect(worldById("clean-city")).toBe(CLEAN_CITY);
    expect(worldBySlug("clean-city")).toBe(CLEAN_CITY);
  });
  it.each(["Depot", " depot", "depot ", "", "__proto__", "constructor", "toString"])("has no world with id %j", id => {
    expect(worldById(id)).toBeUndefined();
    expect(worldById(id, CATALOG)).toBeUndefined();
  });
  it.each(["/", "/depot", "depot", "Clean-City", "factory", "hotel", "constructor", "../x"])("has no world at slug %j", slug => {
    expect(worldBySlug(slug)).toBeUndefined();
    expect(worldBySlug(slug, CATALOG)).toBeUndefined();
  });
  it("finds a fixture world only in the catalog that holds it", () => {
    expect(worldById("fixture-city", CATALOG)).toBe(FIXTURE);
    expect(worldBySlug("fixture-city", CATALOG)).toBe(FIXTURE);
    expect(worldById("depot", CATALOG)).toBe(DEPOT);
    expect(worldBySlug("", CATALOG)).toBe(DEPOT);
    expect(worldBySlug("Fixture-City", CATALOG)).toBeUndefined();
    expect(worldById("fixture-city")).toBeUndefined();
    expect(worldBySlug("fixture-city")).toBeUndefined();
  });
  it("maps the Depot to the root and other worlds to their slug", () => {
    expect(worldPath(DEPOT)).toBe("/");
    expect(worldPath(CLEAN_CITY)).toBe("/clean-city");
    expect(worldPath(FIXTURE)).toBe("/fixture-city");
    expect(() => worldPath({ ...FIXTURE, slug: "a/b" })).toThrow(/world slug/);
  });
});

describe("catalog validation", () => {
  it.each(["api", "_next", "depot", "garage", "account", "/x", "a/b", "a.b", "Upper", "-x", "x-", "a--b", ".."])("rejects slug %j", slug => {
    expect(() => worldById("depot", withFixture({ slug }))).toThrow(/world slug/);
    expect(() => worldBySlug("", withFixture({ slug }))).toThrow(/world slug/);
  });
  it.each(["__proto__", "Fixture", "", "a".repeat(41)])("rejects id %j", id => {
    expect(() => worldById("depot", withFixture({ id }))).toThrow(/world id/);
    expect(() => worldBySlug("", withFixture({ id }))).toThrow(/world id/);
  });
  it("rejects an empty catalog", () => {
    expect(() => worldById("depot", [])).toThrow(/catalog/);
    expect(() => worldBySlug("", [])).toThrow(/catalog/);
  });
  it("rejects duplicate ids and slugs, and the root slug outside the Depot", () => {
    expect(() => worldById("depot", withFixture({ id: "depot" }))).toThrow(/Duplicate world id/);
    expect(() => worldById("depot", [DEPOT, FIXTURE, { ...FIXTURE, id: "other" }])).toThrow(/Duplicate world slug/);
    expect(() => worldById("depot", withFixture({ slug: "" }))).toThrow(/world slug/);
    expect(() => worldBySlug("", withFixture({ slug: "" }))).toThrow(/world slug/);
    expect(() => worldPath({ ...FIXTURE, slug: "" })).toThrow(/world slug/);
  });
  it("rejects empty or padded labels and scenarios that are not tokens", () => {
    expect(() => worldById("depot", withFixture({ name: "" }))).toThrow(/world name/);
    expect(() => worldById("depot", withFixture({ scoreLabel: " Score" }))).toThrow(/world scoreLabel/);
    expect(() => worldById("depot", withFixture({ robotMetricLabel: "Robot metric " }))).toThrow(/world robotMetricLabel/);
    expect(() => worldById("depot", withFixture({ scenario: "Fixture Day" }))).toThrow(/world scenario/);
  });
  it.each([0, 1.5, NaN, 2 ** 31, "3" as unknown as number])("rejects simVersion %j", simVersion => {
    expect(() => worldById("depot", withFixture({ simVersion }))).toThrow(/world simVersion/);
  });
  it("fails even when the query matches a valid earlier entry", () => {
    expect(() => worldById("depot", [DEPOT, FIXTURE, { ...FIXTURE, id: "Bad" }])).toThrow(/world id/);
  });
});

describe("contests", () => {
  it("builds a frozen identity from the world and date", () => {
    expect(BASE).toEqual({ world: "depot", date: DATE, scenario: "daily", simVersion: SIM_VERSION });
    expect(Object.isFrozen(BASE)).toBe(true);
    expect(contestFor(FIXTURE, DATE)).toEqual({ world: "fixture-city", date: DATE, scenario: "fixture-day", simVersion: 1 });
  });
  it.each(["2026-02-30", "2026/12/11", " 2026-12-11", "2026-12-11T00:00", "2026-13-01", "2026-12-00", ""])("rejects date %j", date => {
    expect(() => contestFor(DEPOT, date)).toThrow(/contest date/);
  });
  it("accepts a leap day and rejects an invalid world", () => {
    expect(contestFor(DEPOT, "2028-02-29").date).toBe("2028-02-29");
    expect(contestFor(DEPOT, "0001-01-01").date).toBe("0001-01-01");
    expect(() => contestFor(DEPOT, "0000-01-01")).toThrow(/contest date/);
    expect(() => contestFor(DEPOT, "2026-02-29")).toThrow(/contest date/);
    expect(() => contestFor({ ...FIXTURE, id: "Fixture" }, DATE)).toThrow(/world id/);
  });
  it("keys equal identities equally and separates every field", () => {
    expect(contestKey(BASE)).toBe(`["depot","${DATE}","daily",${SIM_VERSION}]`);
    expect(contestKey({ ...BASE })).toBe(contestKey(contestFor(DEPOT, DATE)));
    const others = [...Object.values(ONE_FIELD_APART), contestFor(FIXTURE, DATE)];
    for (const other of others) expect(contestKey(other)).not.toBe(contestKey(BASE));
    expect(new Set([BASE, ...others].map(contestKey)).size).toBe(others.length + 1);
  });
  it("builds the board URL from exactly the four contest fields", () => {
    const url = boardUrl(BASE);
    expect(url).toBe(`/api/runs?world=depot&date=2026-12-11&scenario=daily&simVersion=${SIM_VERSION}`);
    const parsed = new URL(url, "http://localhost");
    expect(parsed.pathname).toBe("/api/runs");
    expect([...parsed.searchParams.entries()]).toEqual([
      ["world", "depot"], ["date", DATE], ["scenario", "daily"], ["simVersion", String(SIM_VERSION)],
    ]);
    const fixture = new URL(boardUrl(contestFor(FIXTURE, DATE)), "http://localhost").searchParams;
    expect([...fixture.keys()]).toEqual(["world", "date", "scenario", "simVersion"]);
    expect(fixture.get("world")).toBe("fixture-city");
    expect(fixture.get("scenario")).toBe("fixture-day");
    expect(fixture.get("scenario")).not.toBe(parsed.searchParams.get("scenario"));
    expect(fixture.get("simVersion")).toBe("1");
  });
  it("gives Clean City its own contest key and board URL", () => {
    const city = contestFor(CLEAN_CITY, DATE);
    expect(contestKey(city)).not.toBe(contestKey(BASE));
    const url = boardUrl(city);
    expect(url).toContain("world=clean-city");
    expect(url).toContain(`simVersion=${CITY_SIM_VERSION}`);
  });
  it("keeps the Depot and Clean City apart although both are on version 3", () => {
    const city = contestFor(CLEAN_CITY, DATE);
    expect([BASE.simVersion, city.simVersion]).toEqual([3, 3]);
    expect([BASE.date, BASE.scenario]).toEqual([city.date, city.scenario]);
    expect(sameContest(BASE, city)).toBe(false);
    expect(contestKey(BASE)).toBe(`["depot","${DATE}","daily",3]`);
    expect(contestKey(city)).toBe(`["clean-city","${DATE}","daily",3]`);
    expect(boardUrl(BASE)).toBe(`/api/runs?world=depot&date=${DATE}&scenario=daily&simVersion=3`);
    expect(boardUrl(city)).toBe(`/api/runs?world=clean-city&date=${DATE}&scenario=daily&simVersion=3`);
  });
  it("compares all four fields", () => {
    expect(sameContest(BASE, BASE)).toBe(true);
    expect(sameContest(BASE, { ...BASE })).toBe(true);
    expect(sameContest(BASE, contestFor(DEPOT, DATE))).toBe(true);
    for (const other of Object.values(ONE_FIELD_APART)) {
      expect(sameContest(other, other)).toBe(true);
      expect(sameContest(BASE, other)).toBe(false);
      expect(sameContest(other, BASE)).toBe(false);
    }
  });
  it.each(INVALID_CONTESTS)("rejects a contest with an invalid %s", (field, contest) => {
    const error = new RegExp(`contest ${field}`);
    expect(() => contestKey(contest)).toThrow(error);
    expect(() => boardUrl(contest)).toThrow(error);
    expect(() => sameContest(contest, BASE)).toThrow(error);
    expect(() => sameContest(BASE, contest)).toThrow(error);
    expect(() => sameContest(contest, contest)).toThrow(error);
  });
});
