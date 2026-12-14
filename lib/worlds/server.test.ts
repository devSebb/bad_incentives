import { describe, expect, it } from "vitest";
import { DEFAULT_INCENTIVES, SIM_VERSION } from "../sim/types";
import { CLEAN_CITY, CLEAN_CITY_FILING_OPEN, DEPOT, RELEASED_WORLDS, type WorldDefinition } from "./catalog";
import { cleanCityServerAdapter } from "./clean-city/server";
import { SIM_VERSION as CITY_SIM_VERSION } from "./clean-city/types";
import { depotServerAdapter } from "./depot/server";
import {
  RELEASED_SERVER_REGISTRY, createServerRegistry, releasedServerRegistry, resolveContest, resolveWorld,
  type ServerStorage, type ServerWorldAdapter,
} from "./server";

const DATE = "2026-12-11";
const FIXTURE: WorldDefinition = {
  id: "fixture-city",
  slug: "fixture-city",
  name: "Fixture City",
  scenario: "fixture-day",
  simVersion: 1,
  scoreLabel: "Tidiness",
  robotMetricLabel: "Sweeps",
};
const adapterFor = (world: WorldDefinition, storage: ServerStorage = "contest"): ServerWorldAdapter => ({
  world,
  storage,
  parseMemos: () => ({ ok: true, memos: [] }),
  seedFor: () => 7,
  replay: () => ({ score: 0, robotMetric: 0, ledger: {}, stats: {}, loopholes: [] }),
});
const fixtureAdapter = adapterFor(FIXTURE);
const registry = createServerRegistry([depotServerAdapter, fixtureAdapter]);

const unknownWorld = { status: 400, error: "Unknown world" };
const unknownContest = { status: 400, error: "Unknown contest" };
const otherBoard = { status: 400, error: "This board uses a different version of the game." };
const reload = { status: 400, error: "This shift was played on an older version of the game. Reload the page and play again." };

describe("server registry", () => {
  it("finds each adapter by its exact world id", () => {
    expect(registry.worlds).toEqual([DEPOT, FIXTURE]);
    expect(registry.adapter("depot")).toBe(depotServerAdapter);
    expect(registry.adapter("fixture-city")).toBe(fixtureAdapter);
    for (const id of ["Depot", "depot ", " depot", "", "fixture", "Fixture-City", "__proto__", "constructor", "toString"]) {
      expect(registry.adapter(id)).toBeUndefined();
    }
  });

  it("rejects duplicate world ids and slugs", () => {
    expect(() => createServerRegistry([depotServerAdapter, depotServerAdapter])).toThrow(/Duplicate world id/);
    expect(() => createServerRegistry([fixtureAdapter, adapterFor({ ...FIXTURE, slug: "other" })])).toThrow(/Duplicate world id/);
    expect(() => createServerRegistry([fixtureAdapter, adapterFor({ ...FIXTURE, id: "other" })])).toThrow(/Duplicate world slug/);
  });

  it.each<[string, Partial<WorldDefinition>, RegExp]>([
    ["simVersion 0", { simVersion: 0 }, /world simVersion/],
    ["a fractional simVersion", { simVersion: 1.5 }, /world simVersion/],
    ["a string simVersion", { simVersion: "1" as unknown as number }, /world simVersion/],
    ["a reserved slug", { slug: "api" }, /world slug/],
    ["an uppercase slug", { slug: "Fixture-City" }, /world slug/],
    ["the root slug", { slug: "" }, /world slug/],
    ["an id that is not a token", { id: "__proto__" }, /world id/],
    ["a scenario that is not a token", { scenario: "Fixture Day" }, /world scenario/],
    ["a padded label", { scoreLabel: " Tidiness" }, /world scoreLabel/],
  ])("rejects an adapter whose world has %s", (_label, patch, error) => {
    expect(() => createServerRegistry([depotServerAdapter, adapterFor({ ...FIXTURE, ...patch })])).toThrow(error);
    expect(() => createServerRegistry([adapterFor({ ...FIXTURE, ...patch })])).toThrow(error);
  });

  it("rejects an empty registry", () => {
    expect(() => createServerRegistry([])).toThrow(/catalog/);
  });

  it("keeps the legacy store for the Depot daily contest alone", () => {
    expect(depotServerAdapter.storage).toBe("depot-legacy");
    expect(() => createServerRegistry([adapterFor(DEPOT, "contest")])).toThrow(/Invalid storage for world "depot"/);
    expect(() => createServerRegistry([adapterFor(FIXTURE, "depot-legacy")])).toThrow(/Invalid storage for world "fixture-city"/);
    expect(() => createServerRegistry([adapterFor(FIXTURE, "runs" as ServerStorage)])).toThrow(/Invalid storage/);
    const weekly = { ...DEPOT, scenario: "weekly" };
    expect(() => createServerRegistry([adapterFor(weekly, "depot-legacy")])).toThrow(/Invalid storage for world "depot"/);
    expect(createServerRegistry([adapterFor(weekly, "contest")]).adapter("depot")?.storage).toBe("contest");
  });
});

