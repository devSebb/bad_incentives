import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_INCENTIVES, SHIFT_TICKS, SIM_VERSION } from "../../../lib/sim/types";
import { writesEnabled } from "../../../lib/writeGuard";
import { GET, POST } from "./route";
import { isCalendarDate, isOpenBoardDate, utcWindow } from "./window";

const { rpc, from, runShift, dbRead, dbWrite } = vi.hoisted(() => ({
  rpc: vi.fn(), from: vi.fn(), runShift: vi.fn(), dbRead: vi.fn(), dbWrite: vi.fn(),
}));
vi.mock("../../../lib/db", () => ({ dbRead, dbWrite }));
vi.mock("../../../lib/sim", () => ({ runShift, dailySeed: () => 123 }));

const date = "2026-12-10";
const noon = "2026-12-10T12:00:00.000Z";
const url = "http://localhost/api/runs";
const player = "manager_test-1234";
const ip = "203.0.113.7";
const ipHeaders = { "x-vercel-forwarded-for": ip, "x-forwarded-for": "192.0.2.9" };
const submission = { date, nickname: "A_B", simVersion: SIM_VERSION, memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }] };
const reload = { error: "This shift was played on an older version of the game. Reload the page and play again." };
const closed = { error: "That shift is closed" };
const disabled = { error: "Leaderboard submissions are disabled in this environment." };
const unsaved = { error: "Could not save your run" };

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const hmac = (bucket: string) => createHmac("sha256", "test-only").update(bucket).digest("hex");
const post = (body: object, headers?: HeadersInit) => POST(new Request(url, { method: "POST", headers, body: JSON.stringify(body) }));
const get = (query = "") => GET(new Request(url + query));
const gate = (conflicting_owner: string | null, recent_count: number, recent_ip_count = 0) => ({
  single: () => ({ data: { conflicting_owner, recent_count, recent_ip_count }, error: null }),
});
const allowSave = () => rpc.mockReturnValueOnce(gate(null, 0)).mockResolvedValueOnce({
  data: { rank: 1, lowerRuns: 0, totalRuns: 1, firstAttempt: false }, error: null,
});
function expectUntouched() {
  for (const mock of [dbRead, dbWrite, rpc, from, runShift]) expect(mock).not.toHaveBeenCalled();
}

