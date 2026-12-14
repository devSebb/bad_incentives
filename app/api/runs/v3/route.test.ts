import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_INCENTIVES, SHIFT_TICKS, SIM_VERSION } from "../../../../lib/sim/types";
import * as route from "./route";
import { POST } from "./route";

const { rpc, from, runShift, dbRead, dbWrite } = vi.hoisted(() => ({
  rpc: vi.fn(), from: vi.fn(), runShift: vi.fn(), dbRead: vi.fn(), dbWrite: vi.fn(),
}));
vi.mock("../../../../lib/db", () => ({ dbRead, dbWrite }));
vi.mock("../../../../lib/sim", () => ({ runShift, dailySeed: () => 123 }));

const date = "2026-12-10";
const noon = "2026-12-10T12:00:00.000Z";
const url = "http://localhost/api/runs/v3";
const player = "manager_test-1234";
const ip = "203.0.113.7";
const ipHeaders = { "x-vercel-forwarded-for": ip, "x-forwarded-for": "192.0.2.9" };
const submission = { date, nickname: "A_B", simVersion: SIM_VERSION, memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }] };
const reload = { error: "This shift was played on an older version of the game. Reload the page and play again." };
const closed = { error: "That shift is closed" };
const disabled = { error: "Leaderboard submissions are disabled in this environment." };
const unsupported = { error: "Send the shift as application/json." };