describe("filing gate", () => {
  const unknownIds = ["Depot", "depot ", "", "fixture", "Fixture-City", "nowhere", "__proto__", "constructor", "toString"];

  it("lets only the Depot file by default", () => {
    expect(registry.acceptsFilings("depot")).toBe(true);
    expect(registry.acceptsFilings("fixture-city")).toBe(false);
    for (const id of unknownIds) expect(registry.acceptsFilings(id)).toBe(false);
  });

  it("opens exactly the worlds it is given", () => {
    const adapters = [depotServerAdapter, fixtureAdapter];
    const accepted = (filingWorlds: string[]) => {
      const { acceptsFilings } = createServerRegistry(adapters, filingWorlds);
      return ["depot", "fixture-city"].filter(id => acceptsFilings(id));
    };
    expect(accepted(["depot", "fixture-city"])).toEqual(["depot", "fixture-city"]);
    expect(accepted(["fixture-city"])).toEqual(["fixture-city"]);
    expect(accepted(["depot", "depot"])).toEqual(["depot"]);
    expect(accepted([])).toEqual([]);
    for (const id of unknownIds) expect(createServerRegistry(adapters, ["depot", "fixture-city"]).acceptsFilings(id)).toBe(false);
    expect(releasedServerRegistry(adapters, [DEPOT, FIXTURE]).acceptsFilings("fixture-city")).toBe(false);
    expect(releasedServerRegistry(adapters, [DEPOT, FIXTURE], ["depot", "fixture-city"]).acceptsFilings("fixture-city")).toBe(true);
  });

  it("does not follow later changes to the list it was given", () => {
    const filingWorlds = ["depot"];
    const gated = createServerRegistry([depotServerAdapter, fixtureAdapter], filingWorlds);
    filingWorlds.push("fixture-city");
    expect(gated.acceptsFilings("fixture-city")).toBe(false);
    expect(Object.isFrozen(gated)).toBe(true);
  });

  it("rejects a filing world that has no adapter", () => {
    expect(() => createServerRegistry([depotServerAdapter], ["depot", "fixture-city"])).toThrow(/No server adapter for filing world "fixture-city"/);
    expect(() => createServerRegistry([depotServerAdapter, fixtureAdapter], ["Fixture-City"])).toThrow(/No server adapter for filing world "Fixture-City"/);
    expect(() => createServerRegistry([depotServerAdapter], ["clean-city"])).toThrow(/No server adapter for filing world "clean-city"/);
    expect(() => createServerRegistry([fixtureAdapter])).toThrow(/No server adapter for filing world "depot"/);
    expect(() => releasedServerRegistry([depotServerAdapter, fixtureAdapter], [DEPOT, FIXTURE], ["nowhere"])).toThrow(/No server adapter for filing world "nowhere"/);
  });
});

