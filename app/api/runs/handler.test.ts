import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_INCENTIVES, SIM_VERSION } from "../../../lib/sim/types";
import { boardUrl, contestFor, type WorldDefinition } from "../../../lib/worlds/catalog";
import { depotServerAdapter } from "../../../lib/worlds/depot/server";
import { RELEASED_SERVER_REGISTRY, createServerRegistry, type ServerWorldAdapter } from "../../../lib/worlds/server";
import { handleGet, handlePost } from "./handler";
import * as route from "./route";
import * as filingRoute from "./v3/route";

const { rpc, from, runShift, dbRead, dbWrite, fixtureSeed, fixtureReplay } = vi.hoisted(() => ({
  rpc: vi.fn(), from: vi.fn(), runShift: vi.fn(), dbRead: vi.fn(), dbWrite: vi.fn(), fixtureSeed: vi.fn(), fixtureReplay: vi.fn(),
}));
vi.mock("../../../lib/db", () => ({ dbRead, dbWrite }));
vi.mock("../../../lib/sim", () => ({ runShift, dailySeed: () => 123 }));

// A second world that exists only here: never in RELEASED_WORLDS or the default registry.
const FIXTURE: WorldDefinition = {
  id: "fixture-city",
  slug: "fixture-city",
  name: "Fixture City",
  scenario: "fixture-day",
  simVersion: 1,
  scoreLabel: "Tidiness",
  robotMetricLabel: "Sweeps",
};
type WardMemo = { ward: number };
const WARD_ERROR = "Each memo sets one ward notch from 0 to 3";
const fixtureAdapter: ServerWorldAdapter<WardMemo> = {
  world: FIXTURE,
  storage: "contest",
  parseMemos(input) {
    if (!Array.isArray(input) || input.length === 0) return { ok: false, error: "File at least one ward memo" };
    const memos: WardMemo[] = [];
    for (const memo of input) {
      const ward: unknown = memo?.ward;
      if (typeof ward !== "number" || !Number.isInteger(ward) || ward < 0 || ward > 3 || Object.keys(memo).length !== 1) {
        return { ok: false, error: WARD_ERROR };
      }
      memos.push({ ward });
    }
    return { ok: true, memos };
  },
  seedFor: date => fixtureSeed(date),
  replay: (seed, memos) => fixtureReplay(seed, memos),
};
const registry = createServerRegistry([depotServerAdapter, fixtureAdapter], ["depot", "fixture-city"]);
const closedRegistry = createServerRegistry([depotServerAdapter, fixtureAdapter]);

const date = "2026-12-10";
const closedDate = "2026-12-01";
const noon = "2026-12-10T12:00:00.000Z";
const url = "http://localhost/api/runs";
const player = "manager_test-1234";
const ip = "203.0.113.7";
const ipHeaders = { "x-vercel-forwarded-for": ip, "content-type": "application/json" };
const depotRun = { date, nickname: "A_B", simVersion: SIM_VERSION, memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }] };
const fixtureRun = {
  world: "fixture-city", scenario: "fixture-day", simVersion: 1, date, nickname: "Ward_Boss", memos: [{ ward: 2 }, { ward: 0 }],
};
const fixtureSeedValue = 20261210;
const fixtureResult = {
  score: 87.456, robotMetric: 12.3456, ledger: { tidiness: 87.456 }, stats: { sweeps: 12.3456 }, loopholes: ["handoff"],
};
const unknownWorld = { error: "Unknown world" };
const unknownContest = { error: "Unknown contest" };
const otherBoard = { error: "This board uses a different version of the game." };
const reload = { error: "This shift was played on an older version of the game. Reload the page and play again." };
const closed = { error: "That shift is closed" };
const disabled = { error: "Leaderboard submissions are disabled in this environment." };
const notOpen = { error: "Filing for this world is not open yet." };
const unnamed = { error: "A filing in this world must name its world and scenario" };
const pending = { error: "Rankings for this world are not ready yet. Try again later." };

