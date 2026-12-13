import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_INCENTIVES } from "../sim/types";
import { CLEAN_CITY, DEPOT, contestFor } from "../worlds/catalog";
import { DEFAULT_POLICY } from "../worlds/clean-city/types";
import {
  EMPTY, FACTORY, ROSTER, equip, recordCompletion, recordFiling, robotKey, type Completion, type Look,
} from ".";
import { getSnapshot, serverSnapshot, subscribe } from "./store";
import { useGarage, useLook } from "./useGarage";

const KEY = "gd.garage.v1";
const date = "2026-12-11";
const pip = robotKey("depot", "Pip");
const olive = robotKey("clean-city", "Olive");
const memo = (tick: number, perDelivery = 3) => ({ tick, incentives: { ...DEFAULT_INCENTIVES, perDelivery } });
const depot: Completion = {
  contest: contestFor(DEPOT, date), memos: [memo(0)], cases: ["canal"],
  robots: [{ name: "Pip", credits: -8 }], profit: 123.456, robotCredits: -8,
};
const city: Completion = {
  contest: contestFor(CLEAN_CITY, date), memos: [{ tick: 0, incentives: DEFAULT_POLICY }],
  cases: ["curbPingPong"], robots: [{ name: "Olive", credits: 13, binned: 2, handoffs: 3 }],
};
const receipt = {
  ...depot.contest, rank: 2, totalRuns: 10, percentile: 70, firstAttempt: false,
  profit: 123.46, robotCredits: -8, loopholes: depot.cases,
};
const blue: Look = { paint: "signal", pin: "none" };
let raw: string | null;
const storage = {
  getItem: vi.fn((key: string) => key === KEY ? raw : null),
  setItem: vi.fn((key: string, value: string) => { if (key === KEY) raw = value; }),
};