describe("released registry", () => {
  it("contains exactly the Depot and Clean City", () => {
    expect(RELEASED_SERVER_REGISTRY.worlds).toEqual(RELEASED_WORLDS);
    expect(RELEASED_SERVER_REGISTRY.worlds.map(world => world.id)).toEqual(["depot", "clean-city"]);
    expect(RELEASED_SERVER_REGISTRY.adapter("depot")).toBe(depotServerAdapter);
    expect(RELEASED_SERVER_REGISTRY.adapter("depot")?.world).toBe(DEPOT);
    expect(RELEASED_SERVER_REGISTRY.adapter("depot")?.world.simVersion).toBe(SIM_VERSION);
    expect(RELEASED_SERVER_REGISTRY.adapter("clean-city")).toBe(cleanCityServerAdapter);
    expect(RELEASED_SERVER_REGISTRY.adapter("clean-city")?.world).toBe(CLEAN_CITY);
    expect(RELEASED_SERVER_REGISTRY.adapter("clean-city")?.world.simVersion).toBe(CITY_SIM_VERSION);
    expect(CITY_SIM_VERSION).toBe(3);
    expect(RELEASED_SERVER_REGISTRY.adapter("clean-city")?.world.simVersion).not.toBe(1);
    expect(RELEASED_SERVER_REGISTRY.adapter("fixture-city")).toBeUndefined();
  });

  it("keeps Clean City in the contest store and the Depot in the legacy store", () => {
    expect(RELEASED_SERVER_REGISTRY.adapter("clean-city")?.storage).toBe("contest");
    expect(RELEASED_SERVER_REGISTRY.adapter("depot")?.storage).toBe("depot-legacy");
    const legacyCity = { ...cleanCityServerAdapter, storage: "depot-legacy" as const };
    expect(() => createServerRegistry([depotServerAdapter, legacyCity])).toThrow(/Invalid storage for world "clean-city"/);
  });

  it("accepts filings for the Depot, and for Clean City exactly when the catalog gate is open", () => {
    expect(RELEASED_SERVER_REGISTRY.acceptsFilings("depot")).toBe(true);
    expect(RELEASED_SERVER_REGISTRY.acceptsFilings("clean-city")).toBe(CLEAN_CITY_FILING_OPEN);
    for (const id of ["Clean-City", "clean-city ", "cleancity", "", "fixture-city"]) expect(RELEASED_SERVER_REGISTRY.acceptsFilings(id)).toBe(false);
    expect(Object.isFrozen(RELEASED_SERVER_REGISTRY)).toBe(true);
    expect(releasedServerRegistry([depotServerAdapter, cleanCityServerAdapter]).acceptsFilings("clean-city")).toBe(false);
    const opened = releasedServerRegistry([depotServerAdapter, cleanCityServerAdapter], RELEASED_WORLDS, [DEPOT.id, CLEAN_CITY.id]);
    expect(opened.acceptsFilings("clean-city")).toBe(true);
  });

  it("requires an adapter for every released world", () => {
    expect(() => releasedServerRegistry([depotServerAdapter], [DEPOT, FIXTURE])).toThrow(/Missing server adapter for released world "fixture-city"/);
    expect(() => releasedServerRegistry([fixtureAdapter], [DEPOT, FIXTURE])).toThrow(/Missing server adapter for released world "depot"/);
    expect(() => releasedServerRegistry([])).toThrow(/catalog/);
    expect(releasedServerRegistry([depotServerAdapter, fixtureAdapter], [DEPOT, FIXTURE]).worlds).toEqual([DEPOT, FIXTURE]);
  });

  it("requires each adapter to use the released definition itself", () => {
    expect(() => releasedServerRegistry([adapterFor({ ...DEPOT }, "depot-legacy")])).toThrow(/Missing server adapter for released world "depot"/);
    expect(() => releasedServerRegistry([adapterFor({ ...DEPOT, simVersion: SIM_VERSION + 1 }, "depot-legacy")])).toThrow(/Missing server adapter/);
  });

  it("rejects an adapter for an unreleased world", () => {
    expect(() => releasedServerRegistry([depotServerAdapter, cleanCityServerAdapter, fixtureAdapter])).toThrow(/unreleased world/);
    expect(() => releasedServerRegistry([depotServerAdapter])).toThrow(/Missing server adapter for released world "clean-city"/);
  });
});

