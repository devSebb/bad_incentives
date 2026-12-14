import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { handleGet, handlePost } from "../../../app/api/runs/handler";
import { GET } from "../../../app/api/runs/route";
import { parseCityRow } from "../../../components/worlds/clean-city/CityBoard";
import { parseDepotRow } from "../../../components/hud/Leaderboard";
import { fetchBoard } from "../board";
import { CLEAN_CITY, CLEAN_CITY_FILING_OPEN, DEPOT, contestFor, type Contest } from "../catalog";
import { createServerRegistry, RELEASED_SERVER_REGISTRY } from "../server";
import { depotServerAdapter } from "../depot/server";
import { cleanCityServerAdapter } from "./server";
import { citySeed, createCity, replayCity, setCityPolicy, stepCity } from "./sim";
import { CASES, DEFAULT_POLICY, FLEET_SIZE, SHIFT_TICKS, type CityMemo, type CityPolicy } from "./types";

// End-to-end wire check for Clean City: the real simulation, the real route handler (with a registry that
// opens filing for the test only), the real board client and the real city row parser.
// Only lib/db is replaced, and every mock fails closed. Nothing here touches a network or a database.
const { rpc, from, dbRead, dbWrite } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), dbRead: vi.fn(), dbWrite: vi.fn() }));
vi.mock("../../db", () => ({ dbRead, dbWrite }));

/** The exported POST as a build with the catalog gate at `filingOpen` would load it. */
async function releasedPost(filingOpen: boolean) {
  vi.resetModules();
  vi.doMock("../catalog", async importOriginal => ({
    ...await importOriginal<typeof import("../catalog")>(), CLEAN_CITY_FILING_OPEN: filingOpen,
  }));
  const { POST } = await import("../../../app/api/runs/v3/route");
  const { RELEASED_SERVER_REGISTRY: registry } = await import("../server");
  vi.doUnmock("../catalog");
  vi.resetModules();
  return { POST, registry };
}

const open = "2026-12-10";
const filing = createServerRegistry([depotServerAdapter, cleanCityServerAdapter], [DEPOT.id, CLEAN_CITY.id]);

const bin: CityPolicy = { clearance: 1, disposal: 4, handoffFine: 3, energyFine: 0 };
const SWITCH_TICK = 35;
const memos: CityMemo[] = [{ tick: 0, incentives: DEFAULT_POLICY }, { tick: SWITCH_TICK, incentives: bin }];
const receipt = Object.freeze({ rank: 1, lowerRuns: 0, totalRuns: 1, firstAttempt: true });
const depotRow = { id: "depot-row", nickname: "Depot_Pro", profit: 500, robot_credits: 7, loopholes: [], created_at: "2026-12-10T08:00:00.000Z", memos: [] };

type Filed = { world_id: string; nickname: string; profit: number; robot_credits: number; loopholes: string[]; memos: unknown[] } & Record<string, unknown>;
type Db = { filed: Filed[]; rpcs: string[]; tables: string[] };

