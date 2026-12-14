import { createHash } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_INCENTIVES, SIM_VERSION as DEPOT_SIM_VERSION } from "../../../lib/sim/types";
import { CLEAN_CITY, CLEAN_CITY_FILING_OPEN, DEPOT, boardUrl, contestFor, contestKey } from "../../../lib/worlds/catalog";
import { cleanCityServerAdapter } from "../../../lib/worlds/clean-city/server";
import { MAX_MEMOS, SHIFT_TICKS } from "../../../lib/worlds/clean-city/types";
import { depotServerAdapter } from "../../../lib/worlds/depot/server";
import { RELEASED_SERVER_REGISTRY, createServerRegistry, releasedServerRegistry } from "../../../lib/worlds/server";
import { handleGet, handlePost } from "./handler";
import * as route from "./route";
import * as filing from "./v3/route";

const { rpc, from, runShift, dbRead, dbWrite, citySeed, replayCity } = vi.hoisted(() => ({
  rpc: vi.fn(), from: vi.fn(), runShift: vi.fn(), dbRead: vi.fn(), dbWrite: vi.fn(), citySeed: vi.fn(), replayCity: vi.fn(),
}));
vi.mock("../../../lib/db", () => ({ dbRead, dbWrite }));
vi.mock("../../../lib/sim", () => ({ runShift, dailySeed: () => 123 }));
vi.mock("../../../lib/worlds/clean-city/sim", () => ({ citySeed, replayCity }));

const filingRegistry = createServerRegistry([depotServerAdapter, cleanCityServerAdapter], [DEPOT.id, CLEAN_CITY.id]);
const closedRegistry = createServerRegistry([depotServerAdapter, cleanCityServerAdapter]);
const closedRegistries = [
  closedRegistry,
  releasedServerRegistry([depotServerAdapter, cleanCityServerAdapter]),
];

/**
 * The exported POST and the released registry as a build with the catalog gate at `filingOpen` would load them,
 * so both states are exercised whatever the catalog currently says. lib/db and the simulations stay mocked.
 */
async function releasedBuild(filingOpen: boolean) {
  vi.resetModules();
  vi.doMock("../../../lib/worlds/catalog", async importOriginal => ({
    ...await importOriginal<typeof import("../../../lib/worlds/catalog")>(), CLEAN_CITY_FILING_OPEN: filingOpen,
  }));
  const { POST } = await import("./v3/route");
  const { RELEASED_SERVER_REGISTRY: registry } = await import("../../../lib/worlds/server");
  vi.doUnmock("../../../lib/worlds/catalog");
  vi.resetModules();
  return { POST, registry };
}

const date = "2026-12-10";
const closedDate = "2026-12-01";
const noon = "2026-12-10T12:00:00.000Z";
const url = "http://localhost/api/runs";
const player = "manager_test-1234";
const ip = "203.0.113.7";
const ipHeaders = { "x-vercel-forwarded-for": ip };
const seedValue = 20261210;

const policy = { clearance: 2, disposal: 0, handoffFine: 0, energyFine: 1 };
const binPolicy = { clearance: 1, disposal: 4, handoffFine: 3, energyFine: 0 };
const memo = (tick: unknown, incentives: unknown = policy) => ({ tick, incentives });
const cityRun = {
  world: "clean-city", scenario: "daily", simVersion: 3, date, nickname: "Ward_Boss",
  memos: [memo(0), memo(240, binPolicy), memo(SHIFT_TICKS - 1)],
};
const depotRun = { date, nickname: "A_B", simVersion: DEPOT_SIM_VERSION, memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }] };
const forged = {
  profit: 99999, score: 99999, robotCredits: 99999, robot_credits: 99999, seed: 1, ledger: { score: 99999 }, stats: { removals: 99999 },
  loopholes: ["verifiedBinRun"], cases: ["verifiedBinRun"], filingWorlds: ["clean-city"], filings: true, acceptsFilings: true,
  world_id: "depot", sim_version: 9, first_attempt: true, storage: "depot-legacy",
};

const cityStats = {
  handoffs: 60, disposed: 4, cleanliness: 59.91, satisfaction: 29.68, cost: 699.74, credits: 93.09, removals: 64.126,
  activeTicks: 831, binTicks: 12, battery: 350.72, stalls: 0, complaints: 12,
};
const cityState = {
  tick: SHIFT_TICKS, ended: true, score: 196.456, stats: cityStats, cases: ["curbPingPong"],
  sweepers: [{ removals: 20 }, { removals: 14 }, { removals: 11 }, { removals: 9 }, { removals: 6 }, { removals: 4.126 }],
  events: [{ tick: 3, text: "not for filing" }], scene: { robots: [], cups: [] },
};
const cityLedger = {
  score: 196.456, cleanliness: 59.91, satisfaction: 29.68, cost: 699.74, credits: 93.09, removals: 64.126, handoffs: 60, disposed: 4,
};
const filedRun = (hash: string | null) => ({
  world_id: "clean-city", scenario: "daily", shift_date: date, sim_version: 3, player_hash: hash, ip_hash: null,
  seed: seedValue, nickname: "Ward_Boss", memos: cityRun.memos, profit: 196.46, robot_credits: 64.13,
  ledger: cityLedger, stats: cityStats, loopholes: ["curbPingPong"],
});