const at = (iso: string) => vi.setSystemTime(new Date(iso));
const post = (body: object, headers?: Record<string, string>) =>
  POST(new Request(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
const gate = (conflicting_owner: string | null, recent_count: number, recent_ip_count = 0) => ({
  single: () => ({ data: { conflicting_owner, recent_count, recent_ip_count }, error: null }),
});
const allowSave = () => rpc.mockReturnValueOnce(gate(null, 0)).mockResolvedValueOnce({
  data: { rank: 1, lowerRuns: 0, totalRuns: 1, firstAttempt: false }, error: null,
});
function expectUntouched() {
  for (const mock of [dbRead, dbWrite, rpc, from, runShift]) expect(mock).not.toHaveBeenCalled();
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

it("exports only POST", () => {
  expect(Object.keys(route)).toEqual(["POST"]);
});

it.each<[string, string | undefined]>([
  ["no Content-Type", undefined],
  ["text/plain", "text/plain"],
  ["text/plain with a charset", "text/plain;charset=UTF-8"],
  ["a form post", "application/x-www-form-urlencoded"],
  ["a multipart form", "multipart/form-data; boundary=x"],
  ["a prefix lookalike", "application/jsonx"],
  ["a JSON sequence", "application/json-seq"],
  ["a text/json", "text/json"],
  ["a JSON with an unknown parameter", "application/json; profile=shift"],
  ["a JSON with a non-UTF-8 charset", "application/json; charset=latin1"],
  ["two media types", "application/json, text/plain"],
  ["a dangling semicolon", "application/json;"],
])("refuses %s with 415 before reading the body or touching the database", async (_label, contentType) => {
  const headers = contentType === undefined ? ipHeaders : { ...ipHeaders, "content-type": contentType };
  const request = new Request(url, { method: "POST", headers, body: new TextEncoder().encode(JSON.stringify({ ...submission, player })) });
  const response = await POST(request);
  expect(response.status).toBe(415);
  expect(await response.json()).toEqual(unsupported);
  expect(request.bodyUsed).toBe(false);
  expectUntouched();
});

it.each([
  "application/json",
  "Application/JSON",
  "application/json; charset=utf-8",
  "application/json ;charset=UTF-8",
  'application/json; charset="utf-8"',
])("accepts the media type %s and files a valid shift", async contentType => {
  allowSave();
  const request = new Request(url, { method: "POST", headers: { ...ipHeaders, "content-type": contentType }, body: new TextEncoder().encode(JSON.stringify({ ...submission, player })) });
  const response = await POST(request);
  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(dbWrite).toHaveBeenCalledTimes(1);
});

it.each(["short", player + "!", "a".repeat(65), null, player + "\n"])("rejects invalid player tokens", async invalid => {
  expect((await post({ ...submission, player: invalid }, ipHeaders)).status).toBe(400);
  expectUntouched();
});

it("validates JSON, memo order and closed shifts before accessing the DB", async () => {
  const invalid = await POST(new Request(url, { method: "POST", headers: { ...ipHeaders, "content-type": "application/json" }, body: "{" }));
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: "Invalid JSON" });
  expect((await post({ ...submission, memos: [{ tick: 1, incentives: DEFAULT_INCENTIVES }] }, ipHeaders)).status).toBe(400);
  const old = await post({ ...submission, date: "2000-01-01" }, ipHeaders);
  expect(old.status).toBe(400);
  expect(await old.json()).toEqual(closed);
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

it("still refuses writes outside production with no secret or address, and logs nothing", async () => {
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
  const invalid = await POST(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{" }));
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
])("rejects a filing for the impossible calendar date %s", async (impossible, now) => {
  at(now);
  const filed = await post({ ...submission, date: impossible }, ipHeaders);
  expect(filed.status).toBe(400);
  expect(await filed.json()).toEqual(closed);
  expectUntouched();
});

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

it.each([undefined, player])("checks claims and limits before spending CPU on a shift", async identity => {
  rpc.mockReturnValueOnce(gate("another-hash", 0)).mockReturnValueOnce(gate(null, 10));
  const conflict = await post({ ...submission, player: identity }, ipHeaders);
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({ error: "That name belongs to another manager" });
  expect((await post({ ...submission, player: identity }, ipHeaders)).status).toBe(429);
  expect(runShift).not.toHaveBeenCalled();
});

it.each([undefined, player])("saves only hashed identifiers, verified score and server rules version", async identity => {
  rpc.mockReturnValueOnce(gate(null, 9, 1_000_000)).mockResolvedValueOnce({
    data: { rank: 3, lowerRuns: 2, totalRuns: 6, firstAttempt: !!identity }, error: null,
  });
  const response = await post({ ...submission, player: identity, profit: 1000, first_attempt: true, seed: 456, conditions: { payrollRate: 0, rain: null } }, ipHeaders);
  expect(response.status).toBe(200);
  expect(runShift).toHaveBeenCalledWith(123, submission.memos);
  const hash = identity ? createHash("sha256").update(identity).digest("hex") : null;
  expect(JSON.stringify(rpc.mock.calls)).not.toContain(ip);
  if (identity) expect(JSON.stringify(rpc.mock.calls)).not.toContain(identity);
  expect(dbWrite).toHaveBeenCalledTimes(1);
  expect(dbRead).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(rpc).toHaveBeenNthCalledWith(1, "run_gate_v3", { p_name: "A_B", p_hash: hash, p_ip_hash: null });
  expect(rpc).toHaveBeenNthCalledWith(2, "file_run_v3", {
    p_limit: 10, p_ip_limit: 40, p_run: {
      world_id: "depot", scenario: "daily",
      shift_date: date, seed: 123, nickname: "A_B", memos: submission.memos, profit: 51.13,
      sim_version: SIM_VERSION, player_hash: hash, ip_hash: null, robot_credits: 2, ledger: { profit: 51.127 },
      stats: { robotCredits: 2 }, loopholes: [],
    },
  });
  expect("simVersion" in rpc.mock.calls[1][1].p_run).toBe(false);
  expect(await response.json()).toEqual({
    world: "depot", date, scenario: "daily", simVersion: SIM_VERSION,
    rank: 3, percentile: 33, totalRuns: 6, firstAttempt: !!identity, profit: 51.13, robotCredits: 2, loopholes: [],
  });
});

// Filing takes no network identity: no header, value or setting can put one into a call.
it.each<[string, Record<string, string> | undefined]>([
  ["no headers", undefined],
  ["the Vercel forwarded address", { "x-vercel-forwarded-for": ip }],
  ["a list of forwarded addresses", { "x-vercel-forwarded-for": ` ${ip} , 198.51.100.4` }],
  ["an IPv6 address", { "x-vercel-forwarded-for": "2001:db8:1:2::1" }],
  ["an empty forwarded address", { "x-vercel-forwarded-for": " " }],
  ["a malformed forwarded address", { "x-vercel-forwarded-for": "not-an-ip" }],
  ["a zoned forwarded address", { "x-vercel-forwarded-for": "fe80::1%eth0" }],
  ["every client-controlled address header", {
    "x-forwarded-for": ip, "x-real-ip": ip, forwarded: `for=${ip}`, "cf-connecting-ip": ip, "true-client-ip": ip, "x-client-ip": ip,
  }],
  ["forged identity headers", { "x-ip-hash": "forged-hash", "x-rate-limit-secret": "forged-secret" }],
])("files with a null address, with or without a configured secret, given %s", async (_label, headers) => {
  const spies = (["log", "info", "warn", "error"] as const).map(level => vi.spyOn(console, level).mockImplementation(() => {}));
  const hash = createHash("sha256").update(player).digest("hex");
  for (const secret of [undefined, "", "configured-secret"]) {
    vi.stubEnv("RATE_LIMIT_SECRET", secret);
    rpc.mockClear();
    allowSave();
    const response = await post(
      { ...submission, player, ip, ip_hash: "forged-hash", p_ip_hash: "forged-hash", rateLimitSecret: "forged-secret" },
      headers,
    );
    expect(response.status).toBe(200);
    expect(rpc.mock.calls.map(call => call[0])).toEqual(["run_gate_v3", "file_run_v3"]);
    expect(rpc.mock.calls[0][1]).toEqual({ p_name: "A_B", p_hash: hash, p_ip_hash: null });
    expect(rpc.mock.calls[1][1].p_ip_limit).toBe(40);
    expect(rpc.mock.calls[1][1].p_run.ip_hash).toBeNull();
    const seen = JSON.stringify([rpc.mock.calls, await response.json()]);
    for (const value of [ip, "198.51.100.4", "2001:db8", "forged", "configured-secret", player]) expect(seen).not.toContain(value);
  }
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
});

it.each([undefined, player])("accepts the tenth recent shift and refuses the eleventh, per player and name", async identity => {
  rpc.mockReturnValueOnce(gate(null, 9)).mockResolvedValueOnce({
    data: { rank: 1, lowerRuns: 0, totalRuns: 10, firstAttempt: false }, error: null,
  });
  expect((await post({ ...submission, player: identity })).status).toBe(200);
  expect(rpc.mock.calls[1][1].p_limit).toBe(10);
  rpc.mockClear();
  runShift.mockClear();
  rpc.mockReturnValueOnce(gate(null, 10));
  const eleventh = await post({ ...submission, player: identity });
  expect(eleventh.status).toBe(429);
  expect(await eleventh.json()).toEqual({ error: "Too many submissions. Try again later." });
  expect(runShift).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledTimes(1);
});

it.each([40, 41, 1_000_000])("ignores a shared-network count of %i", async networkCount => {
  rpc.mockReturnValueOnce(gate(null, 0, networkCount)).mockResolvedValueOnce({
    data: { rank: 1, lowerRuns: 0, totalRuns: 1, firstAttempt: false }, error: null,
  });
  expect((await post({ ...submission, player }, ipHeaders)).status).toBe(200);
  expect(runShift).toHaveBeenCalledTimes(1);
});

it.each([409, 429])("honors transaction-time rejection despite successful preflight", async status => {
  rpc.mockReturnValueOnce(gate(null, 0)).mockResolvedValueOnce({ error: { code: `PT${status}` } });
  expect((await post(submission, ipHeaders)).status).toBe(status);
});