const query = (params: Record<string, string> | [string, string][]) => `?${new URLSearchParams(params)}`;
const get = (search = "", worlds = registry) => handleGet(new Request(url + search), worlds);
const post = (body: unknown, worlds = registry) => handlePost(
  new Request(`${url}/v3`, { method: "POST", headers: ipHeaders, body: typeof body === "string" ? body : JSON.stringify(body) }), worlds,
);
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
  for (const mock of [dbRead, dbWrite, rpc, from, runShift, fixtureSeed, fixtureReplay]) expect(mock).not.toHaveBeenCalled();
}
async function expectRefused(response: Response, error: object) {
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual(error);
  expectUntouched();
}

type Read = { table: string; columns: string; options?: unknown; key: unknown; order?: string; limit?: number };
let reads: Read[] = [];
const storedMemos = [{ ward: 1 }, { ward: 3 }];
const publicRow = { id: "f1", nickname: "Ward_Boss", profit: 87.46, robot_credits: 12.35, loopholes: ["handoff"], created_at: "2026-12-10T09:00:00.000Z" };
const loopholeRows = [{ loophole: "handoff", runs: 3 }];
/** Seven filed runs, of which the histogram samples two. */
function board() {
  reads = [];
  rpc.mockResolvedValue({ data: [{ ...publicRow, player_hash: "private", memos: storedMemos }], error: null });
  from.mockImplementation((table: string) => ({
    select: (columns: string, options?: unknown) => ({
      match(key: unknown) {
        const read: Read = { table, columns, options, key };
        reads.push(read);
        if (options) return { count: 7 };
        if (columns !== "profit") return { data: loopholeRows };
        return {
          order: (order: string) => ({
            limit(limit: number) {
              Object.assign(read, { order, limit });
              return { data: [{ profit: 5 }, { profit: 5 }] };
            },
          }),
        };
      },
    }),
  }));
}
const boardBody = (contest: object, seed: number, policiesHidden: boolean) => {
  const row = policiesHidden ? publicRow : { ...publicRow, memos: storedMemos.slice(-1) };
  return {
    ...contest, seed, policiesHidden, top: [row], shame: [row], firstTry: [row], totalRuns: 7, loopholes: loopholeRows,
    histogram: { bins: [{ from: 5, to: 5, count: 2 }], median: 5 },
  };
};
const fixtureContest = (shiftDate = date) => ({ world: "fixture-city", date: shiftDate, scenario: "fixture-day", simVersion: 1 });
const depotContest = (shiftDate = date) => ({ world: "depot", date: shiftDate, scenario: "daily", simVersion: SIM_VERSION });
const fixtureKey = (shiftDate = date) => ({ world_id: "fixture-city", scenario: "fixture-day", shift_date: shiftDate, sim_version: 1 });
const fixtureBoardCalls = (shiftDate = date) => ["top", "shame", "firstTry"].map(p_board => [
  "contest_board_rows", { p_world: "fixture-city", p_scenario: "fixture-day", p_date: shiftDate, p_version: 1, p_board },
]);
const fixtureReads = (shiftDate = date): Read[] => [
  { table: "contest_runs", columns: "id", options: { count: "exact", head: true }, key: fixtureKey(shiftDate) },
  { table: "contest_loophole_stats", columns: "loophole, runs", key: fixtureKey(shiftDate) },
  { table: "contest_runs", columns: "profit", key: fixtureKey(shiftDate), order: "id", limit: 1000 },
];
const depotKey = { shift_date: date, sim_version: SIM_VERSION };
const depotBoardCalls = ["top", "shame", "firstTry"].map(p_board => ["board_rows", { p_board, p_date: date, p_version: SIM_VERSION }]);
const depotReads: Read[] = [
  { table: "runs", columns: "id", options: { count: "exact", head: true }, key: depotKey },
  { table: "loophole_stats", columns: "loophole, runs", key: depotKey },
  { table: "runs", columns: "profit", key: depotKey, order: "id", limit: 1000 },
];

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
  fixtureSeed.mockImplementation((shiftDate: string) => Number(shiftDate.replaceAll("-", "")));
  fixtureReplay.mockReturnValue(fixtureResult);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the route files", () => {
  it("export only GET and POST for the board path and only POST for the filing path", () => {
    expect(Object.keys(route).sort()).toEqual(["GET", "POST"]);
    expect(Object.keys(filingRoute)).toEqual(["POST"]);
  });

  it("serve only released worlds", async () => {
    await expectRefused(await route.GET(new Request(url + "?world=fixture-city")), unknownWorld);
    const filed = await filingRoute.POST(new Request(`${url}/v3`, { method: "POST", headers: ipHeaders, body: JSON.stringify(fixtureRun) }));
    await expectRefused(filed, unknownWorld);
  });
});