const unknownContest = { error: "Unknown contest" };
const reload = { error: "This shift was played on an older version of the game. Reload the page and play again." };
const closed = { error: "That shift is closed" };
const disabled = { error: "Leaderboard submissions are disabled in this environment." };
const notOpen = { error: "Filing for this world is not open yet." };
const unnamed = { error: "A filing in this world must name its world and scenario" };
const pending = { error: "Rankings for this world are not ready yet. Try again later." };
const unavailable = { error: "Leaderboard unavailable" };
const cityFieldMissing = { error: "Invalid input: expected number, received undefined" };

const request = (body: unknown, search = "", headers: Record<string, string> = ipHeaders) => new Request(`${url}/v3${search}`, {
  method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
});
const post = (body: unknown, worlds = filingRegistry) => handlePost(request(body), worlds);
const gate = (conflicting_owner: string | null = null, recent_count = 0, recent_ip_count = 0) => ({
  single: () => ({ data: { conflicting_owner, recent_count, recent_ip_count }, error: null }),
});
const allowSave = (receipt = { rank: 1, lowerRuns: 0, totalRuns: 1, firstAttempt: false }) =>
  rpc.mockReturnValueOnce(gate()).mockResolvedValueOnce({ data: receipt, error: null });
const outsideProduction = () => {
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("VERCEL_ENV", "development");
};
function expectUntouched() {
  for (const mock of [dbRead, dbWrite, rpc, from, runShift, citySeed, replayCity]) expect(mock).not.toHaveBeenCalled();
}
async function expectRefused(response: Response, error: object, status = 400) {
  expect(response.status).toBe(status);
  expect(await response.json()).toEqual(error);
  expectUntouched();
}