/** One in-memory contest store. Anything the production code should not ask for throws. */
function mockDb(): Db {
  const db: Db = { filed: [], rpcs: [], tables: [] };
  // A contest is the whole key: world, scenario, date and rules version. Any other day or version is empty.
  const city = (date: string, version: number) => db.filed.filter(run =>
    run.world_id === "clean-city" && run.scenario === "daily" && run.shift_date === date && run.sim_version === version);
  rpc.mockImplementation((name: string, args: { p_run?: Filed; p_world?: string; p_scenario?: string; p_version?: number; p_date?: string; p_board?: string }) => {
    db.rpcs.push(name);
    if (name === "run_gate_v3") return { single: () => ({ data: { conflicting_owner: null, recent_count: 0, recent_ip_count: 0 }, error: null }) };
    if (name === "file_run_v3") {
      db.filed.push(structuredClone(args.p_run!));
      return Promise.resolve({ data: receipt, error: null });
    }
    if (name === "contest_board_rows") {
      if (args.p_world !== "clean-city" || args.p_scenario !== "daily" || args.p_version !== 3) throw new Error(`unexpected board ${JSON.stringify(args)}`);
      const rows = args.p_board === "shame" ? [] : city(args.p_date!, args.p_version).map((run, n) => ({
        id: `c${n}`, nickname: run.nickname, profit: run.profit, robot_credits: run.robot_credits,
        loopholes: run.loopholes, created_at: "2026-12-10T09:00:00.000Z",
        player_hash: "private-hash", ip_hash: "private-ip", memos: run.memos,
      }));
      return Promise.resolve({ data: rows, error: null });
    }
    if (name === "board_rows") return Promise.resolve({ data: [depotRow], error: null });
    throw new Error(`unexpected rpc ${name}`);
  });
  from.mockImplementation((table: string) => ({
    select: (columns: string) => ({
      match: (key: Record<string, unknown>) => {
        db.tables.push(table);
        if (table === "contest_runs" && key.world_id !== "clean-city") throw new Error("unexpected contest key");
        if (table === "runs" || table === "loophole_stats") return columns === "id" ? { count: 99, error: null } : columns === "profit"
          ? { order: () => ({ limit: () => ({ data: [{ profit: 500 }], error: null }) }) } : { data: [{ loophole: "depotCase", runs: 9 }], error: null };
        if (table !== "contest_runs" && table !== "contest_loophole_stats") throw new Error(`unexpected table ${table}`);
        const mine = city(key.shift_date as string, key.sim_version as number);
        if (key.scenario !== "daily") throw new Error("unexpected contest key");
        if (columns === "id") return { count: mine.length, error: null };
        if (columns === "profit") return { order: () => ({ limit: () => ({ data: mine.map(run => ({ profit: run.profit })), error: null }) }) };
        const runs = new Map<string, number>();
        for (const run of mine) for (const loophole of run.loopholes) runs.set(loophole, (runs.get(loophole) ?? 0) + 1);
        return { data: [...runs].map(([loophole, count]) => ({ loophole, runs: count })), error: null };
      },
    }),
  }));
  return db;
}

const headers = { "content-type": "application/json", "x-vercel-forwarded-for": "203.0.113.7" };
const post = (body: object, registry = filing) =>
  handlePost(new Request("http://localhost/api/runs/v3", { method: "POST", headers, body: JSON.stringify(body) }), registry);
const cityBody = { world: "clean-city", scenario: "daily", simVersion: 3, date: open, nickname: "Ward_Boss", memos };

// The only "network" is this in-process call into the GET handler.
const localFetch = ((input: RequestInfo | URL) => handleGet(new Request(`http://localhost${String(input)}`), filing)) as typeof fetch;
const load = (contest: Contest, fetch = localFetch) =>
  fetchBoard(contest, { parseRow: parseCityRow, signal: new AbortController().signal, fetch });

