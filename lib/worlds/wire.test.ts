import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "../../app/api/runs/route";
import { POST } from "../../app/api/runs/v3/route";
import { parseDepotRow } from "../../components/hud/Leaderboard";
import { dailySeed, runShift } from "../sim";
import { DEFAULT_INCENTIVES, SIM_VERSION } from "../sim/types";
import { fetchBoard } from "./board";
import { contestFor, DEPOT, type Contest } from "./catalog";

// Wire check: the real route handlers on one side, the real client parsers on the other.
// Only lib/db is replaced, and every mock fails closed. Nothing here touches a network or a database.
const { rpc, from, dbRead, dbWrite } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), dbRead: vi.fn(), dbWrite: vi.fn() }));
vi.mock("../db", () => ({ dbRead, dbWrite }));

const open = "2026-12-10";
const closed = "2026-12-01";
const memo = { tick: 0, incentives: DEFAULT_INCENTIVES };
const lastMemo = { tick: 900, incentives: { ...DEFAULT_INCENTIVES, perDelivery: 1 } };
const row = { id: "r1", nickname: "A_B", profit: 12.5, robot_credits: 3, loopholes: ["x"], created_at: "2026-12-10T09:00:00.000Z" };
const dbRow = { ...row, player_hash: "private-hash", ip_hash: "private-ip", memos: [memo, lastMemo] };
const round2 = (n: number) => Math.round(n * 100) / 100;

function mockBoardDb() {
  rpc.mockImplementation(async () => ({ data: [dbRow], error: null }));
  const keys: unknown[] = [];
  from.mockImplementation(() => ({
    select: (columns: string) => ({
      match: (key: unknown) => {
        keys.push(key);
        if (columns === "id") return { count: 4, error: null };
        if (columns === "profit") return { order: () => ({ limit: () => ({ data: [{ profit: 12.5 }], error: null }) }) };
        return { data: [{ loophole: "x", runs: 2 }], error: null };
      },
    }),
  }));
  return keys;
}

// The only "network" is this in-process call into the production GET.
const localFetch = ((input: RequestInfo | URL) => GET(new Request(`http://localhost${String(input)}`))) as typeof fetch;
const load = (contest: Contest) =>
  fetchBoard(contest, { parseRow: parseDepotRow, signal: new AbortController().signal, fetch: localFetch });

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

describe("GET /api/runs against the client", () => {
  it("serves a nonempty open board the client accepts, with policies hidden", async () => {
    const keys = mockBoardDb();
    const contest = contestFor(DEPOT, open);
    const board = await load(contest);
    expect(board).toMatchObject({ world: "depot", date: open, scenario: "daily", simVersion: SIM_VERSION, totalRuns: 4, policiesHidden: true });
    expect(board.seed).toBe(dailySeed(open));
    for (const rows of [board.top, board.shame, board.firstTry]) {
      expect(rows).toEqual([row]);
      expect(rows?.[0]).not.toHaveProperty("memos");
    }
    expect(board.loopholes).toEqual([{ loophole: "x", runs: 2 }]);
    expect(keys).not.toHaveLength(0);
    expect(keys.every(k => JSON.stringify(k) === JSON.stringify({ shift_date: open, sim_version: SIM_VERSION }))).toBe(true);
    expect(rpc).toHaveBeenCalledWith("board_rows", expect.objectContaining({ p_date: open, p_version: SIM_VERSION }));
  });

  it("serves a closed board with only each row's final memo", async () => {
    mockBoardDb();
    const board = await load(contestFor(DEPOT, closed));
    expect(board.policiesHidden).toBe(false);
    for (const rows of [board.top, board.shame, board.firstTry]) expect(rows).toEqual([{ ...row, memos: [lastMemo] }]);
  });

  it("never leaks private columns on the wire", async () => {
    mockBoardDb();
    const text = await (await GET(new Request(`http://localhost/api/runs?date=${open}`))).text();
    expect(text).not.toContain("private");
    expect(text).not.toContain("player_hash");
  });

  it("accepts a legacy date-only request and echoes the Depot contest", async () => {
    mockBoardDb();
    const response = await GET(new Request(`http://localhost/api/runs?date=${closed}`));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ world: "depot", date: closed, scenario: "daily", simVersion: SIM_VERSION });
    // The same body satisfies the client's strict contest match.
    await expect(load(contestFor(DEPOT, closed))).resolves.toMatchObject({ date: closed });
  });

  it.each([
    ["unreleased world", "world=other&scenario=daily"],
    ["unreleased scenario", "world=depot&scenario=weekly"],
    ["mixed world and scenario", "world=depot&scenario=other"],
    ["stale version", `world=depot&scenario=daily&simVersion=${SIM_VERSION - 1}`],
    ["future version", `world=depot&scenario=daily&simVersion=${SIM_VERSION + 1}`],
    ["repeated world", "world=depot&world=depot"],
  ])("rejects %s before touching the database", async (_name, query) => {
    const response = await GET(new Request(`http://localhost/api/runs?${query}&date=${open}`));
    expect(response.status).toBe(400);
    expect(dbRead).not.toHaveBeenCalled();
  });

  it("makes the client reject a board for a different contest than it asked for", async () => {
    mockBoardDb();
    const asked = contestFor(DEPOT, open);
    const wrong = ((input: RequestInfo | URL) => GET(new Request(`http://localhost${String(input).replace(open, closed)}`))) as typeof fetch;
    await expect(fetchBoard(asked, { parseRow: parseDepotRow, signal: new AbortController().signal, fetch: wrong })).rejects.toThrow();
  });
});