const twoMemos = [{ tick: 0, incentives: DEFAULT_INCENTIVES }, { tick: 900, incentives: DEFAULT_INCENTIVES }];
const publicRow = { id: "1", nickname: "A_B", profit: -7, robot_credits: 2, loopholes: [], created_at: "2026-12-10T09:00:00.000Z" };
function board() {
  rpc.mockResolvedValue({ data: [{ ...publicRow, player_hash: "private", memos: twoMemos }], error: null });
  const match = vi.fn()
    .mockReturnValueOnce({ count: 1 }).mockReturnValueOnce({ data: [] })
    .mockReturnValueOnce({ order: () => ({ limit: () => ({ data: [{ profit: -7 }] }) }) });
  from.mockReturnValue({ select: () => ({ match }) });
  return match;
}
const boardBody = (boardDate: string, policiesHidden: boolean) => {
  const row = policiesHidden ? publicRow : { ...publicRow, memos: twoMemos.slice(-1) };
  return {
    world: "depot", date: boardDate, scenario: "daily", simVersion: SIM_VERSION,
    seed: 123, policiesHidden, top: [row], shame: [row], firstTry: [row], totalRuns: 1, loopholes: [],
    histogram: { bins: [{ from: -7, to: -7, count: 1 }], median: -7 },
  };
};
async function expectHiddenBoard(response: Response, boardDate: string) {
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).not.toContain("memos");
  expect(text).not.toContain("tick");
  expect(text).not.toContain("private");
  const body = JSON.parse(text);
  expect(body).toEqual(boardBody(boardDate, true));
  expect(body.policiesHidden).toBe(true);
  for (const rows of [body.top, body.shame, body.firstTry]) {
    expect(rows).toHaveLength(1);
    for (const row of rows) expect("memos" in row).toBe(false);
  }
}
async function expectRevealedBoard(response: Response, boardDate: string) {
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toEqual(boardBody(boardDate, false));
  expect(body.policiesHidden).toBe(false);
  for (const rows of [body.top, body.shame, body.firstTry]) {
    expect(rows).toHaveLength(1);
    for (const row of rows) expect(row.memos).toEqual([twoMemos[1]]);
  }
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  at(noon);
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("RATE_LIMIT_SECRET", "test-only");
  dbRead.mockReturnValue({ rpc, from });
  dbWrite.mockReturnValue({ rpc });
  runShift.mockReturnValue({ ledger: { profit: 51.127 }, stats: { robotCredits: 2 }, loopholes: [] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each(["short", player + "!", "a".repeat(65), null, player + "\n"])("rejects invalid player tokens", async invalid => {
  expect((await post({ ...submission, player: invalid }, ipHeaders)).status).toBe(400);
  expectUntouched();
});

it("validates JSON, memo order, closed shifts and board date before accessing the DB", async () => {
  const invalid = await POST(new Request(url, { method: "POST", headers: ipHeaders, body: "{" }));
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: "Invalid JSON" });
  expect((await post({ ...submission, memos: [{ tick: 1, incentives: DEFAULT_INCENTIVES }] }, ipHeaders)).status).toBe(400);
  const old = await post({ ...submission, date: "2000-01-01" }, ipHeaders);
  expect(old.status).toBe(400);
  expect(await old.json()).toEqual(closed);
  expect((await get("?date=bad")).status).toBe(400);
  expectUntouched();
});

it.each([
  { VERCEL: undefined, VERCEL_ENV: undefined },
  { VERCEL: undefined, VERCEL_ENV: "development" },
  { VERCEL: "1", VERCEL_ENV: "preview" },
  { VERCEL: "1", VERCEL_ENV: "staging" },
  { VERCEL: "1", VERCEL_ENV: undefined },
  { VERCEL: "1", VERCEL_ENV: "Production" },
  { VERCEL: undefined, VERCEL_ENV: "production" },
  { VERCEL: "true", VERCEL_ENV: "production" },
])("refuses writes outside Vercel production (VERCEL=$VERCEL, VERCEL_ENV=$VERCEL_ENV)", async env => {
  vi.stubEnv("VERCEL", env.VERCEL);
  vi.stubEnv("VERCEL_ENV", env.VERCEL_ENV);
  const response = await post({ ...submission, player }, ipHeaders);
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual(disabled);
  expectUntouched();
});

it("refuses rather than skips the IP limit when the secret and IP are missing outside production", async () => {
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("VERCEL_ENV", "development");
  vi.stubEnv("RATE_LIMIT_SECRET", undefined);
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  for (const headers of [ipHeaders, undefined]) {
    const response = await post(submission, headers);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(disabled);
  }
  expectUntouched();
  expect(error).not.toHaveBeenCalled();
  expect(warn).not.toHaveBeenCalled();
});

it("validates the body, version and date before the write guard outside production", async () => {
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("VERCEL_ENV", "development");
  const cases: [object, object][] = [
    [{ ...submission, memos: [{ tick: 1, incentives: DEFAULT_INCENTIVES }] }, { error: "First memo must be at tick 0" }],
    [{ ...submission, simVersion: SIM_VERSION - 1 }, reload],
    [{ ...submission, date: "2026-12-08" }, closed],
  ];
  const invalid = await POST(new Request(url, { method: "POST", body: "{" }));
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: "Invalid JSON" });
  for (const [body, error] of cases) {
    const response = await post(body, ipHeaders);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual(error);
  }
  expect((await post(submission, ipHeaders)).status).toBe(403);
  expectUntouched();
});