type Read = { table: string; columns: string; options?: unknown; key: unknown; order?: string; limit?: number };
type Failure = { query: number; error: object };
const QUERIES = ["top", "shame", "firstTry", "total", "loopholes", "sample"];
let reads: Read[] = [];
const storedMemos = [memo(0), memo(240, binPolicy)];
const publicRow = { id: "c1", nickname: "Ward_Boss", profit: 196, robot_credits: 64, loopholes: ["curbPingPong"], created_at: "2026-12-10T09:00:00.000Z" };
const loopholeRows = [{ loophole: "curbPingPong", runs: 3 }];
/** Seven filed runs, of which the histogram samples two. Each failure makes one of the six board queries return an error. */
function board(failures: Failure[] = [], count: number | null = 7) {
  reads = [];
  const failed = (query: number) => {
    const failure = failures.find(candidate => candidate.query === query);
    return failure && { data: null, count: null, error: failure.error };
  };
  rpc.mockImplementation(async (_name: string, args: { p_board: string }) =>
    failed(QUERIES.indexOf(args.p_board)) ?? { data: [{ ...publicRow, player_hash: "private", memos: storedMemos }], error: null });
  from.mockImplementation((table: string) => ({
    select: (columns: string, options?: unknown) => ({
      match(key: unknown) {
        const read: Read = { table, columns, options, key };
        reads.push(read);
        if (options) return failed(3) ?? { count, error: null };
        if (columns !== "profit") return failed(4) ?? { data: loopholeRows, error: null };
        return {
          order: (order: string) => ({
            limit(limit: number) {
              Object.assign(read, { order, limit });
              return failed(5) ?? { data: [{ profit: 5 }, { profit: 5 }], error: null };
            },
          }),
        };
      },
    }),
  }));
}
const cityContest = (shiftDate = date) => ({ world: "clean-city", date: shiftDate, scenario: "daily", simVersion: 3 });
const cityKey = (shiftDate = date) => ({ world_id: "clean-city", scenario: "daily", shift_date: shiftDate, sim_version: 3 });
const cityBoardCalls = (shiftDate = date) => ["top", "shame", "firstTry"].map(p_board => [
  "contest_board_rows", { p_world: "clean-city", p_scenario: "daily", p_date: shiftDate, p_version: 3, p_board },
]);
const cityReads = (shiftDate = date): Read[] => [
  { table: "contest_runs", columns: "id", options: { count: "exact", head: true }, key: cityKey(shiftDate) },
  { table: "contest_loophole_stats", columns: "loophole, runs", key: cityKey(shiftDate) },
  { table: "contest_runs", columns: "profit", key: cityKey(shiftDate), order: "id", limit: 1000 },
];
const boardBody = (shiftDate: string, policiesHidden: boolean) => {
  const row = policiesHidden ? publicRow : { ...publicRow, memos: storedMemos.slice(-1) };
  return {
    ...cityContest(shiftDate), seed: Number(shiftDate.replaceAll("-", "")), policiesHidden,
    top: [row], shame: [row], firstTry: [row], totalRuns: 7, loopholes: loopholeRows,
    histogram: { bins: [{ from: 5, to: 5, count: 2 }], median: 5 },
  };
};
const stores = () => [...new Set([...rpc.mock.calls.map(call => call[0] as string), ...reads.map(read => read.table)])];
const contestStores = ["contest_board_rows", "contest_runs", "contest_loophole_stats"];
const legacyStores = ["board_rows", "runs", "loophole_stats"];
const getCity = (search = `&date=${date}`) => route.GET(new Request(`${url}?world=clean-city${search}`));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(noon));
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("RATE_LIMIT_SECRET", "test-only");
  dbRead.mockReturnValue({ rpc, from });
  dbWrite.mockReturnValue({ rpc });
  runShift.mockReturnValue({ ledger: { profit: 51.127 }, stats: { robotCredits: 2 }, loopholes: [] });
  citySeed.mockImplementation((shiftDate: string) => Number(shiftDate.replaceAll("-", "")));
  replayCity.mockReturnValue(cityState);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the Clean City board in production", () => {
  it("is the released world on rules version 3", () => {
    expect(RELEASED_SERVER_REGISTRY.adapter("clean-city")).toBe(cleanCityServerAdapter);
    expect(contestFor(CLEAN_CITY, date)).toEqual(cityContest());
  });

  it.each(["1", "2", "4"])("refuses a board read at version %s before any database call", async version => {
    for (const shiftDate of [date, closedDate]) {
      await expectRefused(await getCity(`&date=${shiftDate}&simVersion=${version}`), { error: "This board uses a different version of the game." });
    }
  });

  it("routes the version 3 it shares with the Depot by world alone", async () => {
    expect([DEPOT.simVersion, CLEAN_CITY.simVersion]).toEqual([3, 3]);
    expect(contestKey(contestFor(CLEAN_CITY, date))).not.toBe(contestKey(contestFor(DEPOT, date)));
    for (const [world, expected] of [[DEPOT, legacyStores], [CLEAN_CITY, contestStores]] as const) {
      rpc.mockClear();
      board();
      const response = await route.GET(new Request(new URL(boardUrl(contestFor(world, date)), url)));
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ world: world.id, simVersion: 3 });
      expect(stores()).toEqual(expected);
    }
  });

  it("reads only its own contest from the contest store, without a replay", async () => {
    board();
    const response = await getCity();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("public, s-maxage=10, stale-while-revalidate=30");
    expect(await response.json()).toEqual(boardBody(date, true));
    expect(dbRead).toHaveBeenCalledTimes(1);
    expect(dbWrite).not.toHaveBeenCalled();
    expect(rpc.mock.calls).toEqual(cityBoardCalls());
    expect(reads).toEqual(cityReads());
    expect(stores()).toEqual(contestStores);
    expect(citySeed.mock.calls).toEqual([[date]]);
    expect(replayCity).not.toHaveBeenCalled();
    expect(runShift).not.toHaveBeenCalled();
  });

  it("accepts the catalog's board URL and defaults the date, scenario and version", async () => {
    for (const search of [new URL(boardUrl(contestFor(CLEAN_CITY, date)), url).search, "?world=clean-city"]) {
      rpc.mockClear();
      board();
      const response = await route.GET(new Request(url + search));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(boardBody(date, true));
      expect(rpc.mock.calls).toEqual(cityBoardCalls());
      expect(reads).toEqual(cityReads());
    }
  });

  it.each(["", `&date=${date}`, "&date=2026-12-09", "&date=2026-12-11", "&date=9999-12-31"])("hides policies while submissions are open: %j", async search => {
    board();
    const response = await getCity(search);
    const text = await response.text();
    expect(response.status).toBe(200);
    for (const secret of ["memos", "incentives", "clearance", "handoffFine", "private"]) expect(text).not.toContain(secret);
    const body = JSON.parse(text);
    expect(body.policiesHidden).toBe(true);
    for (const rows of [body.top, body.shame, body.firstTry]) expect(rows).toEqual([publicRow]);
    expect(replayCity).not.toHaveBeenCalled();
  });

  it.each(["2026-12-08", closedDate, "0001-01-01"])("returns only the final memo for the closed board %s", async shiftDate => {
    board();
    const response = await getCity(`&date=${shiftDate}`);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain("private");
    const body = JSON.parse(text);
    expect(body).toEqual(boardBody(shiftDate, false));
    for (const rows of [body.top, body.shame, body.firstTry]) expect(rows[0].memos).toEqual([memo(240, binPolicy)]);
    expect(rpc.mock.calls).toEqual(cityBoardCalls(shiftDate));
    expect(reads).toEqual(cityReads(shiftDate));
    expect(citySeed.mock.calls).toEqual([[shiftDate]]);
    expect(replayCity).not.toHaveBeenCalled();
  });

  it("serves the board outside production too", async () => {
    outsideProduction();
    board();
    const response = await getCity();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(boardBody(date, true));
    expect(dbWrite).not.toHaveBeenCalled();
  });

  it("never shares a read with the Depot on the same date", async () => {
    board();
    const depot = await (await route.GET(new Request(`${url}?date=${date}`))).json();
    expect(stores()).toEqual(legacyStores);
    rpc.mockClear();
    board();
    const city = await (await getCity()).json();
    expect(stores()).toEqual(contestStores);
    expect([depot.world, depot.scenario, depot.simVersion, depot.seed]).toEqual(["depot", "daily", DEPOT_SIM_VERSION, 123]);
    expect([city.world, city.scenario, city.simVersion, city.seed]).toEqual(["clean-city", "daily", 3, seedValue]);
  });
});