describe("POST /api/runs/v3 from the client's contest fields", () => {
  const headers = { "content-type": "application/json", "x-vercel-forwarded-for": "203.0.113.7" };
  const send = (body: object) =>
    POST(new Request("http://localhost/api/runs/v3", { method: "POST", headers, body: JSON.stringify(body) }));
  const valid = { world: "depot", scenario: "daily", simVersion: SIM_VERSION, date: open, nickname: "A_B", memos: [memo] };
  const receipt = { rank: 2, lowerRuns: 3, totalRuns: 4, firstAttempt: true };
  function allowFiling() {
    const filed: Record<string, unknown>[] = [];
    rpc.mockImplementation((name: string, args: { p_run?: Record<string, unknown> }) => {
      if (name === "run_gate_v3") return { single: () => ({ data: { conflicting_owner: null, recent_count: 0, recent_ip_count: 0 }, error: null }) };
      if (name === "file_run_v3") { filed.push(args.p_run!); return Promise.resolve({ data: receipt, error: null }); }
      throw new Error(`unexpected rpc ${name}`);
    });
    return filed;
  }

  it("files a replayed score under the server's contest and echoes it flat", async () => {
    const filed = allowFiling();
    const response = await send(valid);
    expect(response.status).toBe(200);
    const body = await response.json();
    const seed = dailySeed(open);
    const truth = runShift(seed, [memo]);
    expect(filed).toHaveLength(1);
    expect(filed[0]).toMatchObject({
      world_id: "depot", scenario: "daily", shift_date: open, sim_version: SIM_VERSION,
      seed, memos: [memo], profit: round2(truth.ledger.profit),
    });
    expect(body).toMatchObject({
      world: "depot", date: open, scenario: "daily", simVersion: SIM_VERSION,
      rank: 2, totalRuns: 4, firstAttempt: true, profit: round2(truth.ledger.profit),
    });
    expect(body.percentile).toEqual(expect.any(Number));
  });

  it("ignores forged score, conditions and seed", async () => {
    const filed = allowFiling();
    const response = await send({
      ...valid, profit: 999_999, score: 999_999, robotCredits: 999, seed: 1, conditions: { demand: 99 },
      ledger: { profit: 999_999 }, stats: {}, loopholes: ["forged"],
    });
    expect(response.status).toBe(200);
    const truth = runShift(dailySeed(open), [memo]);
    expect(filed[0].seed).toBe(dailySeed(open));
    expect(filed[0].profit).toBe(round2(truth.ledger.profit));
    expect(filed[0].loopholes).toEqual(truth.loopholes);
    expect(filed[0]).not.toHaveProperty("conditions");
    expect((await response.json()).profit).toBe(round2(truth.ledger.profit));
  });

  it("files the legacy Depot body that omits world and scenario under the Depot contest", async () => {
    const filed = allowFiling();
    const legacy = { date: valid.date, nickname: valid.nickname, simVersion: SIM_VERSION, memos: valid.memos };
    expect((await send(legacy)).status).toBe(200);
    expect(filed[0]).toMatchObject({ world_id: "depot", scenario: "daily", sim_version: SIM_VERSION });
  });

  it.each([
    ["unreleased world", { world: "other" }],
    ["unreleased scenario", { scenario: "weekly" }],
    ["stale version", { simVersion: SIM_VERSION - 1 }],
    ["future version", { simVersion: SIM_VERSION + 1 }],
    ["version as string", { simVersion: String(SIM_VERSION) }],
    ["missing version", { simVersion: undefined }],
  ])("rejects %s with no database access", async (_name, override) => {
    const response = await send({ ...valid, ...override });
    expect(response.status).toBe(400);
    expect(dbWrite).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});
