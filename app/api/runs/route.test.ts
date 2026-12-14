import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_INCENTIVES, SIM_VERSION } from "../../../lib/sim/types";
import { writesEnabled } from "../../../lib/writeGuard";
import { GET, POST } from "./route";
import { isCalendarDate, isOpenBoardDate, utcWindow } from "../../../lib/worlds/utc";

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

const at = (iso: string) => vi.setSystemTime(new Date(iso));
// Next passes the request to every handler. The legacy POST declares no parameter, so it has nothing to read.
const legacyPost: (request: Request) => Response | Promise<Response> = POST;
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

it.each<[string, string | undefined, HeadersInit | undefined]>([
  ["a valid v3 filing", JSON.stringify({ ...submission, player }), ipHeaders],
  ["a valid filing that names the Depot contest", JSON.stringify({ ...submission, world: "depot", scenario: "daily" }), ipHeaders],
  ["an older client's filing without simVersion", JSON.stringify({ date, nickname: "A_B", memos: submission.memos }), ipHeaders],
  ["a stale simVersion", JSON.stringify({ ...submission, simVersion: SIM_VERSION - 1 }), ipHeaders],
  ["a closed date", JSON.stringify({ ...submission, date: "2000-01-01" }), ipHeaders],
  ["an unknown world", JSON.stringify({ ...submission, world: "nowhere" }), ipHeaders],
  ["an invalid nickname", JSON.stringify({ ...submission, nickname: "" }), ipHeaders],
  ["invalid JSON", "{", ipHeaders],
  ["an empty body and no headers", undefined, undefined],
  ["a valid filing sent as application/json", JSON.stringify(submission), { ...ipHeaders, "content-type": "application/json" }],
])("refuses the legacy POST of %s with the reload message, unread, in production", async (_label, body, headers) => {
  expect(writesEnabled(process.env)).toBe(true);
  allowSave();
  const request = new Request(url, { method: "POST", headers, body });
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await legacyPost(request);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual(reload);
  expect(request.bodyUsed).toBe(false);
  expectUntouched();
  expect(error).not.toHaveBeenCalled();
});

it("refuses the legacy POST the same way outside production and without a rate-limit secret", async () => {
  vi.stubEnv("VERCEL", undefined);
  vi.stubEnv("VERCEL_ENV", "development");
  vi.stubEnv("RATE_LIMIT_SECRET", undefined);
  for (const body of [JSON.stringify(submission), "{"]) {
    const request = new Request(url, { method: "POST", headers: ipHeaders, body });
    const response = await legacyPost(request);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual(reload);
    expect(request.bodyUsed).toBe(false);
  }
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
  ["2026-02-30", "2026-03-02T12:00:00.000Z"],
  ["2026-13-01", "2027-01-01T12:00:00.000Z"],
  ["2026-12-99", noon],
  ["0000-01-01", noon],
  ["0000-12-31", noon],
])("rejects a board read for the impossible calendar date %s", async (impossible, now) => {
  at(now);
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