describe("a second world's board", () => {
  it("reads only its own contest from the contest store", async () => {
    board();
    const response = await get(query(fixtureContest() as unknown as Record<string, string>));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("public, s-maxage=10, stale-while-revalidate=30");
    expect(await response.json()).toEqual(boardBody(fixtureContest(), fixtureSeedValue, true));
    expect(dbRead).toHaveBeenCalledTimes(1);
    expect(dbWrite).not.toHaveBeenCalled();
    expect(rpc.mock.calls).toEqual(fixtureBoardCalls());
    expect(reads).toEqual(fixtureReads());
    expect(fixtureSeed.mock.calls).toEqual([[date]]);
    expect(runShift).not.toHaveBeenCalled();
    expect(fixtureReplay).not.toHaveBeenCalled();
  });

  it("accepts the catalog's board URL, cache-busted or not, and echoes that contest", async () => {
    const contest = contestFor(FIXTURE, date);
    for (const path of [boardUrl(contest), `${boardUrl(contest)}&fresh=1797000000000`]) {
      board();
      const response = await get(new URL(path, url).search);
      expect(response.status).toBe(200);
      const { world, date: shiftDate, scenario, simVersion } = await response.json();
      expect({ world, date: shiftDate, scenario, simVersion }).toEqual(contest);
    }
  });

  it("defaults the scenario and version to the world's own, and the date to today", async () => {
    board();
    const response = await get("?world=fixture-city");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(boardBody(fixtureContest(), fixtureSeedValue, true));
    expect(rpc.mock.calls).toEqual(fixtureBoardCalls());
    expect(reads).toEqual(fixtureReads());
  });

  it.each(["", `?date=${date}`, "?date=2026-12-09", "?date=2026-12-11"])("hides memos while submissions are open: %j", async search => {
    board();
    const response = await get(`?world=fixture-city${search.replace("?", "&")}`);
    const text = await response.text();
    expect(response.status).toBe(200);
    expect(text).not.toContain("memos");
    expect(text).not.toContain("ward");
    expect(text).not.toContain("private");
    expect(JSON.parse(text).policiesHidden).toBe(true);
  });

  it.each([closedDate, "0001-01-01"])("returns only the final memo for the closed board %s", async shiftDate => {
    board();
    const response = await get(`?world=fixture-city&date=${shiftDate}`);
    expect(response.status).toBe(200);
    const text = await response.text();
    expect(text).not.toContain("private");
    expect(JSON.parse(text)).toEqual(boardBody(fixtureContest(shiftDate), Number(shiftDate.replaceAll("-", "")), false));
    expect(rpc.mock.calls).toEqual(fixtureBoardCalls(shiftDate));
    expect(reads).toEqual(fixtureReads(shiftDate));
  });

  it("reports an unavailable board", async () => {
    board();
    rpc.mockResolvedValue({ data: null, error: { code: "XX000" } });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await get("?world=fixture-city");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "Leaderboard unavailable" });
    expect(error.mock.calls).toEqual([["leaderboard query failed", "XX000"]]);
  });

  it("reports a contest store that does not exist yet as pending, not as an empty board", async () => {
    board();
    rpc.mockResolvedValue({ data: null, error: { code: "42883" } });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await get("?world=fixture-city");
    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toEqual(pending);
    expect(error.mock.calls).toEqual([["leaderboard query failed", "42883"]]);
    expect(rpc.mock.calls).toEqual(fixtureBoardCalls());
    expect(reads).toEqual(fixtureReads());
    expect(fixtureSeed).not.toHaveBeenCalled();
  });
});