beforeEach(() => {
  raw = null;
  vi.clearAllMocks();
  const locks = { request: async (_key: string, run: () => unknown) => run() };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: storage, navigator: { locks } }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("completed shifts and ranked filings", () => {
  it("deduplicates by frozen contest and ordered notches, including same-tick Depot edits", async () => {
    const memos = [memo(0), memo(12, 4), memo(12, 2), memo(1799)];
    const shift = { ...depot, memos };
    const copy = memos.map(({ incentives, tick }) => ({
      incentives: Object.fromEntries(Object.entries(incentives).reverse()) as typeof incentives, tick,
    }));
    expect((await recordCompletion(shift)).unlocked).toEqual(["First shift", "Founders Edition"]);
    const repeat = await recordCompletion({ ...shift, memos: copy, profit: 9, cases: ["aligned"], robots: [] });
    expect(repeat).toMatchObject({ status: "duplicate", unlocked: [], progress: { shifts: 1, filings: 0 } });
    expect(repeat.progress.pins.find(p => p.id === "laurel")?.earned).toBe(false);
    const swapped = [memos[0], memos[2], memos[1], memos[3]];
    await recordCompletion({ ...depot, memos: swapped });
    const later = await recordCompletion({ ...depot, memos: [memo(0), memo(11, 4), ...memos.slice(2)] });
    expect(later.progress).toMatchObject({ shifts: 3, days: 1, service: { [pip]: { shifts: 3 } } });
    const filed = await recordFiling(shift, receipt);
    expect(filed).toMatchObject({ status: "saved", unlocked: ["On the record"], progress: { filings: 1, filedDays: 1, shifts: 3 } });
    expect((await recordFiling(shift, { ...receipt, rank: 1 })).status).toBe("duplicate");
    expect((await recordFiling({ ...depot, memos: swapped }, receipt)).progress).toMatchObject({ filings: 2, filedDays: 1 });
  });

  it("checks the actual recorded result, not just matching arguments or a board response", async () => {
    expect((await recordFiling(depot, receipt)).status).toBe("invalid");
    await recordCompletion(depot);
    await recordCompletion(city);
    const saved = raw;
    for (const bad of [
      null, { ...depot.contest, top: [], totalRuns: 10 }, ...[
        { world: "clean-city" }, { date: "2026-12-12" }, { simVersion: 2 }, { scenario: "other" },
        { rank: 0 }, { rank: 2.5 }, { rank: 11 }, { rank: "1" }, { percentile: 101 }, { totalRuns: undefined },
        { firstAttempt: 1 }, { profit: 123.45 }, { robotCredits: -8.01 }, { loopholes: [] }, { error: "failed" },
      ].map(patch => ({ ...receipt, ...patch })),
    ]) expect((await recordFiling(depot, bad)).status).toBe("invalid");
    expect((await recordFiling({ ...depot, profit: 9 }, { ...receipt, profit: 9 })).status).toBe("invalid");
    expect((await recordFiling({ ...depot, cases: [] }, { ...receipt, loopholes: [] })).status).toBe("invalid");
    expect((await recordFiling({ ...depot, memos: [memo(0, 1)] }, receipt)).status).toBe("invalid");
    expect((await recordFiling(city, { ...receipt, ...city.contest, loopholes: city.cases })).status).toBe("invalid");
    expect(raw).toBe(saved);
  });

  it("needs both result metrics for filing but neither for playing; a retry cannot replace missing proof", async () => {
    for (const field of ["profit", "robotCredits"] as const) {
      raw = null;
      expect((await recordCompletion({ ...depot, [field]: undefined })).status).toBe("saved");
      expect((await recordCompletion(depot)).status).toBe("duplicate");
      expect((await recordFiling(depot, receipt)).status).toBe("invalid");
    }
  });

  it("refuses invalid contests, policies, cases and robot metrics without a write", async () => {
    const opening = city.memos[0];
    for (const input of [
      ...[{ date: "2026-02-29" }, { simVersion: 2 }, { scenario: "test" }, { world: "city" }]
        .map(patch => ({ ...depot, contest: { ...depot.contest, ...patch } })),
      ...[[], [memo(1)], [memo(0, 6)], [memo(0, 0.5)], [memo(0), memo(1800)], [memo(0), memo(2), memo(1)],
        Array.from({ length: 81 }, (_, i) => memo(i)), city.memos].map(memos => ({ ...depot, memos })),
      { ...city, memos: [opening, opening] }, { ...city, memos: [opening, { ...opening, tick: 480 }] },
      { ...depot, cases: city.cases }, { ...city, cases: ["verifiedBinRun", "verifiedBinRun"] },
      { ...city, robots: depot.robots }, { ...city, robots: [{ ...city.robots[0], binned: -1 }] },
      { ...depot, robots: [...depot.robots, ...depot.robots] }, { ...depot, profit: Infinity },
    ]) expect((await recordCompletion(input)).status).toBe("invalid");
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("keeps totals, service and medals across old day compaction without reopening a day", async () => {
    for (let i = 0; i < 35; i++) {
      const date = new Date(Date.UTC(2020, 0, 1 + i * 3)).toISOString().slice(0, 10);
      const shift = { ...depot, contest: contestFor(DEPOT, date) };
      await recordCompletion(shift);
      await recordFiling(shift, { ...receipt, date });
    }
    const before = raw;
    const old = { ...depot, contest: contestFor(DEPOT, "2020-01-01") };
    await recordCompletion(old);
    const late = await recordFiling(old, { ...receipt, ...old.contest });
    expect(raw).toBe(before);
    expect(late.progress).toMatchObject({ shifts: 35, days: 35, filings: 35, filedDays: 35, service: { [pip]: { shifts: 35 } } });
    expect(late.progress.paints.find(p => p.id === "service")?.earned).toBe(true);
  });

  it("retains v3 history across changed rules and counts the same policy under a new version", async () => {
    const look: Look = { paint: "night", pin: "laurel" };
    await recordCompletion(depot);
    await recordFiling(depot, receipt);
    await recordCompletion({ ...depot, memos: [memo(0), memo(1799, 5)] });
    await recordCompletion({ ...city, cases: ["verifiedBinRun"] });
    expect((await equip("clean-city", "Olive", look)).status).toBe("saved");
    const old = JSON.parse(raw!).days[date];

    vi.resetModules();
    vi.doMock("../sim/types", async importOriginal => ({
      ...await importOriginal<typeof import("../sim/types")>(),
      SIM_VERSION: 4, SHIFT_TICKS: 900, MAX_NOTCH: 4, LOOPHOLES: [{ id: "newCase" }],
    }));
    vi.doMock("../worlds/clean-city/types", async importOriginal => ({
      ...await importOriginal<typeof import("../worlds/clean-city/types")>(),
      SIM_VERSION: 4, LEVERS: [{ id: "disposal" }], CASES: [],
    }));
    try {
      const next = await import("./store");
      expect((await next.recordCompletion(depot)).status).toBe("invalid");
      expect((await next.recordFiling(depot, receipt)).status).toBe("invalid");
      const shift = { ...depot, contest: { ...depot.contest, simVersion: 4 }, cases: ["newCase"] };
      expect((await next.recordCompletion({ ...shift, cases: depot.cases })).status).toBe("invalid");
      expect((await next.recordCompletion(shift)).status).toBe("saved");
      expect(await next.recordCompletion(shift)).toMatchObject({
        status: "duplicate",
        progress: {
          shifts: 4, days: 1, filings: 1, filedDays: 1, looks: { [olive]: look },
          service: { [pip]: { shifts: 3, credits: -8 }, [olive]: { shifts: 1, credits: 13, binned: 2 } },
        },
      });
      expect(JSON.parse(raw!).days[date].slice(0, 3)).toEqual(old);
    } finally {
      vi.doUnmock("../sim/types");
      vi.doUnmock("../worlds/clean-city/types");
      vi.resetModules();
    }
  });
});

describe("fleet and awards", () => {
  it("keeps the game rosters and starts with only the free fittings", () => {
    expect(ROSTER.map(r => r.name)).toEqual([
      "Pip", "Bolt", "Rivet", "Nib", "Tock", "Dot", "Widget", "Gizmo", "Olive", "Basil", "Mint", "Sage", "Fennel", "Thyme",
    ]);
    expect(EMPTY.paints.filter(p => p.earned).map(p => p.id)).toEqual(["factory", "signal"]);
    expect(EMPTY.pins.filter(p => p.earned).map(p => p.id)).toEqual(["none"]);
    expect(EMPTY.medals).toHaveLength(7);
    expect(EMPTY.medals.every(m => !m.earned && m.current === 0)).toBe(true);
  });

  it("unlocks by world, case and skipped UTC days; updates latest service only on distinct play", async () => {
    await recordCompletion(depot);
    const both = await recordCompletion(city);
    expect(both.unlocked).toEqual(["Both worlds", "After hours"]);
    expect(both.progress).toMatchObject({
      days: 1, shifts: 2, service: { [olive]: { date, credits: 13, binned: 2, handoffs: 3, shifts: 1 } },
    });
    const second = await recordCompletion({
      ...city, cases: ["verifiedBinRun"], memos: [...city.memos, { tick: 479, incentives: DEFAULT_POLICY }],
    });
    expect(second.unlocked).toEqual(["Field investigator", "Verified bin run", "Inspector pin", "Laurel"]);
    const aligned = await recordCompletion({ ...depot, cases: ["aligned"], memos: [memo(0, 2)] });
    expect(aligned.unlocked).toEqual(["Aligned incentives"]);
    await recordFiling(depot, receipt);
    for (const day of [13, 19, 23, 31]) {
      const date = `2026-12-${day}`;
      const result = await recordCompletion({ ...depot, contest: contestFor(DEPOT, date), robots: [{ name: "Pip", credits: day }] });
      expect(result.unlocked).toEqual(day === 31 ? ["Five-day service", "Service red"] : []);
    }
    const { progress } = await recordCompletion({ ...depot, contest: contestFor(DEPOT, "2026-11-01") });
    expect(progress.medals.every(m => m.earned && m.current === m.goal)).toBe(true);
    expect(progress.service[pip]).toEqual({ date: "2026-12-31", shifts: 7, credits: 31 });
    for (const paint of progress.paints) for (const pin of progress.pins) {
      const look = { paint: paint.id, pin: pin.id };
      const change = await equip("depot", "Pip", look);
      expect(change.status).toBe(paint.id === "factory" && pin.id === "none" ? "duplicate" : "saved");
      expect(change.progress.looks[pip] ?? FACTORY).toEqual(look);
    }
  });

  it("equips earned items per robot and restores factory without changing score or replay inputs", async () => {
    const scoredCity = { ...city, score: 936 };
    const frozen = structuredClone([depot, scoredCity]);
    const look: Look = { paint: "founders", pin: "laurel" };
    expect((await equip("depot", "Olive", blue)).status).toBe("invalid");
    expect((await equip("depot", "Pip", { paint: "other", pin: "none" } as unknown as Look)).status).toBe("invalid");
    expect((await equip("depot", "Pip", look)).status).toBe("invalid");
    await equip("clean-city", "Olive", blue);
    await recordCompletion(depot);
    expect((await equip("depot", "Pip", look)).status).toBe("invalid");
    expect((await recordCompletion({ ...depot, cases: ["aligned"], memos: [memo(0, 4)] })).unlocked).toContain("Laurel");
    expect((await equip("depot", "Pip", look)).progress.looks).toEqual({ [pip]: look, [olive]: blue });
    expect((await equip("depot", "Pip", look)).status).toBe("duplicate");
    expect((await equip("depot", "Pip", FACTORY)).progress.looks).toEqual({ [olive]: blue });
    expect((await recordFiling(depot, receipt)).status).toBe("saved");
    expect((await recordCompletion(scoredCity)).status).toBe("saved");
    expect((await equip("clean-city", "Olive", look)).status).toBe("saved");
    expect([depot, scoredCity]).toEqual(frozen);
  });
});

describe("browser storage", () => {
  it("uses stable SSR snapshots, reads on mount and storage changes but not on each snapshot", async () => {
    await equip("depot", "Pip", blue);
    function Example() {
      return `${useGarage().status}:${useLook("depot", "Pip").paint}`;
    }
    expect(renderToString(createElement(Example))).toBe("loading:factory");
    expect(serverSnapshot()).toBe(serverSnapshot());
    const notify = vi.fn();
    const stop = subscribe(notify);
    const mounted = getSnapshot();
    expect(mounted.progress.looks[pip]).toEqual(blue);
    storage.getItem.mockClear();
    expect(getSnapshot()).toBe(mounted);
    window.dispatchEvent(Object.assign(new Event("storage"), { key: "gd.player" }));
    expect(storage.getItem).not.toHaveBeenCalled();
    raw = null;
    window.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
    expect(getSnapshot().progress).toEqual(EMPTY);
    await recordCompletion(city);
    expect(notify).toHaveBeenCalledTimes(3);
    stop();
    window.dispatchEvent(new Event("pageshow"));
    expect(notify).toHaveBeenCalledTimes(3);
  });

  it("uses fresh storage inside a shared lock for interleaved tabs, retries and a late receipt", async () => {
    let queue = Promise.resolve();
    const request = vi.fn((key: string, run: () => void) => {
      expect(key).toBe(KEY);
      queue = queue.then(run);
      return queue;
    });
    Object.defineProperty(window, "navigator", { value: { locks: { request } } });
    vi.resetModules();
    const other = await import("./store");
    expect(other.getSnapshot()).toBe(other.serverSnapshot());
    const shift = structuredClone(depot);
    const pending = recordCompletion(shift);
    shift.profit = 0;
    const changes = await Promise.all([
      pending, other.recordCompletion(depot), other.recordCompletion(city), equip("depot", "Pip", blue),
      other.recordFiling(depot, receipt), recordFiling(depot, receipt),
    ]);
    expect(changes.map(c => c.status)).toEqual(["saved", "duplicate", "saved", "saved", "saved", "duplicate"]);
    expect(changes[5].progress).toMatchObject({ shifts: 2, days: 1, filings: 1, filedDays: 1, looks: { [pip]: blue } });
    expect(request).toHaveBeenCalledTimes(6);
  });

  it("keeps existing progress and looks readable but blocks all writers without Web Locks", async () => {
    await recordCompletion(depot);
    await equip("depot", "Pip", blue);
    const saved = raw;
    storage.setItem.mockClear();
    vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: storage, navigator: {} }));
    vi.resetModules();
    const other = await import("./store");
    const stop = other.subscribe(vi.fn());
    const expected = { status: "blocked", progress: { shifts: 1, filings: 0, looks: { [pip]: blue } } };
    expect(other.getSnapshot()).toMatchObject({ ...expected, canRead: true });
    expect(other.getSnapshot().progress.service[pip]).toMatchObject({ shifts: 1, credits: -8 });
    expect(other.getSnapshot().progress.medals.find(m => m.id === "first")?.earned).toBe(true);
    const changes = await Promise.all([
      recordCompletion(city), other.recordCompletion(depot), recordFiling(depot, receipt), other.equip("depot", "Pip", FACTORY),
    ]);
    for (const result of changes) expect(result).toMatchObject({ ...expected, unlocked: [] });
    expect(other.getSnapshot()).toMatchObject({ ...expected, canRead: true });
    expect(raw).toBe(saved);
    raw = "{";
    expect((await other.recordCompletion(city)).status).toBe("damaged");
    raw = null;
    window.dispatchEvent(Object.assign(new Event("storage"), { key: null }));
    expect(other.getSnapshot()).toEqual({ status: "blocked", canRead: true, progress: EMPTY });
    expect((await other.recordCompletion(city)).status).toBe("blocked");
    expect(storage.setItem).not.toHaveBeenCalled();
    stop();
  });

  it("never overwrites damaged, oversized or locked records", async () => {
    await recordCompletion(depot);
    const book = JSON.parse(raw!);
    for (const bad of [
      "{", "null", "[]", "{}", " ".repeat(600_000) + raw,
      JSON.stringify({ ...book, looks: { [pip]: { paint: "service", pin: "none" } } }),
      JSON.stringify({ ...book, service: { [pip]: { shifts: -1, date, credits: 1 } } }),
      JSON.stringify({ ...book, days: { "2026-02-30": book.days[date] } }),
      JSON.stringify({ ...book, days: { [date]: [...book.days[date], ...book.days[date]] } }),
      JSON.stringify({ ...book, days: { [date]: [{ ...book.days[date][0], timeline: [[99]] }] } }),
      ...[1, 2, 4, "3"].map(simVersion =>
        JSON.stringify({ ...book, days: { [date]: [{ ...book.days[date][0], simVersion }] } })),
    ]) {
      raw = bad;
      expect((await recordCompletion(city)).status).toBe("damaged");
      expect((await equip("depot", "Pip", blue)).status).toBe("damaged");
      expect(raw).toBe(bad);
    }
    expect(storage.setItem).toHaveBeenCalledTimes(1);
  });

  it("reports denied reads, failed writes and lost writes without publishing unsaved progress", async () => {
    storage.getItem.mockImplementationOnce(() => { throw new Error("denied"); });
    expect((await recordCompletion(depot)).status).toBe("blocked");
    expect(getSnapshot().canRead).not.toBe(true);
    await recordCompletion(depot);
    storage.setItem.mockImplementationOnce(() => { throw new Error("full"); });
    expect(await recordCompletion(city)).toMatchObject({ status: "blocked", unlocked: [], progress: { shifts: 1 } });
    expect(getSnapshot()).toMatchObject({ status: "blocked", canRead: true, progress: { shifts: 1 } });
    expect(getSnapshot().progress.service[olive]).toBeUndefined();
    storage.setItem.mockImplementationOnce(() => {});
    expect((await recordFiling(depot, receipt)).status).toBe("blocked");
    expect((await recordFiling(depot, receipt)).status).toBe("saved");
  });

  it("does not bypass a denied lock or storage getter", async () => {
    const request = vi.fn().mockRejectedValue(new Error("lock denied"));
    vi.stubGlobal("window", { navigator: { locks: { request } }, localStorage: storage });
    expect((await recordCompletion(depot)).status).toBe("blocked");
    expect(getSnapshot().canRead).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    vi.stubGlobal("window", { get localStorage() { throw new Error("access denied"); } });
    expect((await equip("clean-city", "Olive", blue)).status).toBe("blocked");
    expect(getSnapshot().canRead).not.toBe(true);
    expect(storage.setItem).not.toHaveBeenCalled();
  });
});