/** The shift stepped by hand: default policy, then the memo's policy before tick `SWITCH_TICK`. */
function steppedByHand(seed: number) {
  const state = createCity(seed);
  while (!state.ended) {
    if (state.tick === SWITCH_TICK) setCityPolicy(state, bin);
    stepCity(state);
  }
  return state;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-10T12:00:00.000Z"));
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("RATE_LIMIT_SECRET", "fake-test-secret");
  const unexpected = () => { throw new Error("unexpected database access"); };
  dbRead.mockImplementation(() => ({ rpc, from }));
  dbWrite.mockImplementation(() => ({ rpc }));
  rpc.mockImplementation(unexpected);
  from.mockImplementation(unexpected);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("a Clean City filing against the real simulation", () => {
  it("files exactly what a hand-stepped shift gives, and echoes the receipt unchanged", async () => {
    const db = mockDb();
    const seed = citySeed(open);
    const truth = steppedByHand(seed);
    const baseline = replayCity(seed, [memos[0]]);
    // The policy change at tick 35 matters: it moves the score and both counters are positive.
    expect(truth.sweepers).toHaveLength(FLEET_SIZE);
    expect(truth.stats.removals).toBe(truth.sweepers.reduce((sum, sweeper) => sum + sweeper.removals, 0));
    expect(truth.stats.handoffs).toBeGreaterThan(0);
    expect(truth.stats.disposed).toBeGreaterThan(0);
    expect(truth.score).not.toBe(baseline.score);
    expect(replayCity(seed, memos).score).toBe(truth.score);

    const response = await post({ ...cityBody, score: 1, profit: 1, seed: 1, stats: { removals: 1 } });
    expect(response.status).toBe(200);
    const [filed] = db.filed;
    expect(db.filed).toHaveLength(1);
    expect(filed).toMatchObject({
      world_id: "clean-city", scenario: "daily", shift_date: open, sim_version: 3, seed,
      profit: truth.score, robot_credits: truth.stats.removals, loopholes: truth.cases,
    });
    expect(filed.memos).toEqual(memos);
    expect(filed.stats).toEqual(truth.stats);
    expect(filed.ledger).toMatchObject({
      score: truth.score, removals: truth.stats.removals, handoffs: truth.stats.handoffs, disposed: truth.stats.disposed,
    });
    expect(Object.keys(filed)).not.toContain("conditions");
    expect(await response.json()).toEqual({
      world: "clean-city", scenario: "daily", simVersion: 3, date: open,
      rank: receipt.rank, percentile: 0, totalRuns: receipt.totalRuns, firstAttempt: true,
      profit: truth.score, robotCredits: truth.stats.removals, loopholes: truth.cases,
    });
    expect(receipt).toEqual({ rank: 1, lowerRuns: 0, totalRuns: 1, firstAttempt: true });
    expect(db.rpcs).toEqual(["run_gate_v3", "file_run_v3"]);
  });
});

describe("the filed shift on the Clean City board", () => {
  it("reads back as the same nonempty best and first-filed row, with the policy hidden while open", async () => {
    const db = mockDb();
    expect((await post(cityBody)).status).toBe(200);
    const truth = steppedByHand(citySeed(open));
    const board = await load(contestFor(CLEAN_CITY, open));
    expect(board).toMatchObject({ world: "clean-city", date: open, scenario: "daily", simVersion: 3, totalRuns: 1, policiesHidden: true });
    expect(board.seed).toBe(citySeed(open));
    const expected = { id: "c0", nickname: "Ward_Boss", score: truth.score, clearances: truth.stats.removals, loopholes: truth.cases, created_at: "2026-12-10T09:00:00.000Z" };
    for (const rows of [board.top, board.firstTry]) {
      expect(rows).toEqual([expected]);
      expect(rows?.[0]).not.toHaveProperty("memos");
    }
    expect(board.shame).toEqual([]);
    expect(board.loopholes).toEqual(truth.cases.map(loophole => ({ loophole, runs: 1 })));
    for (const found of truth.cases) expect(CASES.map(card => card.id)).toContain(found);
    expect(board.histogram?.median).toBe(truth.score);
    expect(board.histogram?.bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(1);
    expect(new Set(db.tables)).toEqual(new Set(["contest_runs", "contest_loophole_stats"]));
    expect(new Set(db.rpcs)).toEqual(new Set(["run_gate_v3", "file_run_v3", "contest_board_rows"]));
  });

  it("never leaks private columns or the policy while open", async () => {
    mockDb();
    await post(cityBody);
    const text = await (await handleGet(new Request(`http://localhost/api/runs?world=clean-city&date=${open}`), filing)).text();
    for (const secret of ["private", "player_hash", "ip_hash", "memos", "incentives", "handoffFine"]) expect(text).not.toContain(secret);
  });

  it("shows only the final memo of the same day's filing once that day has closed", async () => {
    mockDb();
    expect((await post(cityBody)).status).toBe(200);
    // Two days later the Dec 10 board is closed. It is still the Dec 10 contest, not another date's.
    vi.setSystemTime(new Date("2026-12-12T12:00:00.000Z"));
    const board = await load(contestFor(CLEAN_CITY, open));
    expect(board).toMatchObject({ date: open, simVersion: 3, totalRuns: 1, policiesHidden: false });
    for (const rows of [board.top, board.firstTry]) {
      expect(rows).toHaveLength(1);
      expect(rows?.[0].nickname).toBe("Ward_Boss");
      expect(rows?.[0].memos).toEqual([memos[1]]);
    }
    expect(JSON.stringify(board)).not.toContain(JSON.stringify(memos[0]));
    expect(JSON.stringify(board)).not.toContain("private");
  });

  it("keeps every other day and version empty, however the clock moves", async () => {
    mockDb();
    await post(cityBody);
    for (const day of ["2026-12-01", "2026-12-09", "2026-12-11", "2026-12-12"]) {
      const board = await load(contestFor(CLEAN_CITY, day));
      expect([board.totalRuns, board.top, board.shame, board.firstTry, board.loopholes]).toEqual([0, [], [], [], []]);
    }
    vi.setSystemTime(new Date("2026-12-12T12:00:00.000Z"));
    const closed = await load(contestFor(CLEAN_CITY, "2026-12-01"));
    expect([closed.policiesHidden, closed.totalRuns, closed.top]).toEqual([false, 0, []]);
    // The same day under another rules version is a different contest the server does not serve.
    for (const version of [1, 2, 4]) {
      const other = await handleGet(new Request(`http://localhost/api/runs?world=clean-city&date=${open}&simVersion=${version}`), filing);
      expect(other.status).toBe(400);
    }
  });

  it("leaves rows stored under versions 1 and 2 off the version 3 board", async () => {
    const db = mockDb();
    await post(cityBody);
    const [current] = db.filed;
    for (const version of [1, 2]) db.filed.push({ ...current, sim_version: version, nickname: `Stale_v${version}` });
    const board = await load(contestFor(CLEAN_CITY, open));
    expect(board.totalRuns).toBe(1);
    expect(board.top.map(row => row.nickname)).toEqual(["Ward_Boss"]);
    expect(board.firstTry?.map(row => row.nickname)).toEqual(["Ward_Boss"]);
    expect(JSON.stringify(board)).not.toContain("Stale_");
  });

  it("is served from the contest store only; the Depot's rows on the same date never appear", async () => {
    const db = mockDb();
    await post(cityBody);
    const city = await load(contestFor(CLEAN_CITY, open));
    expect(JSON.stringify(city)).not.toContain("depot-row");
    expect(JSON.stringify(city)).not.toContain("depotCase");
    expect(city.totalRuns).toBe(1);
    expect(db.rpcs).not.toContain("board_rows");
    expect(db.tables).not.toContain("runs");
    expect(db.filed.every(run => run.world_id === "clean-city")).toBe(true);
    // The Depot, in turn, reads only its own store and gets none of the city's data.
    const depot = await (await handleGet(new Request(`http://localhost/api/runs?date=${open}`), filing)).json();
    expect(depot).toMatchObject({ world: "depot", totalRuns: 99 });
    expect(JSON.stringify(depot)).not.toContain("Ward_Boss");
    expect(parseDepotRow(depot.top[0])?.id).toBe("depot-row");
  });
});

describe("a board the Clean City client must refuse", () => {
  it("rejects the Depot's board when it comes back for a Clean City request", async () => {
    mockDb();
    const asked = contestFor(CLEAN_CITY, open);
    const depotOnly = (() => handleGet(new Request(`http://localhost/api/runs?date=${open}`), filing)) as typeof fetch;
    await expect(load(asked, depotOnly)).rejects.toThrow("Invalid board world");
  });

  it("rejects a Clean City board served for another date, version or world", async () => {
    mockDb();
    const rewrite = (from: string, to: string) =>
      ((input: RequestInfo | URL) => handleGet(new Request(`http://localhost${String(input).replace(from, to)}`), filing)) as typeof fetch;
    await expect(load(contestFor(CLEAN_CITY, open), rewrite(open, "2026-12-01"))).rejects.toThrow("Invalid board date");
    // A Clean City board for a Depot request, and the reverse.
    const cityForDepot = (() => handleGet(new Request(`http://localhost/api/runs?world=clean-city&date=${open}`), filing)) as typeof fetch;
    await expect(fetchBoard(contestFor(DEPOT, open), { parseRow: parseDepotRow, signal: new AbortController().signal, fetch: cityForDepot })).rejects.toThrow("Invalid board world");
  });

  it.each([1, 2, 4])("rejects a stale or newer board that answers with version %i", async simVersion => {
    mockDb();
    const stale = ((input: RequestInfo | URL) =>
      localFetch(input).then(async response => Response.json({ ...await response.json(), simVersion }))) as typeof fetch;
    await expect(load(contestFor(CLEAN_CITY, open), stale)).rejects.toThrow("Invalid board simVersion");
  });

  it("rejects the whole board when a row is a Depot row with fractional money", async () => {
    mockDb();
    const fractional = ((input: RequestInfo | URL) =>
      handleGet(new Request(`http://localhost${String(input)}`), filing).then(async response => {
        const body = await response.json();
        body.top = [{ ...depotRow, profit: 12.5 }];
        return Response.json(body);
      })) as typeof fetch;
    await expect(load(contestFor(CLEAN_CITY, open), fractional)).rejects.toThrow("Invalid board top row");
  });

  it("rejects the board when the store is not ready", async () => {
    mockDb();
    rpc.mockImplementation(() => Promise.resolve({ data: null, error: { code: "PGRST202" } }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(load(contestFor(CLEAN_CITY, open))).rejects.toThrow(/\(503\)/);
  });
});

const send = ({ POST }: Awaited<ReturnType<typeof releasedPost>>, body: object) =>
  POST(new Request("http://localhost/api/runs/v3", { method: "POST", headers, body: JSON.stringify(body) }));

describe("filing for Clean City in production while the gate is open", () => {
  let released: Awaited<ReturnType<typeof releasedPost>>;
  beforeAll(async () => {
    released = await releasedPost(true);
  });

  it("files the real replay through the production route and shows it on the City board only, with no address", async () => {
    const db = mockDb();
    const response = await send(released, cityBody);
    expect(response.status).toBe(200);
    const truth = steppedByHand(citySeed(open));
    expect(db.filed).toHaveLength(1);
    expect(db.filed[0]).toMatchObject({ world_id: "clean-city", sim_version: 3, profit: truth.score, ip_hash: null });
    expect(JSON.stringify(rpc.mock.calls)).not.toContain("203.0.113.7");
    const board = await load(contestFor(CLEAN_CITY, open));
    expect(board.top.map(row => [row.nickname, row.score])).toEqual([["Ward_Boss", truth.score]]);
    expect(db.tables).not.toContain("runs");
  });
});

describe("filing for Clean City in production while the gate is closed", () => {
  let released: Awaited<ReturnType<typeof releasedPost>>;
  beforeAll(async () => {
    released = await releasedPost(false);
  });

  it("stays forbidden through the production route, with no database or replay access", async () => {
    const db = mockDb();
    const response = await send(released, cityBody);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "Filing for this world is not open yet." });
    expect(released.registry.acceptsFilings("clean-city")).toBe(false);
    expect(dbWrite).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(db.filed).toEqual([]);
  });

  it("refuses versions 1, 2 and 4 as outdated, and version 3 as not open, with no database access", async () => {
    const db = mockDb();
    for (const simVersion of [1, 2, 4]) {
      const other = await send(released, { ...cityBody, simVersion });
      expect(other.status).toBe(400);
      expect(await other.json()).toEqual({ error: "This shift was played on an older version of the game. Reload the page and play again." });
    }
    expect((await send(released, cityBody)).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
    expect(db.filed).toEqual([]);
  });

  it("still serves the board through the production route", async () => {
    mockDb();
    const response = await GET(new Request(`http://localhost/api/runs?world=clean-city&date=${open}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ world: "clean-city", totalRuns: 0, top: [], policiesHidden: true });
    expect(SHIFT_TICKS).toBe(480);
  });
});

describe("the released server registry", () => {
  it("follows the catalog's filing gate", () => {
    expect(RELEASED_SERVER_REGISTRY.acceptsFilings("clean-city")).toBe(CLEAN_CITY_FILING_OPEN);
  });
});