it("checks the schema, then the version, then the date", async () => {
  const stale = { ...submission, simVersion: SIM_VERSION - 1, date: "2026-12-08" };
  const schemaFirst = await post({ ...stale, memos: [{ tick: 1, incentives: DEFAULT_INCENTIVES }] }, ipHeaders);
  expect(schemaFirst.status).toBe(400);
  expect(await schemaFirst.json()).toEqual({ error: "First memo must be at tick 0" });
  const versionNext = await post(stale, ipHeaders);
  expect(versionNext.status).toBe(400);
  expect(await versionNext.json()).toEqual(reload);
  expectUntouched();
});

it("still serves the board outside production", async () => {
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("VERCEL_ENV", "development");
  vi.stubEnv("RATE_LIMIT_SECRET", undefined);
  board();
  await expectHiddenBoard(await get(), date);
  expect(dbRead).toHaveBeenCalledTimes(1);
  expect(dbWrite).not.toHaveBeenCalled();
});

it.each([
  ["missing", undefined],
  ["older", SIM_VERSION - 1],
  ["newer", SIM_VERSION + 1],
  ["negative", -1],
  ["a string", String(SIM_VERSION)],
  ["null", null],
])("rejects a %s simVersion before any DB call or replay", async (_label, simVersion) => {
  const response = await post({ ...submission, simVersion, sim_version: SIM_VERSION }, ipHeaders);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual(reload);
  expectUntouched();
});

it("accepts a memo on the last tick and rejects one on the closing tick", async () => {
  const memos = (tick: number) => [...submission.memos, { tick, incentives: DEFAULT_INCENTIVES }];
  const closing = await post({ ...submission, memos: memos(SHIFT_TICKS) }, ipHeaders);
  expect(SHIFT_TICKS).toBe(1800);
  expect(closing.status).toBe(400);
  expect(await closing.json()).toEqual({ error: "Memo ticks must be before the shift closes" });
  expectUntouched();

  allowSave();
  expect((await post({ ...submission, memos: memos(SHIFT_TICKS - 1) }, ipHeaders)).status).toBe(200);
  expect(runShift).toHaveBeenCalledExactlyOnceWith(123, memos(1799));
  expect(rpc.mock.calls[1][1].p_run.memos).toEqual(memos(1799));
});

it.each([-1, 1.5, 1799.5, SHIFT_TICKS + 1, "0", null])("rejects memo tick %s", async tick => {
  for (const memos of [[{ tick, incentives: DEFAULT_INCENTIVES }], [...submission.memos, { tick, incentives: DEFAULT_INCENTIVES }]]) {
    expect((await post({ ...submission, memos }, ipHeaders)).status).toBe(400);
  }
  expectUntouched();
});

it.each([
  ["2026-02-30", "2026-03-02T12:00:00.000Z"],
  ["2026-13-01", "2027-01-01T12:00:00.000Z"],
  ["2026-12-99", noon],
  ["0000-01-01", noon],
  ["0000-12-31", noon],
])("rejects the impossible calendar date %s", async (impossible, now) => {
  at(now);
  const filed = await post({ ...submission, date: impossible }, ipHeaders);
  expect(filed.status).toBe(400);
  expect(await filed.json()).toEqual(closed);
  const read = await get(`?date=${impossible}`);
  expect(read.status).toBe(400);
  expect(await read.json()).toEqual({ error: "Bad date" });
  expectUntouched();
});

it.each(["?date=", "?date=bad", "?date=2026-12-1", "?date=2026-12-10T00:00:00Z", "?date=2026-12-10%0A", "?date=%202026-12-10"])(
  "rejects the malformed board date %s",
  async query => {
    const response = await get(query);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Bad date" });
    expectUntouched();
  },
);

it.each(["?date=2026-12-10&date=2026-12-09", "?date=2026-12-10&date=2026-12-10", "?date=2026-12-01&date="])(
  "rejects duplicated board dates %s",
  async query => {
    const response = await get(query);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Bad date" });
    expectUntouched();
  },
);