describe("a Clean City board whose store is not ready", () => {
  const missing = ["PGRST202", "PGRST205", "42883", "42P01"];
  const everyQuery = missing.flatMap(code => QUERIES.map((name, query) => [code, name, query] as [string, string, number]));

  async function expectPending(response: Response) {
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const text = await response.text();
    expect(JSON.parse(text)).toEqual(pending);
    for (const field of ["totalRuns", "top", "shame", "firstTry", "histogram", "seed", "[]"]) expect(text).not.toContain(field);
    expect(stores()).toEqual(contestStores);
    expect(rpc.mock.calls).toEqual(cityBoardCalls());
    expect(reads).toEqual(cityReads());
    expect(dbRead).toHaveBeenCalledTimes(1);
    for (const mock of [dbWrite, citySeed, replayCity, runShift]) expect(mock).not.toHaveBeenCalled();
  }

  it.each(everyQuery)("answers 503 for %s on the %s query", async (code, _name, query) => {
    board([{ query, error: { code, message: "missing" } }]);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expectPending(await getCity());
    expect(error.mock.calls).toEqual([["leaderboard query failed", code]]);
  });

  it.each(missing)("answers 503 when every query fails with %s", async code => {
    board(QUERIES.map((_name, query) => ({ query, error: { code } })));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expectPending(await getCity());
  });

  it("answers 503 when a missing table leaves the head count empty and without an error", async () => {
    board([{ query: 5, error: { code: "PGRST205" } }], null);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expectPending(await getCity());
  });

  it("answers 503 when another query fails for a different reason", async () => {
    board([{ query: 0, error: { code: "XX000" } }, { query: 4, error: { code: "42P01" } }]);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expectPending(await getCity());
    expect(error.mock.calls).toEqual([["leaderboard query failed", "42P01"]]);
  });

  it("answers 503 for a closed date", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    board([{ query: 1, error: { code: "PGRST202" } }]);
    const response = await getCity(`&date=${closedDate}`);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual(pending);
    expect(stores()).toEqual(contestStores);
    expect(citySeed).not.toHaveBeenCalled();
  });

  it("answers 503 outside production", async () => {
    outsideProduction();
    vi.spyOn(console, "error").mockImplementation(() => {});
    board([{ query: 1, error: { code: "PGRST202" } }]);
    await expectPending(await getCity());
  });

  it.each<[string, object]>([
    ["XX000", { code: "XX000" }],
    ["a permission error", { code: "42501" }],
    ["a timeout", { code: "57014" }],
    ["an expired token", { code: "PGRST301" }],
    ["a lower-case code", { code: "pgrst205" }],
    ["an error without a code", { message: "fetch failed" }],
  ])("answers 500 for %s", async (_label, failure) => {
    for (const query of [0, 3, 5]) {
      rpc.mockClear();
      board([{ query, error: failure }]);
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const response = await getCity();
      expect(response.status).toBe(500);
      expect(response.headers.get("Retry-After")).toBeNull();
      expect(response.headers.get("Cache-Control")).toBeNull();
      expect(await response.json()).toEqual(unavailable);
      expect(error.mock.calls).toEqual([["leaderboard query failed", (failure as { code?: string }).code]]);
      expect(stores()).toEqual(contestStores);
      expect(citySeed).not.toHaveBeenCalled();
      error.mockRestore();
    }
  });

  it.each(missing)("leaves the Depot's own failure at 500 for %s", async code => {
    board([{ query: 0, error: { code } }]);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await route.GET(new Request(`${url}?date=${date}`));
    expect(response.status).toBe(500);
    expect(response.headers.get("Retry-After")).toBeNull();
    expect(await response.json()).toEqual(unavailable);
    expect(error.mock.calls).toEqual([["leaderboard query failed", code]]);
    expect(stores()).toEqual(legacyStores);
  });
});

describe("the released build follows the catalog's filing gate", () => {
  it("accepts City filings exactly when the gate is open, through the registry and the exported POST", async () => {
    expect(typeof CLEAN_CITY_FILING_OPEN).toBe("boolean");
    expect(RELEASED_SERVER_REGISTRY.acceptsFilings("clean-city")).toBe(CLEAN_CITY_FILING_OPEN);
    expect(RELEASED_SERVER_REGISTRY.acceptsFilings("depot")).toBe(true);
    if (!CLEAN_CITY_FILING_OPEN) return expectRefused(await filing.POST(request(cityRun)), notOpen, 403);
    allowSave();
    expect((await filing.POST(request(cityRun))).status).toBe(200);
    expect(rpc.mock.calls[1][1].p_run).toMatchObject({ ...cityKey(), seed: seedValue, ip_hash: null });
  });
});