describe("filing in a second world", () => {
  it.each([undefined, player])("files the world's own replay under its contest key", async identity => {
    allowSave({ rank: 2, lowerRuns: 3, totalRuns: 4, firstAttempt: !!identity });
    const response = await post({
      ...fixtureRun, player: identity, seed: 456, profit: 1000, first_attempt: true, world_id: "depot", conditions: { rain: null },
    });
    expect(response.status).toBe(200);
    const hash = identity ? createHash("sha256").update(identity).digest("hex") : null;
    expect(fixtureSeed.mock.calls).toEqual([[date]]);
    expect(fixtureReplay.mock.calls).toEqual([[fixtureSeedValue, fixtureRun.memos]]);
    expect(runShift).not.toHaveBeenCalled();
    expect(dbWrite).toHaveBeenCalledTimes(1);
    expect(dbRead).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
    expect(rpc.mock.calls).toEqual([
      ["run_gate_v3", { p_name: "Ward_Boss", p_hash: hash, p_ip_hash: null }],
      ["file_run_v3", {
        p_limit: 10, p_ip_limit: 40, p_run: {
          world_id: "fixture-city", scenario: "fixture-day", shift_date: date, sim_version: 1,
          player_hash: hash, ip_hash: null, seed: fixtureSeedValue, nickname: "Ward_Boss", memos: fixtureRun.memos,
          profit: 87.46, robot_credits: 12.35, ledger: { tidiness: 87.456 }, stats: { sweeps: 12.3456 }, loopholes: ["handoff"],
        },
      }],
    ]);
    expect(await response.json()).toEqual({
      ...fixtureContest(), rank: 2, percentile: 75, totalRuns: 4, firstAttempt: !!identity,
      profit: 87.46, robotCredits: 12.3456, loopholes: ["handoff"],
    });
  });

  it("requires the scenario to be named", async () => {
    await expectRefused(await post({ ...fixtureRun, scenario: undefined }), unnamed);
    await expectRefused(await post({ ...fixtureRun, scenario: undefined, memos: depotRun.memos }), unnamed);
    await expectRefused(await post({ ...fixtureRun, scenario: undefined }, closedRegistry), unnamed);
  });

  it("refuses a valid filing with 403 unless the registry opens the world, before any database call or replay", async () => {
    const forged = { ...fixtureRun, player, filingWorlds: ["fixture-city"], filings: true, acceptsFilings: true };
    for (const body of [fixtureRun, forged]) {
      const response = await post(body, closedRegistry);
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual(notOpen);
    }
    outsideProduction();
    const response = await post(fixtureRun, closedRegistry);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(notOpen);
    expectUntouched();
  });

  it("still files the Depot on a registry that refuses the second world", async () => {
    allowSave();
    expect((await post(depotRun, closedRegistry)).status).toBe(200);
    expect(rpc.mock.calls.map(call => call[0])).toEqual(["run_gate_v3", "file_run_v3"]);
  });

  it("checks the memos, version and date before the filing gate", async () => {
    await expectRefused(await post({ ...fixtureRun, memos: depotRun.memos }, closedRegistry), { error: WARD_ERROR });
    await expectRefused(await post({ ...fixtureRun, simVersion: 2 }, closedRegistry), reload);
    await expectRefused(await post({ ...fixtureRun, date: closedDate }, closedRegistry), closed);
  });

  it("checks claims and limits before replaying, and honors transaction-time refusals", async () => {
    rpc.mockReturnValueOnce(gate("another-hash")).mockReturnValueOnce(gate(null, 10));
    expect((await post({ ...fixtureRun, player })).status).toBe(409);
    expect((await post(fixtureRun)).status).toBe(429);
    expect(fixtureReplay).not.toHaveBeenCalled();
    for (const status of [409, 429]) {
      rpc.mockReturnValueOnce(gate()).mockResolvedValueOnce({ error: { code: `PT${status}` } });
      expect((await post(fixtureRun)).status).toBe(status);
    }
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    rpc.mockReturnValueOnce(gate()).mockResolvedValueOnce({ error: { code: "PT400" } });
    const failed = await post(fixtureRun);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "Could not save your run" });
    expect(error.mock.calls).toEqual([["runs submission failed", "PT400"]]);
  });

  it("refuses writes outside production before any database call or replay", async () => {
    outsideProduction();
    const response = await post(fixtureRun);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(disabled);
    expectUntouched();
  });
});