it.each([
  { now: "2026-12-10T23:59:59.999Z", open: ["2026-12-10", "2026-12-09"], shut: ["2026-12-08", "2026-12-11"] },
  { now: "2026-12-11T00:00:00.000Z", open: ["2026-12-11", "2026-12-10"], shut: ["2026-12-09", "2026-12-12"] },
])("files only today's and yesterday's shift at $now", async ({ now, open, shut }) => {
  at(now);
  for (const shiftDate of shut) {
    const response = await post({ ...submission, date: shiftDate }, ipHeaders);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual(closed);
  }
  expectUntouched();
  for (const shiftDate of open) {
    allowSave();
    expect((await post({ ...submission, date: shiftDate }, ipHeaders)).status).toBe(200);
    expect(rpc.mock.lastCall?.[1].p_run.shift_date).toBe(shiftDate);
  }
  expect(rpc).toHaveBeenCalledTimes(4);
});

it.each([
  ["2026-12-10T23:59:59.999Z", "2026-12-10"],
  ["2026-12-11T00:00:00.000Z", "2026-12-11"],
])("defaults the board to the UTC date at %s", async (now, expected) => {
  at(now);
  const match = board();
  await expectHiddenBoard(await get(), expected);
  expect(rpc).toHaveBeenCalledWith("board_rows", { p_board: "top", p_date: expected, p_version: SIM_VERSION });
  expect(match.mock.calls).toEqual(Array(3).fill([{ shift_date: expected, sim_version: SIM_VERSION }]));
});

it.each([
  ["today by default", ""],
  ["today", "?date=2026-12-10"],
  ["yesterday", "?date=2026-12-09"],
  ["tomorrow", "?date=2026-12-11"],
  ["a far future date", "?date=9999-12-31"],
])("returns no memos while submissions are open: %s", async (_label, query) => {
  board();
  await expectHiddenBoard(await get(query), query.slice(-10) || date);
});

it.each(["2026-12-08", "2026-12-01"])("returns only the final memo for the closed board %s", async closedDate => {
  board();
  await expectRevealedBoard(await get(`?date=${closedDate}`), closedDate);
});

it("reveals a board's final memos only once its grace day has ended", async () => {
  at("2026-12-10T23:59:59.999Z");
  board();
  await expectHiddenBoard(await get("?date=2026-12-09"), "2026-12-09");
  at("2026-12-11T00:00:00.000Z");
  board();
  await expectRevealedBoard(await get("?date=2026-12-09"), "2026-12-09");
  board();
  await expectHiddenBoard(await get("?date=2026-12-10"), "2026-12-10");
});

it.each([undefined, player])("checks claims and limits before spending CPU on a shift", async identity => {
  rpc.mockReturnValueOnce(gate("another-hash", 0)).mockReturnValueOnce(gate(null, 10));
  const conflict = await post({ ...submission, player: identity }, ipHeaders);
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({ error: "That name belongs to another manager" });
  expect((await post({ ...submission, player: identity }, ipHeaders)).status).toBe(429);
  expect(runShift).not.toHaveBeenCalled();
});

