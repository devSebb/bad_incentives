import { afterEach, describe, expect, it, vi } from "vitest";
import { contestFor, contestKey, DEPOT, type WorldDefinition } from "./catalog";
import {
  BoardError, boardRequestUrl, createBoardLoader, fetchBoard, msUntilNextUtcMidnight, parseBoard, utcDate, visibleBoard, watchUtcDate,
  type BoardSnapshot,
} from "./board";

type DepotRow = { id: string; profit: number };
type TidyRow = { id: string; nickname: string; tidiness: number };

const depotRow = (value: unknown): DepotRow | undefined => {
  const row = value as Partial<DepotRow> | null;
  return typeof row?.id === "string" && typeof row.profit === "number" ? { id: row.id, profit: row.profit } : undefined;
};
const tidyRow = (value: unknown): TidyRow | undefined => {
  const row = value as Partial<TidyRow> | null;
  return typeof row?.id === "string" && typeof row.nickname === "string" && Number.isFinite(row.tidiness)
    ? { id: row.id, nickname: row.nickname, tidiness: row.tidiness as number } : undefined;
};

const FIXTURE_WORLD: WorldDefinition = Object.freeze({
  id: "fixture-ward", slug: "fixture-ward", name: "Fixture Ward", scenario: "wards", simVersion: 7,
  scoreLabel: "Tidiness", robotMetricLabel: "Sweep credits",
});

const A = contestFor(DEPOT, "2026-12-10");
const B = contestFor(DEPOT, "2026-12-11");
const W = contestFor(FIXTURE_WORLD, "2026-12-11");

const body = (contest = A, extra: Record<string, unknown> = {}) => ({
  ...contest, totalRuns: 1, top: [{ id: "a", profit: 10 }], shame: [], loopholes: [{ loophole: "canal", runs: 1 }], ...extra,
});
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** A fetch whose responses are released by hand and which ignores abort. */
function manualFetch() {
  const calls: { url: string; init: RequestInit; reply: ReturnType<typeof deferred<Response>> }[] = [];
  const fetch = vi.fn((url: string | URL | Request, init?: RequestInit) => {
    const reply = deferred<Response>();
    calls.push({ url: String(url), init: init ?? {}, reply });
    return reply.promise;
  }) as unknown as typeof globalThis.fetch;
  return { fetch, calls };
}