describe("filing without a network identity", () => {
  it.each([["the Depot", depotRun], ["the opened fixture City", fixtureRun]] as const)(
    "accepts %s with no address header and no secret", async (_label, body) => {
      vi.stubEnv("RATE_LIMIT_SECRET", undefined);
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      rpc.mockReturnValueOnce(gate(null, 9, 1_000_000))
        .mockResolvedValueOnce({ data: { rank: 1, lowerRuns: 0, totalRuns: 1, firstAttempt: false }, error: null });
      const response = await handlePost(new Request(`${url}/v3`, { method: "POST", body: JSON.stringify(body) }), registry);
      expect(response.status).toBe(200);
      expect(rpc.mock.calls.map(call => call[0])).toEqual(["run_gate_v3", "file_run_v3"]);
      expect(rpc.mock.calls[0][1].p_ip_hash).toBeNull();
      expect(rpc.mock.calls[1][1].p_run.ip_hash).toBeNull();
      expect(error).not.toHaveBeenCalled();
    },
  );
});

describe("memo rules belong to the world", () => {
  it.each([
    ["Depot memos", depotRun.memos, WARD_ERROR],
    ["a Depot memo with a ward", [{ ...depotRun.memos[0], ward: 2 }], WARD_ERROR],
    ["a ward above its range", [{ ward: 4 }], WARD_ERROR],
    ["a fractional ward", [{ ward: 1.5 }], WARD_ERROR],
    ["no memos", [], "File at least one ward memo"],
    ["missing memos", undefined, "File at least one ward memo"],
  ])("rejects %s for the fixture world", async (_label, memos, error) => {
    await expectRefused(await post({ ...fixtureRun, memos }), { error });
  });

  it.each([
    ["ward memos", fixtureRun.memos, "Invalid input: expected number, received undefined"],
    ["a late first memo", [{ tick: 1, incentives: DEFAULT_INCENTIVES }], "First memo must be at tick 0"],
    ["missing memos", undefined, "Invalid input: expected array, received undefined"],
  ])("rejects %s for the Depot", async (_label, memos, error) => {
    for (const world of [undefined, "depot"]) await expectRefused(await post({ ...depotRun, world, memos }), { error });
  });

  it("accepts a ward log the Depot would reject, and files it unchanged", async () => {
    allowSave();
    expect((await post({ ...fixtureRun, memos: [{ ward: 3 }, { ward: 3 }, { ward: 0 }] })).status).toBe(200);
    expect(rpc.mock.calls[1][1].p_run.memos).toEqual([{ ward: 3 }, { ward: 3 }, { ward: 0 }]);
    expect(runShift).not.toHaveBeenCalled();
  });
});