it.each([undefined, player])("saves only hashed identifiers, verified score and server rules version", async identity => {
  rpc.mockReturnValueOnce(gate(null, 9, 39)).mockResolvedValueOnce({
    data: { rank: 3, lowerRuns: 2, totalRuns: 6, firstAttempt: !!identity }, error: null,
  });
  const response = await post({ ...submission, player: identity, profit: 1000, first_attempt: true, seed: 456, conditions: { payrollRate: 0, rain: null } }, ipHeaders);
  expect(response.status).toBe(200);
  expect(runShift).toHaveBeenCalledWith(123, submission.memos);
  const hash = identity ? createHash("sha256").update(identity).digest("hex") : null;
  const ipHash = createHmac("sha256", "test-only").update(ip).digest("hex");
  expect(JSON.stringify(rpc.mock.calls)).not.toContain(ip);
  expect(dbWrite).toHaveBeenCalledTimes(1);
  expect(dbRead).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenNthCalledWith(1, "run_gate_v3", { p_name: "A_B", p_hash: hash, p_ip_hash: ipHash });
  expect(rpc).toHaveBeenNthCalledWith(2, "file_run_v3", {
    p_limit: 10, p_ip_limit: 40, p_run: {
      world_id: "depot", scenario: "daily",
      shift_date: date, seed: 123, nickname: "A_B", memos: submission.memos, profit: 51.13,
      sim_version: SIM_VERSION, player_hash: hash, ip_hash: ipHash, robot_credits: 2, ledger: { profit: 51.127 },
      stats: { robotCredits: 2 }, loopholes: [],
    },
  });
  expect("simVersion" in rpc.mock.calls[1][1].p_run).toBe(false);
  expect(await response.json()).toEqual({
    world: "depot", date, scenario: "daily", simVersion: SIM_VERSION,
    rank: 3, percentile: 33, totalRuns: 6, firstAttempt: !!identity, profit: 51.13, robotCredits: 2, loopholes: [],
  });
});

it("hashes only the first trusted forwarded address", async () => {
  allowSave();
  expect((await post(submission, { "x-vercel-forwarded-for": ` ${ip} , 198.51.100.4` })).status).toBe(200);
  const ipHash = createHmac("sha256", "test-only").update(ip).digest("hex");
  expect(rpc.mock.calls[0][1].p_ip_hash).toBe(ipHash);
  expect(rpc.mock.calls[1][1].p_run.ip_hash).toBe(ipHash);
});

it.each([
  ["203.0.113.7", "203.0.113.7"],
  ["::ffff:203.0.113.7", "203.0.113.7"],
  ["::ffff:cb00:7107", "203.0.113.7"],
  ["0:0:0:0:0:FFFF:CB00:7107", "203.0.113.7"],
  ["2001:db8:1:2::1", "2001:db8:1:2::/64"],
  ["2001:0db8:0001:0002:0000:0000:0000:0002", "2001:db8:1:2::/64"],
  ["2001:DB8:1:2:aaaa:bbbb:cccc:dddd", "2001:db8:1:2::/64"],
  ["2001:db8:1:3::1", "2001:db8:1:3::/64"],
  ["2001:db8::1", "2001:db8:0:0::/64"],
  ["::1", "0:0:0:0::/64"],
  ["203.0.113.7, not-an-ip", "203.0.113.7"],
  ["2001:db8:1:2::1, 2001:db8::1::2", "2001:db8:1:2::/64"],
])("files the trusted address %s under the bucket %s", async (forwarded, bucket) => {
  allowSave();
  const response = await post(submission, { "x-vercel-forwarded-for": forwarded, "x-forwarded-for": "192.0.2.9" });
  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc.mock.calls[0][0]).toBe("run_gate_v3");
  expect(rpc.mock.calls[0][1].p_ip_hash).toBe(hmac(bucket));
  expect(rpc.mock.calls[1][0]).toBe("file_run_v3");
  expect(rpc.mock.calls[1][1].p_run.ip_hash).toBe(hmac(bucket));
  expect(hmac("2001:db8:1:3::/64")).not.toBe(hmac("2001:db8:1:2::/64"));
  expect(hmac("2001:db8:1:2::/64")).not.toBe(hmac("203.0.113.7"));
});

it.each([
  "not-an-ip", "203.0.113", "203.0.113.7:443", "[2001:db8::1]", "fe80::1%eth0", "999.1.1.1", "2001:db8::1::2",
  "::ffff:999.1.1.1", "198.51.100.007", "fe80::2%25eth1", "bad-first, 198.51.100.4",
])("fails closed in production on the malformed trusted address %s without logging it", async forwarded => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await post({ ...submission, player }, { "x-vercel-forwarded-for": forwarded, "x-forwarded-for": "192.0.2.9" });
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual(unsaved);
  expectUntouched();
  expect(error.mock.calls).toEqual([["runs submission failed", "Malformed x-vercel-forwarded-for in production"]]);
  expect(JSON.stringify(error.mock.calls)).not.toContain(forwarded);
});