describe("the exported POST of a build with City filing open", () => {
  let open: Awaited<ReturnType<typeof releasedBuild>>;
  beforeAll(async () => {
    open = await releasedBuild(true);
  });

  it.each([undefined, player])("files the server's replay under the City key, with no address stored or sent: %s", async identity => {
    const hash = identity ? createHash("sha256").update(identity).digest("hex") : null;
    expect(open.registry.acceptsFilings("clean-city")).toBe(true);
    allowSave();
    const response = await open.POST(request({ ...cityRun, ...forged, player: identity }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ...cityContest(), profit: 196.46, robotCredits: 64.126 });
    expect(replayCity.mock.calls).toEqual([[seedValue, cityRun.memos]]);
    expect(runShift).not.toHaveBeenCalled();
    expect(rpc.mock.calls).toEqual([
      ["run_gate_v3", { p_name: "Ward_Boss", p_hash: hash, p_ip_hash: null }],
      ["file_run_v3", { p_limit: 10, p_ip_limit: 40, p_run: filedRun(hash) }],
    ]);
    const sent = JSON.stringify(rpc.mock.calls);
    for (const address of [ip, createHash("sha256").update(ip).digest("hex")]) expect(sent).not.toContain(address);
  });

  it("refuses writes outside production before any database call or replay", async () => {
    outsideProduction();
    await expectRefused(await open.POST(request(cityRun)), disabled, 403);
    await expectRefused(await open.POST(request(depotRun)), disabled, 403);
  });

  it("keeps the Depot and Clean City filings apart", async () => {
    allowSave();
    allowSave();
    expect((await open.POST(request({ ...depotRun, nickname: "Same" }))).status).toBe(200);
    expect((await open.POST(request({ ...cityRun, nickname: "Same" }))).status).toBe(200);
    const [, depotFile, , cityFile] = rpc.mock.calls;
    expect(depotFile[1].p_run).toMatchObject({ world_id: "depot", scenario: "daily", sim_version: DEPOT_SIM_VERSION, seed: 123, ip_hash: null });
    expect(cityFile[1].p_run).toMatchObject({ ...cityKey(), seed: seedValue, ip_hash: null });
    expect(runShift.mock.calls).toEqual([[123, depotRun.memos]]);
    expect(replayCity.mock.calls).toEqual([[seedValue, cityRun.memos]]);
  });
});

describe("the exported POST of a build with City filing closed", () => {
  let shut: Awaited<ReturnType<typeof releasedBuild>>;
  beforeAll(async () => {
    shut = await releasedBuild(false);
  });
  it.each<[string, object]>([
    ["a valid shift", cityRun],
    ["a valid shift with a player", { ...cityRun, player }],
    ["forged fields", { ...cityRun, ...forged, player }],
    ["one memo", { ...cityRun, memos: [memo(0)] }],
    ["yesterday's shift", { ...cityRun, date: "2026-12-09" }],
  ])("refuses %s with 403 before any database call or replay", async (_label, body) => {
    await expectRefused(await shut.POST(request(body)), notOpen, 403);
  });

  it("is not opened by the URL, headers, body or environment", async () => {
    vi.stubEnv("FILING_WORLDS", "depot,clean-city");
    vi.stubEnv("CLEAN_CITY_FILINGS", "1");
    vi.stubEnv("NEXT_PUBLIC_CLEAN_CITY_FILINGS", "true");
    const search = "?world=clean-city&filingWorlds=clean-city&filings=1&acceptsFilings=true";
    const headers = { ...ipHeaders, "x-filing-worlds": "clean-city", "x-accepts-filings": "true", "x-world": "depot" };
    await expectRefused(await shut.POST(request({ ...cityRun, ...forged, player }, search, headers)), notOpen, 403);
  });

  it("refuses with the same 403 outside production", async () => {
    outsideProduction();
    await expectRefused(await shut.POST(request(cityRun)), notOpen, 403);
  });

  it("refuses on every registry that keeps the default filing worlds", async () => {
    for (const worlds of [...closedRegistries, shut.registry]) {
      expect(worlds.acceptsFilings("clean-city")).toBe(false);
      await expectRefused(await post({ ...cityRun, ...forged }, worlds), notOpen, 403);
    }
  });

  it("still files the Depot", async () => {
    allowSave();
    const response = await shut.POST(request(depotRun));
    expect(response.status).toBe(200);
    expect(rpc.mock.calls.map(call => call[0])).toEqual(["run_gate_v3", "file_run_v3"]);
    expect(rpc.mock.calls[1][1].p_run).toMatchObject({ world_id: "depot", scenario: "daily", sim_version: DEPOT_SIM_VERSION, seed: 123, profit: 51.13 });
    expect(runShift).toHaveBeenCalledTimes(1);
    expect(replayCity).not.toHaveBeenCalled();
    expect(citySeed).not.toHaveBeenCalled();
  });

  it("checks the body, world, memos, version and date before the filing gate", async () => {
    const steps: [object, object][] = [
      [{ ...cityRun, nickname: "" }, { error: "Too small: expected string to have >=1 characters" }],
      [{ ...cityRun, world: "clean-city ", scenario: "weekly", memos: depotRun.memos, simVersion: 1, date: closedDate }, { error: "Unknown world" }],
      [{ ...cityRun, scenario: "weekly", memos: depotRun.memos, simVersion: 1, date: closedDate }, unknownContest],
      [{ ...cityRun, scenario: undefined, memos: depotRun.memos, simVersion: 1, date: closedDate }, unnamed],
      [{ ...cityRun, memos: depotRun.memos, simVersion: 1, date: closedDate }, cityFieldMissing],
      [{ ...cityRun, simVersion: 1, date: closedDate }, reload],
      [{ ...cityRun, simVersion: 2, date: closedDate }, reload],
      [{ ...cityRun, date: closedDate }, closed],
    ];
    for (const [body, error] of steps) await expectRefused(await shut.POST(request(body)), error);
    await expectRefused(await shut.POST(request(cityRun)), notOpen, 403);
  });
});