describe("contest identity on a board read", () => {
  it.each<[Record<string, string>, object]>([
    [{ world: "fixture-city", scenario: "daily" }, unknownContest],
    [{ world: "depot", scenario: "fixture-day" }, unknownContest],
    [{ scenario: "fixture-day" }, unknownContest],
    [{ scenario: "" }, unknownContest],
    [{ world: "fixture-city", scenario: "Fixture-Day" }, unknownContest],
    [{ world: "fixture-city", scenario: "fixture-day ", simVersion: "1" }, unknownContest],
    [{ world: "fixture-city", simVersion: String(SIM_VERSION) }, otherBoard],
    [{ world: "fixture-city", simVersion: "2" }, otherBoard],
    [{ world: "fixture-city", simVersion: "0" }, otherBoard],
    [{ world: "fixture-city", simVersion: "01" }, otherBoard],
    [{ world: "fixture-city", simVersion: "03" }, otherBoard],
    [{ world: "fixture-city", simVersion: "3.0" }, otherBoard],
    [{ world: "fixture-city", simVersion: "1.0" }, otherBoard],
    [{ world: "fixture-city", simVersion: " 1" }, otherBoard],
    [{ world: "fixture-city", simVersion: "1 " }, otherBoard],
    [{ world: "fixture-city", simVersion: "+1" }, otherBoard],
    [{ world: "fixture-city", simVersion: "1e0" }, otherBoard],
    [{ world: "fixture-city", simVersion: "" }, otherBoard],
    [{ world: "fixture-city", simVersion: "null" }, otherBoard],
    [{ world: "fixture-city", scenario: "fixture-day", simVersion: "1.0", date }, otherBoard],
    [{ simVersion: "1" }, otherBoard],
    [{ simVersion: "03" }, otherBoard],
    [{ simVersion: "3.0" }, otherBoard],
    [{ simVersion: " 3" }, otherBoard],
    [{ world: "depot", simVersion: String(SIM_VERSION + 1) }, otherBoard],
    [{ world: "Fixture-City" }, unknownWorld],
    [{ world: "fixture" }, unknownWorld],
    [{ world: "fixture-city " }, unknownWorld],
    [{ world: "depot&date=2026-12-11" }, unknownWorld],
    [{ world: "__proto__" }, unknownWorld],
    [{ world: "constructor" }, unknownWorld],
    [{ world: "Depot" }, unknownWorld],
    [{ world: "depot " }, unknownWorld],
    [{ world: "" }, unknownWorld],
    [{ world: "", scenario: "daily", simVersion: String(SIM_VERSION), date }, unknownWorld],
    [{ world: "fixture-city", date: "2026-02-30" }, { error: "Bad date" }],
    [{ world: "fixture-city", date: "" }, { error: "Bad date" }],
    [{ world: "nowhere", date: "bad" }, { error: "Bad date" }],
  ])("refuses %j before any database call", async (params, error) => {
    await expectRefused(await get(query(params)), error);
  });

  it.each<[string, object]>([
    ["?world=depot&world=depot", unknownWorld],
    ["?world=fixture-city&world=depot", unknownWorld],
    ["?world=fixture-city&world=", unknownWorld],
    ["?scenario=daily&scenario=daily", unknownContest],
    ["?world=fixture-city&scenario=fixture-day&scenario=fixture-day", unknownContest],
    ["?world=fixture-city&scenario=fixture-day&scenario=daily", unknownContest],
    [`?simVersion=${SIM_VERSION}&simVersion=${SIM_VERSION}`, otherBoard],
    ["?world=fixture-city&simVersion=1&simVersion=1", otherBoard],
    ["?world=fixture-city&simVersion=1&simVersion=", otherBoard],
    [`?world=fixture-city&date=${date}&date=${date}`, { error: "Bad date" }],
    [`?world=fixture-city&date=${date}&date=`, { error: "Bad date" }],
  ])("refuses the repeated parameter in %s", async (search, error) => {
    await expectRefused(await get(search), error);
  });

  it("rejects the fixture world on the default registry", async () => {
    for (const search of ["?world=fixture-city", query(fixtureContest() as unknown as Record<string, string>)]) {
      await expectRefused(await get(search, RELEASED_SERVER_REGISTRY), unknownWorld);
    }
  });
});

