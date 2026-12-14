import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_INCENTIVES, SIM_VERSION } from "../../../lib/sim/types";
import { POST } from "./v3/route";

const { rpc, runShift, dbRead, dbWrite } = vi.hoisted(() => ({
  rpc: vi.fn(), runShift: vi.fn(), dbRead: vi.fn(), dbWrite: vi.fn(),
}));
vi.mock("../../../lib/db", () => ({ dbRead, dbWrite }));
vi.mock("../../../lib/sim", () => ({ runShift, dailySeed: () => 123 }));

const date = "2026-12-10";
const CHARACTERS = "Letters, numbers and simple punctuation only";
const INVISIBLE = "Pick a visible name";

const post = (nickname: string) => POST(new Request("http://localhost/api/runs/v3", {
  method: "POST",
  headers: { "content-type": "application/json", "x-vercel-forwarded-for": "203.0.113.7" },
  body: JSON.stringify({ date, nickname, simVersion: SIM_VERSION, memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }] }),
}));

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${date}T12:00:00.000Z`));
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VERCEL_ENV", "production");
  vi.stubEnv("RATE_LIMIT_SECRET", "test-only");
  dbWrite.mockReturnValue({ rpc });
  runShift.mockReturnValue({ ledger: { profit: 1 }, stats: { robotCredits: 1 }, loopholes: [] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it.each([
  ["full-width letters and underscore", "Ａｄａ＿７", "Ada_7"],
  ["a ligature", "ﬁn", "fin"],
  ["a decomposed accent", "Zoé", "Zoé"],
  ["styled letters outside the BMP", "\u{1d400}\u{1d401}", "AB"],
  ["a no-break space inside", "A B", "A B"],
  ["surrounding spaces and a byte-order mark", "﻿　Ada \n", "Ada"],
  ["20 characters that start as 40 code units", "é".repeat(20), "é".repeat(20)],
])("files %s under its NFKC form", async (_, typed, filed) => {
  rpc.mockReturnValueOnce({
    single: () => ({ data: { conflicting_owner: null, recent_count: 0, recent_ip_count: 0 }, error: null }),
  }).mockResolvedValueOnce({ data: { rank: 1, lowerRuns: 0, totalRuns: 1, firstAttempt: false }, error: null });
  expect((await post(typed)).status).toBe(200);
  expect(rpc).toHaveBeenNthCalledWith(1, "run_gate_v3", expect.objectContaining({ p_name: filed }));
  expect(rpc).toHaveBeenNthCalledWith(2, "file_run_v3", expect.objectContaining({
    p_run: expect.objectContaining({ nickname: filed }),
  }));
});

it.each([
  ["a Hangul choseong filler", "ᅟ", INVISIBLE],
  ["a Hangul jungseong filler", "ᅠ", INVISIBLE],
  ["a Hangul filler", "ㅤ", INVISIBLE],
  ["a half-width Hangul filler", "ﾠ", INVISIBLE],
  ["a filler hidden beside a letter", "Aㅤ", INVISIBLE],
  ["punctuation only", "._-!?", INVISIBLE],
  ["a zero-width space", "A​B", CHARACTERS],
  ["a zero-width joiner", "A‍B", CHARACTERS],
  ["a word joiner", "A⁠B", CHARACTERS],
  ["an internal byte-order mark", "A﻿B", CHARACTERS],
  ["a soft hyphen", "A­B", CHARACTERS],
  ["a right-to-left override", "‮Ada", CHARACTERS],
  ["a variation selector", "A️", CHARACTERS],
  ["a blank braille cell", "⠀", CHARACTERS],
  ["a line break inside", "A\nB", CHARACTERS],
])("refuses %s before touching the database", async (_, typed, error) => {
  const response = await post(typed);
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error });
  for (const mock of [dbRead, dbWrite, rpc, runShift]) expect(mock).not.toHaveBeenCalled();
});

it.each([
  ["nothing", ""],
  ["only spaces", " 　  "],
  ["21 letters", "a".repeat(21)],
  ["20 characters that NFKC expands to 22", "ﬁ".repeat(11)],
])("refuses a length out of range: %s", async (_, typed) => {
  expect((await post(typed)).status).toBe(400);
  for (const mock of [dbRead, dbWrite, rpc, runShift]) expect(mock).not.toHaveBeenCalled();
});