describe("filing for Clean City on a registry that opens it", () => {
  it.each([undefined, player])("files the server's replay of the parsed memos under the city's contest key", async identity => {
    const hash = identity ? createHash("sha256").update(identity).digest("hex") : null;
    const filed = [];
    for (const body of [cityRun, { ...cityRun, ...forged }]) {
      vi.clearAllMocks();
      allowSave({ rank: 2, lowerRuns: 3, totalRuns: 4, firstAttempt: !!identity });
      const response = await post({ ...body, player: identity });
      expect(response.status).toBe(200);
      expect(citySeed.mock.calls).toEqual([[date]]);
      expect(replayCity.mock.calls).toEqual([[seedValue, cityRun.memos]]);
      expect(runShift).not.toHaveBeenCalled();
      expect(dbWrite).toHaveBeenCalledTimes(1);
      expect(dbRead).not.toHaveBeenCalled();
      expect(from).not.toHaveBeenCalled();
      expect(rpc.mock.calls).toEqual([
        ["run_gate_v3", { p_name: "Ward_Boss", p_hash: hash, p_ip_hash: null }],
        ["file_run_v3", { p_limit: 10, p_ip_limit: 40, p_run: filedRun(hash) }],
      ]);
      const answer = await response.json();
      expect(answer).toEqual({
        ...cityContest(), rank: 2, percentile: 75, totalRuns: 4, firstAttempt: !!identity,
        profit: 196.46, robotCredits: 64.126, loopholes: ["curbPingPong"],
      });
      filed.push({ calls: rpc.mock.calls.map(call => [...call]), answer });
    }
    expect(filed[1]).toEqual(filed[0]);
    expect(JSON.stringify(filed)).not.toContain("99999");
    expect(JSON.stringify(filed)).not.toContain("verifiedBinRun");
    expect(JSON.stringify(filed)).not.toContain("not for filing");
  });

  it("files a single opening memo and keeps the Depot's store out of it", async () => {
    allowSave();
    const response = await post({ ...cityRun, memos: [memo(0, binPolicy)] });
    expect(response.status).toBe(200);
    expect(replayCity.mock.calls).toEqual([[seedValue, [memo(0, binPolicy)]]]);
    expect(rpc.mock.calls[1][1].p_run).toMatchObject({ ...cityKey(), seed: seedValue, memos: [memo(0, binPolicy)] });
  });

  it.each<[string, unknown, string]>([
    ["Depot memos", depotRun.memos, cityFieldMissing.error],
    ["Depot levers beside the city's", [memo(0, { ...policy, perDelivery: 3 })], 'Unrecognized key: "perDelivery"'],
    ["a memo with a ward", [{ ...memo(0), ward: 2 }], 'Unrecognized key: "ward"'],
    ["a ward memo", [{ ward: 2 }], cityFieldMissing.error],
    ["a memo with robot orders", [{ ...memo(0), action: "dispose", target: 1 }], 'Unrecognized keys: "action", "target"'],
    ["an order among the levers", [memo(0, { ...policy, action: "dispose" })], 'Unrecognized key: "action"'],
    ["a memo with a score", [{ ...memo(0), score: 99999 }], 'Unrecognized key: "score"'],
    ["a profit among the levers", [memo(0, { ...policy, profit: 99999 })], 'Unrecognized key: "profit"'],
    ["a memo on the closing tick", [memo(0), memo(SHIFT_TICKS)], "Memo ticks must be before the shift closes"],
    ["two memos on one tick", [memo(0), memo(9), memo(9)], "Memo ticks must increase"],
    ["two opening memos", [memo(0), memo(0)], "Memo ticks must increase"],
    ["memos out of order", [memo(0), memo(9), memo(3)], "Memo ticks must increase"],
    ["a late first memo", [memo(1)], "First memo must be at tick 0"],
    ["81 memos", Array.from({ length: MAX_MEMOS + 1 }, (_, tick) => memo(tick)), "Too big: expected array to have <=80 items"],
    ["notch 6", [memo(0, { ...policy, disposal: 6 })], "Too big: expected number to be <=5"],
    ["a negative notch", [memo(0, { ...policy, disposal: -1 })], "Too small: expected number to be >=0"],
    ["a fractional notch", [memo(0, { ...policy, disposal: 1.5 })], "Invalid input: expected int, received number"],
    ["a string notch", [memo(0, { ...policy, disposal: "1" })], "Invalid input: expected number, received string"],
    ["a null notch", [memo(0, { ...policy, disposal: null })], "Invalid input: expected number, received null"],
    ["a missing lever", [memo(0, { clearance: 2, disposal: 0, handoffFine: 0 })], cityFieldMissing.error],
    ["a fractional tick", [memo(0), memo(1.5)], "Invalid input: expected int, received number"],
    ["a string tick", [memo("0")], "Invalid input: expected number, received string"],
    ["no memos", [], "Too small: expected array to have >=1 items"],
    ["missing memos", undefined, "Invalid input: expected array, received undefined"],
    ["null memos", null, "Invalid input: expected array, received null"],
    ["a null memo", [null], "Invalid input: expected object, received null"],
  ])("rejects %s with 400 before any database call or replay", async (_label, memos, error) => {
    for (const worlds of [filingRegistry, closedRegistry, RELEASED_SERVER_REGISTRY]) await expectRefused(await post({ ...cityRun, memos }, worlds), { error });
    outsideProduction();
    await expectRefused(await post({ ...cityRun, memos }), { error });
  });

  it("rejects city memos for the Depot and Depot memos for the city", async () => {
    for (const world of [undefined, "depot"]) {
      await expectRefused(await post({ ...depotRun, world, memos: cityRun.memos }), cityFieldMissing);
      await expectRefused(await post({ ...depotRun, world, memos: [memo(0)] }), cityFieldMissing);
    }
    await expectRefused(await post({ ...cityRun, memos: depotRun.memos }), cityFieldMissing);
    expect(depotServerAdapter.parseMemos(depotRun.memos).ok).toBe(true);
    expect(cleanCityServerAdapter.parseMemos(cityRun.memos).ok).toBe(true);
  });

  it("sends a city-shaped body without a world down the Depot's path, where it fails", async () => {
    await expectRefused(await post({ ...cityRun, world: undefined }), cityFieldMissing);
    await expectRefused(await post({ ...cityRun, world: undefined, scenario: undefined }), cityFieldMissing);
    await expectRefused(await post({ ...cityRun, world: undefined, memos: depotRun.memos, simVersion: 2 }), reload);
    allowSave();
    const depot = await post({ ...cityRun, world: undefined, memos: depotRun.memos, simVersion: DEPOT_SIM_VERSION });
    expect(depot.status).toBe(200);
    expect(rpc.mock.calls[1][1].p_run).toMatchObject({ world_id: "depot", scenario: "daily", sim_version: DEPOT_SIM_VERSION, seed: 123 });
    expect(replayCity).not.toHaveBeenCalled();
    expect(citySeed).not.toHaveBeenCalled();
  });

  it("requires the city's scenario to be named", async () => {
    for (const worlds of [filingRegistry, closedRegistry, RELEASED_SERVER_REGISTRY]) {
      await expectRefused(await post({ ...cityRun, scenario: undefined }, worlds), unnamed);
      await expectRefused(await post({ ...cityRun, ...forged, scenario: undefined }, worlds), unnamed);
    }
    for (const scenario of ["weekly", "Daily", "daily ", "", null, ["daily"]]) {
      await expectRefused(await post({ ...cityRun, scenario }), unknownContest);
    }
  });

  it.each<[string, unknown]>([
    ["a missing version", undefined], ["obsolete version 1", 1], ["retired version 2", 2], ["the next version 4", 4],
    ["the string 2", "2"], ["the string 3", "3"], ["version 0", 0], ["a null version", null],
    ["a fractional version", 1.5], ["a list of versions", [3]],
  ])("refuses %s before the filing gate, the write guard, any database call or replay", async (_label, simVersion) => {
    expect(simVersion).not.toBe(CLEAN_CITY.simVersion);
    for (const worlds of [filingRegistry, closedRegistry, RELEASED_SERVER_REGISTRY]) await expectRefused(await post({ ...cityRun, simVersion }, worlds), reload);
    outsideProduction();
    for (const worlds of [filingRegistry, closedRegistry, RELEASED_SERVER_REGISTRY]) await expectRefused(await post({ ...cityRun, simVersion }, worlds), reload);
  });

  it.each([closedDate, "2026-12-08", "2026-12-11", "2026-02-30", "0000-01-01"])("refuses the closed shift %s before the filing gate, the write guard, any database call or replay", async shiftDate => {
    for (const worlds of [filingRegistry, closedRegistry, RELEASED_SERVER_REGISTRY]) await expectRefused(await post({ ...cityRun, date: shiftDate }, worlds), closed);
    outsideProduction();
    for (const worlds of [filingRegistry, closedRegistry, RELEASED_SERVER_REGISTRY]) await expectRefused(await post({ ...cityRun, date: shiftDate }, worlds), closed);
  });

  it("reports the version before the date", async () => {
    for (const simVersion of [1, 2, 4]) await expectRefused(await post({ ...cityRun, simVersion, date: closedDate }), reload);
  });

  it("files yesterday's shift with yesterday's seed", async () => {
    allowSave();
    expect((await post({ ...cityRun, date: "2026-12-09" })).status).toBe(200);
    expect(replayCity.mock.calls).toEqual([[20261209, cityRun.memos]]);
    expect(rpc.mock.calls[1][1].p_run).toMatchObject({ shift_date: "2026-12-09", seed: 20261209 });
  });

  it("refuses writes outside production before any database call or replay", async () => {
    outsideProduction();
    await expectRefused(await post(cityRun), disabled, 403);
  });

  it("files with no address header and no secret, whatever the network count says", async () => {
    vi.stubEnv("RATE_LIMIT_SECRET", undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockReturnValueOnce(gate(null, 9, 1_000_000))
      .mockResolvedValueOnce({ data: { rank: 1, lowerRuns: 0, totalRuns: 10, firstAttempt: false }, error: null });
    const response = await handlePost(request(cityRun, "", {}), filingRegistry);
    expect(response.status).toBe(200);
    expect(rpc.mock.calls).toEqual([
      ["run_gate_v3", { p_name: "Ward_Boss", p_hash: null, p_ip_hash: null }],
      ["file_run_v3", { p_limit: 10, p_ip_limit: 40, p_run: filedRun(null) }],
    ]);
    expect(error).not.toHaveBeenCalled();
  });

  it("refuses a claimed name with 409 and a full limit with 429 before replaying", async () => {
    rpc.mockReturnValueOnce(gate("another-hash")).mockReturnValueOnce(gate(null, 10)).mockReturnValueOnce(gate(null, 10));
    const conflict = await post({ ...cityRun, player });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ error: "That name belongs to another manager" });
    for (const body of [cityRun, { ...cityRun, player }]) {
      const limited = await post(body);
      expect(limited.status).toBe(429);
      expect(await limited.json()).toEqual({ error: "Too many submissions. Try again later." });
    }
    expect(rpc.mock.calls.map(call => call[0])).toEqual(["run_gate_v3", "run_gate_v3", "run_gate_v3"]);
    expect(replayCity).not.toHaveBeenCalled();
    expect(citySeed).not.toHaveBeenCalled();
  });

  it("honors transaction-time refusals and reports a failed save", async () => {
    for (const status of [409, 429]) {
      rpc.mockReturnValueOnce(gate()).mockResolvedValueOnce({ error: { code: `PT${status}` } });
      expect((await post(cityRun)).status).toBe(status);
    }
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockReturnValueOnce(gate()).mockResolvedValueOnce({ error: { code: "42P01" } });
    const failed = await post(cityRun);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "Could not save your run" });
    expect(error.mock.calls).toEqual([["runs submission failed", "42P01"]]);
  });

  it.each<[string, object]>([
    ["a NaN score", { score: NaN }],
    ["an infinite score", { score: Infinity }],
    ["a missing score", { score: undefined }],
    ["NaN clearances", { stats: { ...cityStats, removals: NaN } }],
    ["infinite clearances", { stats: { ...cityStats, removals: -Infinity } }],
  ])("files nothing when the replay gives %s", async (_label, patch) => {
    replayCity.mockReturnValue({ ...cityState, ...patch });
    rpc.mockReturnValueOnce(gate());
    await expect(post({ ...cityRun, ...forged })).rejects.toThrow(/not finite/);
    expect(replayCity).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls.map(call => call[0])).toEqual(["run_gate_v3"]);
    expect(from).not.toHaveBeenCalled();
  });

  it("files nothing when the replay throws", async () => {
    replayCity.mockImplementation(() => {
      throw new Error("The shift has ended");
    });
    rpc.mockReturnValueOnce(gate());
    await expect(post(cityRun)).rejects.toThrow("The shift has ended");
    expect(rpc.mock.calls.map(call => call[0])).toEqual(["run_gate_v3"]);
  });
});