describe("contest identity on a filing", () => {
  it.each<[string, object, object]>([
    ["the fixture world with the Depot scenario", { ...fixtureRun, scenario: "daily" }, unknownContest],
    ["the Depot with the fixture scenario", { ...depotRun, world: "depot", scenario: "fixture-day" }, unknownContest],
    ["the fixture scenario alone", { ...depotRun, scenario: "fixture-day" }, unknownContest],
    ["a null scenario", { ...fixtureRun, scenario: null }, unknownContest],
    ["a list of scenarios", { ...fixtureRun, scenario: ["fixture-day"] }, unknownContest],
    ["an empty scenario", { ...depotRun, scenario: "" }, unknownContest],
    ["the Depot's version", { ...fixtureRun, simVersion: SIM_VERSION }, reload],
    ["a newer version", { ...fixtureRun, simVersion: 2 }, reload],
    ["version 0", { ...fixtureRun, simVersion: 0 }, reload],
    ["a fractional version", { ...fixtureRun, simVersion: 1.5 }, reload],
    ["a null version", { ...fixtureRun, simVersion: null }, reload],
    ["a missing version", { ...fixtureRun, simVersion: undefined }, reload],
    ["the string 1", { ...fixtureRun, simVersion: "1" }, reload],
    ["the string 1.0", { ...fixtureRun, simVersion: "1.0" }, reload],
    ["the string 03", { ...fixtureRun, simVersion: "03" }, reload],
    ["a list of versions", { ...fixtureRun, simVersion: [1] }, reload],
    ["the fixture's version on the Depot", { ...depotRun, simVersion: 1 }, reload],
    ["world Fixture-City", { ...fixtureRun, world: "Fixture-City" }, unknownWorld],
    ["world fixture", { ...fixtureRun, world: "fixture" }, unknownWorld],
    ["a world with a query string", { ...depotRun, world: "depot&date=2026-12-11" }, unknownWorld],
    ["world __proto__", { ...depotRun, world: "__proto__" }, unknownWorld],
    ["world constructor", { ...depotRun, world: "constructor" }, unknownWorld],
    ["an empty world", { ...depotRun, world: "" }, unknownWorld],
    ["a null world", { ...depotRun, world: null }, unknownWorld],
    ["a numeric world", { ...depotRun, world: 3 }, unknownWorld],
    ["a list of worlds", { ...fixtureRun, world: ["fixture-city"] }, unknownWorld],
  ])("refuses %s before the write guard, any database call or replay", async (_label, body, error) => {
    outsideProduction();
    await expectRefused(await post(body), error);
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    await expectRefused(await post(body), error);
  });

  it("treats a leading-zero version as invalid JSON and cannot tell 1.0 from 1", async () => {
    const raw = (simVersion: string) => JSON.stringify(fixtureRun).replace('"simVersion":1', `"simVersion":${simVersion}`);
    await expectRefused(await post(raw("03")), { error: "Invalid JSON" });
    await expectRefused(await post(raw("3.0")), reload);
    allowSave();
    expect((await post(raw("1.0"))).status).toBe(200);
  });

  it("rejects the fixture world on the default registry", async () => {
    await expectRefused(await post(fixtureRun, RELEASED_SERVER_REGISTRY), unknownWorld);
  });

  it("checks shared fields, world, scenario, memos, version, date and then the write guard", async () => {
    outsideProduction();
    const wrong = { ...fixtureRun, world: "nowhere", scenario: "daily", memos: depotRun.memos, simVersion: SIM_VERSION, date: "2026-12-08" };
    const steps: [object, object][] = [
      [{ ...wrong, nickname: "" }, { error: "Too small: expected string to have >=1 characters" }],
      [wrong, unknownWorld],
      [{ ...wrong, world: "fixture-city" }, unknownContest],
      [{ ...wrong, world: "fixture-city", scenario: "fixture-day" }, { error: WARD_ERROR }],
      [{ ...fixtureRun, simVersion: SIM_VERSION, date: "2026-12-08" }, reload],
      [{ ...fixtureRun, date: "2026-12-08" }, closed],
    ];
    for (const [body, error] of steps) await expectRefused(await post(body), error);
    const guarded = await post(fixtureRun);
    expect(guarded.status).toBe(403);
    expect(await guarded.json()).toEqual(disabled);
    expectUntouched();
  });
});