function loaderWith<Row>(parseRow: (v: unknown) => Row | undefined) {
  const { fetch, calls } = manualFetch();
  const seen: BoardSnapshot<Row>[] = [];
  const loader = createBoardLoader({ parseRow, fetch, onChange: s => seen.push(s) });
  return { loader, calls, seen };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("parseBoard", () => {
  it("accepts a board whose identity matches the contest", () => {
    const board = parseBoard(body(A, { firstTry: [], policiesHidden: true, seed: 3, histogram: { bins: [{ from: 0, to: 1, count: 1 }], median: null } }), A, depotRow);
    expect(board).toMatchObject({ ...A, totalRuns: 1, top: [{ id: "a", profit: 10 }], firstTry: [], policiesHidden: true, seed: 3 });
  });

  it.each(["world", "date", "scenario", "simVersion"] as const)("rejects a mismatched or missing %s", field => {
    const wrong = { world: "other", date: "2026-12-09", scenario: "other", simVersion: A.simVersion + 1 }[field];
    expect(() => parseBoard(body(A, { [field]: wrong }), A, depotRow)).toThrow(BoardError);
    const missing: Record<string, unknown> = body(A);
    delete missing[field];
    expect(() => parseBoard(missing, A, depotRow)).toThrow(BoardError);
  });

  it("rejects a simVersion sent as a string", () => {
    expect(() => parseBoard(body(A, { simVersion: String(A.simVersion) }), A, depotRow)).toThrow(BoardError);
  });

  it.each([null, "board", 42, [], undefined])("rejects a non-object body %j", value => {
    expect(() => parseBoard(value, A, depotRow)).toThrow(BoardError);
  });

  it.each([
    ["non-array top", { top: {} }],
    ["missing shame", { shame: undefined }],
    ["non-array loopholes", { loopholes: "canal" }],
    ["bad loophole entry", { loopholes: [{ loophole: "canal", runs: "1" }] }],
    ["NaN totalRuns", { totalRuns: NaN }],
    ["negative totalRuns", { totalRuns: -1 }],
    ["fractional totalRuns", { totalRuns: 1.5 }],
    ["string totalRuns", { totalRuns: "1" }],
    ["non-array firstTry", { firstTry: {} }],
    ["string policiesHidden", { policiesHidden: "yes" }],
    ["string seed", { seed: "3" }],
    ["bad histogram", { histogram: { bins: [{ from: 0, to: 1 }], median: 0 } }],
    ["a row that fails parseRow", { shame: [{ id: "b" }] }],
  ])("rejects %s", (_, extra) => {
    expect(() => parseBoard(body(A, extra), A, depotRow)).toThrow(BoardError);
  });
});

describe("UTC clock helpers", () => {
  it("handles the last and first millisecond of a UTC day", () => {
    const last = new Date("2026-12-11T23:59:59.999Z"), first = new Date("2026-12-12T00:00:00.000Z");
    expect(utcDate(last)).toBe("2026-12-11");
    expect(utcDate(first)).toBe("2026-12-12");
    expect(msUntilNextUtcMidnight(last)).toBe(1);
    expect(msUntilNextUtcMidnight(first)).toBe(86_400_000);
  });

  it("watchUtcDate reports a change at UTC midnight and stops after unsubscribe", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T23:59:59.999Z"));
    const dates: string[] = [];
    const stop = watchUtcDate(date => dates.push(date));
    vi.advanceTimersByTime(1);
    expect(dates).toEqual(["2026-12-12"]);
    vi.advanceTimersByTime(86_400_000);
    expect(dates).toEqual(["2026-12-12", "2026-12-13"]);
    stop();
    vi.advanceTimersByTime(86_400_000);
    expect(dates).toHaveLength(2);
  });

  it("watchUtcDate re-checks when the tab becomes visible, only reporting real changes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T12:00:00Z"));
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", doc);
    const dates: string[] = [];
    const stop = watchUtcDate(date => dates.push(date));
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(dates).toEqual([]);
    vi.setSystemTime(new Date("2026-12-12T08:00:00Z"));
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(dates).toEqual([]);
    doc.visibilityState = "visible";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(dates).toEqual(["2026-12-12"]);
    stop();
  });
});

describe("boardRequestUrl", () => {
  it("names the full contest and appends fresh only when given", () => {
    const url = new URL(boardRequestUrl(W), "http://x");
    expect(url.pathname).toBe("/api/runs");
    expect(Object.fromEntries(url.searchParams)).toEqual({ world: "fixture-ward", date: "2026-12-11", scenario: "wards", simVersion: "7" });
    expect(new URL(boardRequestUrl(W, 123), "http://x").searchParams.get("fresh")).toBe("123");
    expect(boardRequestUrl(W, 123)).toBe(`${boardRequestUrl(W)}&fresh=123`);
  });
});