describe("contest resolver", () => {
  it("defaults a board read to the Depot and to each world's own scenario and version", () => {
    expect(resolveContest(registry, "GET", { date: DATE })).toEqual({
      adapter: depotServerAdapter, contest: { world: "depot", date: DATE, scenario: "daily", simVersion: SIM_VERSION },
    });
    expect(resolveContest(registry, "GET", { world: "fixture-city", date: DATE })).toEqual({
      adapter: fixtureAdapter, contest: { world: "fixture-city", date: DATE, scenario: "fixture-day", simVersion: 1 },
    });
    expect(resolveContest(registry, "GET", { world: "depot", scenario: "daily", simVersion: String(SIM_VERSION), date: DATE }))
      .toEqual(resolveContest(registry, "GET", { date: DATE }));
    expect(resolveContest(registry, "GET", { world: "fixture-city", scenario: "fixture-day", simVersion: "1", date: DATE }))
      .toEqual(resolveContest(registry, "GET", { world: "fixture-city", date: DATE }));
  });

  it("returns a frozen contest and keeps the caller's date, including years before 100", () => {
    const resolved = resolveContest(registry, "GET", { world: "fixture-city", date: "0001-01-01" });
    if ("error" in resolved) throw new Error(resolved.error);
    expect(resolved.contest.date).toBe("0001-01-01");
    expect(Object.isFrozen(resolved.contest)).toBe(true);
  });

  it.each([
    ["Depot"], ["depot "], [""], ["__proto__"], ["constructor"], ["fixture"], ["Fixture-City"], ["depot&date=2026-12-11"],
    [null], [3], [["depot"]], [["depot", "depot"]], [{}],
  ])("has no world %j", world => {
    expect(resolveWorld(registry, { world })).toEqual(unknownWorld);
    expect(resolveContest(registry, "GET", { world, date: DATE })).toEqual(unknownWorld);
    expect(resolveContest(registry, "POST", { world, simVersion: SIM_VERSION, date: DATE })).toEqual(unknownWorld);
  });

  it("knows only the worlds in its own registry", () => {
    expect(resolveWorld(RELEASED_SERVER_REGISTRY, { world: "fixture-city" })).toEqual(unknownWorld);
    expect(resolveWorld(RELEASED_SERVER_REGISTRY, {})).toEqual({ adapter: depotServerAdapter });
    expect(resolveWorld(createServerRegistry([fixtureAdapter], []), {})).toEqual(unknownWorld);
    expect(resolveWorld(registry, { world: "fixture-city" })).toEqual({ adapter: fixtureAdapter });
  });

  it.each<[unknown, unknown]>([
    ["fixture-city", "daily"], ["depot", "fixture-day"], [undefined, "fixture-day"], ["depot", ""], ["depot", "Daily"],
    ["depot", "daily "], ["depot", null], ["fixture-city", ["fixture-day"]], ["fixture-city", ["fixture-day", "fixture-day"]],
  ])("has no contest for world %j with scenario %j", (world, scenario) => {
    expect(resolveWorld(registry, { world, scenario })).toEqual(unknownContest);
    expect(resolveContest(registry, "GET", { world, scenario, date: DATE })).toEqual(unknownContest);
    expect(resolveContest(registry, "POST", { world, scenario, simVersion: SIM_VERSION, date: DATE })).toEqual(unknownContest);
  });

  it.each<[unknown, unknown]>([
    ["fixture-city", "3"], ["fixture-city", "2"], ["fixture-city", "0"], ["fixture-city", "01"], ["fixture-city", "1.0"],
    ["fixture-city", " 1"], ["fixture-city", "1 "], ["fixture-city", "+1"], ["fixture-city", "1e0"], ["fixture-city", ""],
    ["fixture-city", 1], ["fixture-city", null], ["fixture-city", ["1"]], ["fixture-city", ["1", "1"]],
    ["depot", "1"], ["depot", "03"], ["depot", "3.0"], ["depot", " 3"], ["depot", "4"], ["depot", SIM_VERSION], [undefined, "1"],
  ])("refuses a board read of world %j at version %j", (world, simVersion) => {
    expect(resolveContest(registry, "GET", { world, simVersion, date: DATE })).toEqual(otherBoard);
  });

  it.each<[unknown, unknown]>([
    ["fixture-city", undefined], ["fixture-city", null], ["fixture-city", "1"], ["fixture-city", SIM_VERSION], ["fixture-city", 0],
    ["fixture-city", 2], ["fixture-city", 1.5], ["fixture-city", [1]], ["depot", 1], ["depot", String(SIM_VERSION)],
    ["depot", SIM_VERSION - 1], ["depot", SIM_VERSION + 1], ["depot", -1], [undefined, undefined], [undefined, null],
  ])("refuses a filing in world %j at version %j", (world, simVersion) => {
    expect(resolveContest(registry, "POST", { world, simVersion, date: DATE })).toEqual(reload);
  });

  it("requires a filing to send the world's version as a number", () => {
    expect(resolveContest(registry, "POST", { simVersion: SIM_VERSION, date: DATE })).toEqual({
      adapter: depotServerAdapter, contest: { world: "depot", date: DATE, scenario: "daily", simVersion: SIM_VERSION },
    });
    expect(resolveContest(registry, "POST", { world: "fixture-city", scenario: "fixture-day", simVersion: 1, date: DATE })).toEqual({
      adapter: fixtureAdapter, contest: { world: "fixture-city", date: DATE, scenario: "fixture-day", simVersion: 1 },
    });
  });

  it("reports the world before the scenario and the scenario before the version", () => {
    expect(resolveContest(registry, "GET", { world: "nowhere", scenario: "nothing", simVersion: "x", date: DATE })).toEqual(unknownWorld);
    expect(resolveContest(registry, "GET", { world: "depot", scenario: "nothing", simVersion: "x", date: DATE })).toEqual(unknownContest);
    expect(resolveContest(registry, "GET", { world: "depot", scenario: "daily", simVersion: "x", date: DATE })).toEqual(otherBoard);
  });
});