it("rejects a full IP bucket before simulation even with no recent player submissions", async () => {
  rpc.mockReturnValueOnce(gate(null, 0, 40));
  const response = await post({ ...submission, player }, ipHeaders);
  expect(response.status).toBe(429);
  expect(await response.json()).toEqual({ error: "Too many submissions. Try again later." });
  expect(runShift).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledTimes(1);
});

it.each([
  ["no headers", undefined],
  ["only the client-controlled x-forwarded-for", { "x-forwarded-for": ip }],
  ["an empty trusted header", { "x-vercel-forwarded-for": " " }],
  ["an empty first trusted value", { "x-vercel-forwarded-for": ` , ${ip}` }],
])("fails closed every time in production when the trusted IP is missing: %s", async (_label, headers) => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  for (const body of [submission, { ...submission, player }]) {
    const response = await post(body, headers);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual(unsaved);
  }
  expectUntouched();
  expect(error.mock.calls).toEqual(Array(2).fill(["runs submission failed", "Missing x-vercel-forwarded-for in production"]));
});

it.each([undefined, ""])("fails before database access or simulation when the secret is missing in production", async secret => {
  vi.stubEnv("RATE_LIMIT_SECRET", secret);
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await post(submission, ipHeaders);
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual(unsaved);
  expectUntouched();
  expect(error.mock.calls).toEqual([["runs submission failed", "Missing RATE_LIMIT_SECRET in production"]]);
});

it.each([409, 429])("honors transaction-time rejection despite successful preflight", async status => {
  rpc.mockReturnValueOnce(gate(null, 0)).mockResolvedValueOnce({ error: { code: `PT${status}` } });
  expect((await post(submission, ipHeaders)).status).toBe(status);
});

it("requests only today's versioned boards and preserves the existing HUD contract", async () => {
  const match = board();
  const response = await get();
  expect(response.headers.get("Cache-Control")).toBe("public, s-maxage=10, stale-while-revalidate=30");
  await expectHiddenBoard(response, date);
  expect(dbRead).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledTimes(3);
  for (const p_board of ["top", "shame", "firstTry"]) {
    expect(rpc).toHaveBeenCalledWith("board_rows", { p_board, p_date: date, p_version: SIM_VERSION });
  }
  expect(match.mock.calls).toEqual(Array(3).fill([{ shift_date: date, sim_version: SIM_VERSION }]));
});

it("derives one UTC window from a single clock reading", () => {
  expect(utcWindow(new Date("2026-12-10T23:59:59.999Z"))).toEqual({ today: "2026-12-10", yesterday: "2026-12-09" });
  expect(utcWindow(new Date("2026-12-11T00:00:00.000Z"))).toEqual({ today: "2026-12-11", yesterday: "2026-12-10" });
  expect(utcWindow(new Date("2027-01-01T00:00:00.000Z"))).toEqual({ today: "2027-01-01", yesterday: "2026-12-31" });
  expect(utcWindow(new Date("2028-03-01T00:00:00.000Z"))).toEqual({ today: "2028-03-01", yesterday: "2028-02-29" });
  const window = utcWindow(new Date(noon));
  expect(["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"].map(d => isOpenBoardDate(d, window))).toEqual([false, true, true, true]);
  expect(["2028-02-29", "2026-12-31", "0001-01-01"].map(isCalendarDate)).toEqual([true, true, true]);
  expect([
    "2026-02-29", "2026-02-30", "2026-13-01", "2026-12-99", "2026-00-10", "2026-12-00", "", "2026-12-10\n", "0000-01-01", "0000-12-31",
  ].some(isCalendarDate)).toBe(false);
  expect(writesEnabled({ NODE_ENV: "test", VERCEL: "1", VERCEL_ENV: "production" })).toBe(true);
  expect(writesEnabled({ NODE_ENV: "production" })).toBe(false);
});