describe("the Depot is unchanged", () => {
  it("reads the legacy store with the same calls, with or without its contest spelled out", async () => {
    const explicit = query(depotContest() as unknown as Record<string, string>);
    expect(explicit).toBe(`?world=depot&date=${date}&scenario=daily&simVersion=${SIM_VERSION}`);
    for (const search of ["", "?world=depot", `?world=depot&scenario=daily&simVersion=${SIM_VERSION}`, explicit]) {
      rpc.mockClear();
      board();
      const response = await get(search);
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("public, s-maxage=10, stale-while-revalidate=30");
      expect(await response.json()).toEqual(boardBody(depotContest(), 123, true));
      expect(rpc.mock.calls).toEqual(depotBoardCalls);
      expect(reads).toEqual(depotReads);
    }
    expect(fixtureSeed).not.toHaveBeenCalled();
  });

  it("files the same run with or without its world and scenario spelled out", async () => {
    const filed = [];
    for (const body of [depotRun, { ...depotRun, world: "depot", scenario: "daily" }]) {
      rpc.mockClear();
      allowSave({ rank: 3, lowerRuns: 2, totalRuns: 6, firstAttempt: true });
      const response = await post({ ...body, player });
      expect(response.status).toBe(200);
      filed.push({ calls: rpc.mock.calls, body: await response.json() });
    }
    expect(filed[1]).toEqual(filed[0]);
    const hash = createHash("sha256").update(player).digest("hex");
    expect(filed[0].calls).toEqual([
      ["run_gate_v3", { p_name: "A_B", p_hash: hash, p_ip_hash: null }],
      ["file_run_v3", {
        p_limit: 10, p_ip_limit: 40, p_run: {
          world_id: "depot", scenario: "daily", shift_date: date, sim_version: SIM_VERSION,
          player_hash: hash, ip_hash: null, seed: 123, nickname: "A_B", memos: depotRun.memos,
          profit: 51.13, robot_credits: 2, ledger: { profit: 51.127 }, stats: { robotCredits: 2 }, loopholes: [],
        },
      }],
    ]);
    expect(filed[0].body).toEqual({
      ...depotContest(), rank: 3, percentile: 33, totalRuns: 6, firstAttempt: true, profit: 51.13, robotCredits: 2, loopholes: [],
    });
    expect(runShift.mock.calls).toEqual(Array(2).fill([123, depotRun.memos]));
    expect(fixtureReplay).not.toHaveBeenCalled();
    expect(fixtureSeed).not.toHaveBeenCalled();
  });

  it("returns the replay's raw robot metric but files it rounded", async () => {
    const result = { ledger: { profit: -40.126 }, stats: { robotCredits: 7.126 }, loopholes: ["canal"] };
    runShift.mockReturnValue(result);
    allowSave();
    const response = await post(depotRun);
    expect(rpc.mock.calls[1][1].p_run).toMatchObject({ profit: -40.13, robot_credits: 7.13, ...result });
    expect(await response.json()).toMatchObject({ profit: -40.13, robotCredits: 7.126, loopholes: ["canal"] });
  });
});

describe("two worlds on the same date", () => {
  const legacy = ["board_rows", "runs", "loophole_stats"];
  const contest = ["contest_board_rows", "contest_runs", "contest_loophole_stats"];
  const stores = () => [...new Set([...rpc.mock.calls.map(call => call[0] as string), ...reads.map(read => read.table)])];

  it("never share a board read", async () => {
    board();
    const depot = await (await get(`?date=${date}`)).json();
    expect(stores()).toEqual(legacy);
    const depotCalls = [...rpc.mock.calls];
    rpc.mockClear();
    board();
    const fixture = await (await get(`?world=fixture-city&date=${date}`)).json();
    expect(stores()).toEqual(contest);
    for (const [index, call] of rpc.mock.calls.entries()) expect(call).not.toEqual(depotCalls[index]);
    expect(depot.date).toBe(fixture.date);
    expect([depot.world, depot.scenario, depot.simVersion, depot.seed]).toEqual(["depot", "daily", SIM_VERSION, 123]);
    expect([fixture.world, fixture.scenario, fixture.simVersion, fixture.seed]).toEqual(["fixture-city", "fixture-day", 1, fixtureSeedValue]);
  });

  it("never share a filing", async () => {
    allowSave();
    allowSave();
    expect((await post({ ...depotRun, nickname: "Same" })).status).toBe(200);
    expect((await post({ ...fixtureRun, nickname: "Same" })).status).toBe(200);
    const [depotGate, depotFile, fixtureGate, fixtureFile] = rpc.mock.calls;
    expect(fixtureGate).toEqual(depotGate);
    expect([depotFile[0], fixtureFile[0]]).toEqual(["file_run_v3", "file_run_v3"]);
    const { world_id, scenario, sim_version, shift_date, seed } = depotFile[1].p_run;
    expect([world_id, scenario, sim_version, shift_date, seed]).toEqual(["depot", "daily", SIM_VERSION, date, 123]);
    expect(fixtureFile[1].p_run).toMatchObject({ ...fixtureKey(), seed: fixtureSeedValue });
    expect(runShift).toHaveBeenCalledTimes(1);
    expect(fixtureReplay).toHaveBeenCalledTimes(1);
  });
});