describe("fetchBoard", () => {
  const signal = new AbortController().signal;

  it("requests without caching and returns the validated board", async () => {
    const fetch = vi.fn(async () => json(body(A))) as unknown as typeof globalThis.fetch;
    await expect(fetchBoard(A, { parseRow: depotRow, signal, fresh: 5, fetch })).resolves.toMatchObject({ date: A.date });
    expect(fetch).toHaveBeenCalledWith(boardRequestUrl(A, 5), { signal, cache: "no-store" });
  });

  it("throws BoardError with the status for a non-ok response", async () => {
    const fetch = (async () => json({ error: "x" }, 503)) as typeof globalThis.fetch;
    const error = await fetchBoard(A, { parseRow: depotRow, signal, fetch }).catch(e => e);
    expect(error).toBeInstanceOf(BoardError);
    expect(error.status).toBe(503);
  });

  it("throws BoardError for invalid JSON", async () => {
    const fetch = (async () => new Response("{not json", { status: 200 })) as typeof globalThis.fetch;
    await expect(fetchBoard(A, { parseRow: depotRow, signal, fetch })).rejects.toBeInstanceOf(BoardError);
  });

  it("lets an AbortError through unchanged", async () => {
    const abort = new DOMException("aborted", "AbortError");
    const fetch = (async () => { throw abort; }) as typeof globalThis.fetch;
    await expect(fetchBoard(A, { parseRow: depotRow, signal, fetch })).rejects.toBe(abort);
  });
});

describe("createBoardLoader", () => {
  it("drops a late response for A after B starts, and applies B", async () => {
    const { loader, calls, seen } = loaderWith(depotRow);
    loader.load(A);
    loader.load(B);
    expect(calls[0].init.signal?.aborted).toBe(true);
    expect(seen).toEqual([{ key: contestKey(A), status: "loading" }, { key: contestKey(B), status: "loading" }]);
    calls[0].reply.resolve(json(body(A)));
    await flush();
    expect(seen).toHaveLength(2);
    expect(seen.every(s => s.status !== "ready" || s.key === contestKey(B))).toBe(true);
    calls[1].reply.resolve(json(body(B)));
    await flush();
    expect(seen.at(-1)).toMatchObject({ key: contestKey(B), status: "ready", board: { date: B.date } });
  });

  it("A→B→A drops the first A response and applies the second", async () => {
    const { loader, calls, seen } = loaderWith(depotRow);
    loader.load(A);
    loader.load(B);
    loader.load(A);
    calls[0].reply.resolve(json(body(A, { totalRuns: 111 })));
    calls[1].reply.resolve(json(body(B)));
    await flush();
    expect(seen.map(s => s.status)).toEqual(["loading", "loading", "loading"]);
    calls[2].reply.resolve(json(body(A, { totalRuns: 222 })));
    await flush();
    expect(seen.filter(s => s.status === "ready")).toEqual([{ key: contestKey(A), status: "ready", board: expect.objectContaining({ totalRuns: 222 }) }]);
  });

  it("aborts the previous request on switch and drops a fetch that ignores abort", async () => {
    const { loader, calls, seen } = loaderWith(depotRow);
    loader.load(A);
    const first = calls[0].init.signal!;
    loader.load(B);
    expect(first.aborted).toBe(true);
    expect(calls[1].init.signal?.aborted).toBe(false);
    calls[0].reply.resolve(json(body(A)));
    calls[1].reply.reject(new DOMException("aborted", "AbortError"));
    await flush();
    expect(seen.map(s => s.status)).toEqual(["loading", "loading", "error"]);
  });

  it("emits nothing for an aborted request, including after dispose", async () => {
    const { loader, calls, seen } = loaderWith(depotRow);
    loader.load(A);
    loader.dispose();
    expect(calls[0].init.signal?.aborted).toBe(true);
    calls[0].reply.reject(new DOMException("aborted", "AbortError"));
    loader.load(B);
    await flush();
    expect(seen).toEqual([{ key: contestKey(A), status: "loading" }]);
    expect(calls).toHaveLength(1);
  });

  it("retry issues a new request for the same contest and emits loading first", async () => {
    const { loader, calls, seen } = loaderWith(depotRow);
    loader.load(A);
    calls[0].reply.resolve(json({ error: "down" }, 500));
    await flush();
    expect(seen.at(-1)).toEqual({ key: contestKey(A), status: "error" });
    loader.retry({ fresh: 9 });
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toBe(boardRequestUrl(A, 9));
    expect(seen.at(-1)).toEqual({ key: contestKey(A), status: "loading" });
    calls[1].reply.resolve(json(body(A)));
    await flush();
    expect(seen.at(-1)).toMatchObject({ key: contestKey(A), status: "ready" });
  });

  it.each([["date", "2026-12-09"], ["simVersion", A.simVersion + 1]])("reports error, never ready, for a 200 with a different %s", async (field, value) => {
    const { loader, calls, seen } = loaderWith(depotRow);
    loader.load(A);
    calls[0].reply.resolve(json(body(A, { [field]: value })));
    await flush();
    expect(seen.map(s => s.status)).toEqual(["loading", "error"]);
  });

  it("loads a fixture world with its own scenario, version and score metric", async () => {
    const { loader, calls, seen } = loaderWith(tidyRow);
    loader.load(W);
    expect(calls[0].url).toBe(boardRequestUrl(W));
    const rows = [{ id: "w1", nickname: "Sweep", tidiness: 0.9 }];
    calls[0].reply.resolve(json({ ...W, totalRuns: 1, top: rows, shame: [], loopholes: [] }));
    await flush();
    expect(seen.at(-1)).toEqual({ key: contestKey(W), status: "ready", board: { ...W, totalRuns: 1, top: rows, shame: [], loopholes: [] } });
  });

  it("rejects a Depot-shaped row through the fixture parser", async () => {
    expect(tidyRow({ id: "d", nickname: "Crew", profit: 100 })).toBeUndefined();
    const { loader, calls, seen } = loaderWith(tidyRow);
    loader.load(W);
    calls[0].reply.resolve(json({ ...W, totalRuns: 1, top: [{ id: "d", nickname: "Crew", profit: 100 }], shame: [], loopholes: [] }));
    await flush();
    expect(seen.map(s => s.status)).toEqual(["loading", "error"]);
  });

  it("rejects a Depot board served for a fixture-world request", async () => {
    const { loader, calls, seen } = loaderWith(tidyRow);
    loader.load(W);
    calls[0].reply.resolve(json({ ...B, totalRuns: 0, top: [], shame: [], loopholes: [] }));
    await flush();
    expect(seen.map(s => s.status)).toEqual(["loading", "error"]);
  });
});