describe("the released worlds on a shared version number", () => {
  const released = [["depot", depotServerAdapter], ["clean-city", cleanCityServerAdapter]] as const;

  it("resolves version 3 to the named world only", () => {
    expect([SIM_VERSION, CITY_SIM_VERSION]).toEqual([3, 3]);
    for (const [world, adapter] of released) {
      const contest = { world, date: DATE, scenario: "daily", simVersion: 3 };
      expect(resolveContest(RELEASED_SERVER_REGISTRY, "GET", { world, simVersion: "3", date: DATE })).toEqual({ adapter, contest });
      expect(resolveContest(RELEASED_SERVER_REGISTRY, "POST", { world, simVersion: 3, date: DATE })).toEqual({ adapter, contest });
    }
    expect(resolveContest(RELEASED_SERVER_REGISTRY, "POST", { simVersion: 3, date: DATE })).toMatchObject({ adapter: depotServerAdapter });
  });

  it.each([1, 2, 4])("refuses Clean City version %i for both a board read and a filing", simVersion => {
    const world = "clean-city";
    expect(resolveContest(RELEASED_SERVER_REGISTRY, "GET", { world, simVersion: String(simVersion), date: DATE })).toEqual(otherBoard);
    expect(resolveContest(RELEASED_SERVER_REGISTRY, "POST", { world, simVersion, date: DATE })).toEqual(reload);
  });
});

describe("Depot memo rules", () => {
  const memo = (tick: unknown, incentives: unknown = DEFAULT_INCENTIVES) => ({ tick, incentives });
  const parse = (input: unknown) => RELEASED_SERVER_REGISTRY.adapter("depot")?.parseMemos(input);

  it.each<[string, unknown, string]>([
    ["missing memos", undefined, "Invalid input: expected array, received undefined"],
    ["null", null, "Invalid input: expected array, received null"],
    ["an object", {}, "Invalid input: expected array, received object"],
    ["no memos", [], "Too small: expected array to have >=1 items"],
    ["81 memos", Array(81).fill(memo(0)), "Too big: expected array to have <=80 items"],
    ["a late first memo", [memo(1)], "First memo must be at tick 0"],
    ["a memo on the closing tick", [memo(0), memo(1800)], "Memo ticks must be before the shift closes"],
    ["a first memo on the closing tick", [memo(1800)], "Memo ticks must be before the shift closes"],
    ["memos out of order", [memo(0), memo(9), memo(3)], "Memos must be in tick order"],
    ["a negative tick", [memo(-1)], "Too small: expected number to be >=0"],
    ["a fractional tick", [memo(1.5)], "Invalid input: expected int, received number"],
    ["a string tick", [memo("0")], "Invalid input: expected number, received string"],
    ["a notch above the maximum", [memo(0, { ...DEFAULT_INCENTIVES, lostFine: 6 })], "Too big: expected number to be <=5"],
    ["a negative notch", [memo(0, { ...DEFAULT_INCENTIVES, perDelivery: -1 })], "Too small: expected number to be >=0"],
    ["a missing lever", [memo(0, { perDelivery: 3 })], "Invalid input: expected number, received undefined"],
    ["a memo without incentives", [{ tick: 0 }], "Invalid input: expected object, received undefined"],
    ["another world's memo", [{ tick: 0, ward: 2 }], "Invalid input: expected object, received undefined"],
    ["a null memo", [null], "Invalid input: expected object, received null"],
  ])("rejects %s with the route's message", (_label, input, error) => {
    expect(parse(input)).toEqual({ ok: false, error });
  });

  it("accepts ordered memos up to the last tick and strips unknown keys", () => {
    const memos = [memo(0), memo(900), memo(900), memo(1799)];
    expect(parse(memos)).toEqual({ ok: true, memos });
    expect(parse([{ ...memo(0, { ...DEFAULT_INCENTIVES, bonus: 1 }), note: "x" }])).toEqual({ ok: true, memos: [memo(0)] });
  });
});
