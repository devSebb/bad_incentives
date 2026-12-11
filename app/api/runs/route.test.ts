import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_INCENTIVES, SIM_VERSION } from "../../../lib/sim/types";
import { GET, POST } from "./route";

const { rpc, from, runShift } = vi.hoisted(() => ({
  rpc: vi.fn(), from: vi.fn(), runShift: vi.fn(),
}));
vi.mock("../../../lib/db", () => ({
  dbRead: () => ({ rpc, from }), dbWrite: () => ({ rpc }), todayUTC: () => "2026-12-10",
}));
vi.mock("../../../lib/sim", () => ({ runShift, dailySeed: () => 123 }));

const date = "2026-12-10";
const url = "http://localhost/api/runs";
const player = "manager_test-1234";
const ip = "203.0.113.7";
const ipHeaders = { "x-vercel-forwarded-for": ip, "x-forwarded-for": "192.0.2.9" };
const submission = { date, nickname: "A_B", memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }] };
const post = (body: object, headers?: HeadersInit) => POST(new Request(url, { method: "POST", headers, body: JSON.stringify(body) }));
const gate = (conflicting_owner: string | null, recent_count: number, recent_ip_count = 0) => ({
  single: () => ({ data: { conflicting_owner, recent_count, recent_ip_count }, error: null }),
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("VERCEL_ENV", "development");
  vi.stubEnv("RATE_LIMIT_SECRET", "test-only");
  runShift.mockReturnValue({ ledger: { profit: 51.127 }, stats: { robotCredits: 2 }, loopholes: [] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each(["short", player + "!", "a".repeat(65), null, player + "\n"])("rejects invalid player tokens", async invalid => {
  expect((await post({ ...submission, player: invalid })).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
});

it("validates JSON, memo order, closed shifts and board date before accessing the DB", async () => {
  expect((await POST(new Request(url, { method: "POST", body: "{" }))).status).toBe(400);
  expect((await post({ ...submission, memos: [{ tick: 1, incentives: DEFAULT_INCENTIVES }] })).status).toBe(400);
  expect((await post({ ...submission, date: "2000-01-01" })).status).toBe(400);
  expect((await GET(new Request(`${url}?date=bad`))).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
});

it.each([undefined, player])("checks claims and limits before spending CPU on a shift", async identity => {
  rpc.mockReturnValueOnce(gate("another-hash", 0)).mockReturnValueOnce(gate(null, 10));
  const conflict = await post({ ...submission, player: identity });
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({ error: "That name belongs to another manager" });
  expect((await post({ ...submission, player: identity })).status).toBe(429);
  expect(runShift).not.toHaveBeenCalled();
});

it.each([undefined, player])("saves only hashed identifiers, verified score and server rules version", async identity => {
  rpc.mockReturnValueOnce(gate(null, 9, 39)).mockResolvedValueOnce({
    data: { rank: 3, lowerRuns: 2, totalRuns: 6, firstAttempt: !!identity }, error: null,
  });
  const response = await post({ ...submission, player: identity, profit: 1000, first_attempt: true, sim_version: -1 }, ipHeaders);
  expect(response.status).toBe(200);
  const hash = identity ? createHash("sha256").update(identity).digest("hex") : null;
  const ipHash = createHmac("sha256", "test-only").update(ip).digest("hex");
  expect(JSON.stringify(rpc.mock.calls)).not.toContain(ip);
  expect(rpc).toHaveBeenNthCalledWith(1, "run_gate_v2", { p_name: "A_B", p_hash: hash, p_ip_hash: ipHash });
  expect(rpc).toHaveBeenNthCalledWith(2, "file_run_v2", {
    p_limit: 10, p_ip_limit: 40, p_run: {
      shift_date: date, seed: 123, nickname: "A_B", memos: submission.memos, profit: 51.13,
      sim_version: SIM_VERSION, player_hash: hash, ip_hash: ipHash, robot_credits: 2, ledger: { profit: 51.127 },
      stats: { robotCredits: 2 }, loopholes: [],
    },
  });
  expect(await response.json()).toEqual({
    rank: 3, percentile: 33, totalRuns: 6, firstAttempt: !!identity, profit: 51.13, robotCredits: 2, loopholes: [],
  });
});

it("rejects a full IP bucket before simulation even with no recent player submissions", async () => {
  rpc.mockReturnValueOnce(gate(null, 0, 40));
  const response = await post({ ...submission, player }, ipHeaders);
  expect(response.status).toBe(429);
  expect(await response.json()).toEqual({ error: "Too many submissions. Try again later." });
  expect(runShift).not.toHaveBeenCalled();
  expect(rpc).toHaveBeenCalledTimes(1);
});

async function expectFiledWithoutIp(headers: HeadersInit) {
  rpc.mockClear().mockReturnValueOnce(gate(null, 0, 40)).mockResolvedValueOnce({
    data: { rank: 1, lowerRuns: 0, totalRuns: 1, firstAttempt: false }, error: null,
  });
  expect((await post(submission, headers)).status).toBe(200);
  expect(rpc.mock.calls[0][1].p_ip_hash).toBeNull();
  expect(rpc.mock.calls[1][1].p_run.ip_hash).toBeNull();
  expect(JSON.stringify(rpc.mock.calls)).not.toContain(ip);
}

it("skips the IP limit when the trusted header is absent and logs once in production", async () => {
  vi.stubEnv("VERCEL_ENV", "production");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  await expectFiledWithoutIp({ "x-forwarded-for": ip });
  await expectFiledWithoutIp({ "x-forwarded-for": ip });
  expect(error.mock.calls).toEqual([["Missing x-vercel-forwarded-for in production; skipping the IP submission limit."]]);
});

it("fails before database access or simulation when the secret is missing in production", async () => {
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("RATE_LIMIT_SECRET", undefined);
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await post(submission, ipHeaders);
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "Could not save your run" });
  expect(rpc).not.toHaveBeenCalled();
  expect(runShift).not.toHaveBeenCalled();
  expect(error.mock.calls).toEqual([["runs submission failed", "Missing RATE_LIMIT_SECRET in production"]]);
});

it("skips the IP limit and warns once when the secret is missing outside production", async () => {
  vi.stubEnv("RATE_LIMIT_SECRET", undefined);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  await expectFiledWithoutIp(ipHeaders);
  await expectFiledWithoutIp(ipHeaders);
  expect(warn.mock.calls).toEqual([["Missing RATE_LIMIT_SECRET; skipping the IP submission limit outside production."]]);
});

it.each([409, 429])("honors transaction-time rejection despite successful preflight", async status => {
  rpc.mockReturnValueOnce(gate(null, 0)).mockResolvedValueOnce({ error: { code: `PT${status}` } });
  expect((await post(submission, ipHeaders)).status).toBe(status);
});

it("requests only today's versioned boards and preserves the existing HUD contract", async () => {
  const row = { id: "1", nickname: "A_B", profit: -7, robot_credits: 2, created_at: date, memos: submission.memos, loopholes: [] };
  rpc.mockResolvedValue({ data: [{ ...row, player_hash: "private", memos: [{ tick: -1 }, ...row.memos] }], error: null });
  const match = vi.fn()
    .mockReturnValueOnce({ count: 1 }).mockReturnValueOnce({ data: [] })
    .mockReturnValueOnce({ order: () => ({ limit: () => ({ data: [{ profit: -7 }] }) }) });
  from.mockReturnValue({ select: () => ({ match }) });
  const response = await GET(new Request(url));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    date, seed: 123, top: [row], shame: [row], firstTry: [row], totalRuns: 1, loopholes: [],
    histogram: { bins: [{ from: -7, to: -7, count: 1 }], median: -7 },
  });
  for (const p_board of ["top", "shame", "firstTry"]) {
    expect(rpc).toHaveBeenCalledWith("board_rows", { p_board, p_date: date, p_version: SIM_VERSION });
  }
  expect(match.mock.calls).toEqual(Array(3).fill([{ shift_date: date, sim_version: SIM_VERSION }]));
});