describe("visibleBoard", () => {
  const board = parseBoard(body(A), A, depotRow);
  const ready: BoardSnapshot<DepotRow> = { key: contestKey(A), status: "ready", board };

  it("shows a snapshot only for its own contest", () => {
    expect(visibleBoard(ready, A)).toEqual({ status: "ready", board });
    expect(visibleBoard(ready, B)).toEqual({ status: "loading" });
    expect(visibleBoard(ready, W)).toEqual({ status: "loading" });
    expect(visibleBoard(undefined, A)).toEqual({ status: "loading" });
    expect(visibleBoard({ key: contestKey(A), status: "error" }, A)).toEqual({ status: "error" });
    expect(visibleBoard({ key: contestKey(A), status: "error" }, B)).toEqual({ status: "loading" });
  });

  it("A→B→A never shows A's board while B is selected", async () => {
    const { loader, calls, seen } = loaderWith(depotRow);
    let latest: BoardSnapshot<DepotRow> | undefined;
    const views: string[] = [];
    const select = (contest: typeof A) => {
      loader.load(contest);
      latest = seen.at(-1);
      views.push(visibleBoard(latest, contest).status);
    };
    select(A);
    calls[0].reply.resolve(json(body(A)));
    await flush();
    latest = seen.at(-1);
    expect(visibleBoard(latest, A).status).toBe("ready");
    expect(visibleBoard(latest, B)).toEqual({ status: "loading" });
    select(B);
    select(A);
    calls[1].reply.resolve(json(body(B)));
    await flush();
    expect(visibleBoard(seen.at(-1), A)).toEqual({ status: "loading" });
    expect(views).toEqual(["loading", "loading", "loading"]);
  });
});