describe("the Depot and Clean City on the same date", () => {
  it("never share a filing", async () => {
    allowSave();
    allowSave();
    expect((await post({ ...depotRun, nickname: "Same" })).status).toBe(200);
    expect((await post({ ...cityRun, nickname: "Same" })).status).toBe(200);
    const [depotGate, depotFile, cityGate, cityFile] = rpc.mock.calls;
    expect(cityGate).toEqual(depotGate);
    expect([depotFile[0], cityFile[0]]).toEqual(["file_run_v3", "file_run_v3"]);
    expect(depotFile[1].p_run).toMatchObject({ world_id: "depot", scenario: "daily", sim_version: DEPOT_SIM_VERSION, shift_date: date, seed: 123 });
    expect(cityFile[1].p_run).toMatchObject({ ...cityKey(), seed: seedValue });
    expect(runShift.mock.calls).toEqual([[123, depotRun.memos]]);
    expect(replayCity.mock.calls).toEqual([[seedValue, cityRun.memos]]);
  });

  it("answers a board read through the handler exactly as the route does", async () => {
    board();
    const viaHandler = await (await handleGet(new Request(`${url}?world=clean-city&date=${date}`), filingRegistry)).json();
    expect(viaHandler).toEqual(boardBody(date, true));
    expect(stores()).toEqual(contestStores);
  });
});
