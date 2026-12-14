import { describe, expect, it, vi } from "vitest";
import { CLEAN_CITY, DEPOT, contestFor, contestKey } from "../../../lib/worlds/catalog";
import { BEST_KEY, MAX_ENTRIES, personalBest, readStoredText, recordPersonalBest, type ShiftScore } from "./personalBest";

const today = contestFor(CLEAN_CITY, "2026-12-13");
const yesterday = contestFor(CLEAN_CITY, "2026-12-12");
const shift = { score: -31, handoffs: 6, binned: 4 };
const entry = { contest: contestKey(today), ...shift };

function browser(initial: string | null = null) {
  let text = initial;
  const storage = {
    getItem: vi.fn((key: string) => key === BEST_KEY ? text : null),
    setItem: vi.fn((key: string, value: string) => { if (key === BEST_KEY) text = value; }),
  };
  const get = () => storage;
  const save = (score: ShiftScore, contest = today) => recordPersonalBest(contest, score, get);
  const read = (contest = today) => personalBest(readStoredText(get), contest);
  return { ...storage, save, read, raw: () => text };
}

describe("this browser’s Clean City best", () => {
  it("keeps the first tie, skips repeat and lower scores, and replaces the whole result on improvement", () => {
    const store = browser();
    expect(store.read()).toEqual({ status: "none" });
    store.save(shift);
    store.save(shift);
    store.save({ ...shift, handoffs: 1 });
    store.save({ ...shift, score: -32 });
    expect(store.read()).toEqual({ status: "ready", best: shift });
    expect(store.setItem).toHaveBeenCalledTimes(1);
    const next = { score: 0, handoffs: 3, binned: 11 };
    store.save(next);
    expect(store.read()).toEqual({ status: "ready", best: next });
    expect(JSON.parse(store.raw()!)).toEqual([{ contest: contestKey(today), ...next }]);
    expect(store.setItem.mock.calls.map(([key]) => key)).toEqual(["gd.best.clean-city", "gd.best.clean-city"]);
    expect(new Set(store.getItem.mock.calls.map(([key]) => key))).toEqual(new Set([BEST_KEY]));
  });

  it("will not accept another world, scenario or version as today's v3 shift", () => {
    expect(today.simVersion).toBe(3);
    for (const other of [contestFor(DEPOT, today.date), { ...today, scenario: "practice" }, { ...today, simVersion: 2 }]) {
      const store = browser(JSON.stringify([{ ...entry, contest: contestKey(other) }]));
      expect(store.read().status).toBe("none");
      expect(store.read(other).status).toBe("none");
      store.save({ ...shift, score: 100 }, other);
      expect(store.setItem).not.toHaveBeenCalled();
      store.save(shift);
      expect(store.read()).toEqual({ status: "ready", best: shift });
    }
  });

  it("keeps today's result when a previous shift closes late, bounded to two contests", () => {
    const store = browser();
    const old = contestFor(CLEAN_CITY, "2026-12-11");
    store.save({ ...shift, score: 500 }, old);
    store.save(shift);
    expect(store.read(yesterday).status).toBe("none");
    const late = { ...shift, score: 9 };
    store.save(late, yesterday);
    expect(store.read(yesterday)).toEqual({ status: "ready", best: late });
    expect(store.read()).toEqual({ status: "ready", best: shift });
    expect(store.read(old).status).toBe("none");
    expect(JSON.parse(store.raw()!)).toHaveLength(MAX_ENTRIES);
    expect(MAX_ENTRIES).toBe(2);
  });

  it("keeps Tuesday's and Wednesday's bests when a Monday shift closes late", () => {
    const dates = ["2026-12-14", "2026-12-15", "2026-12-16"];
    expect(dates.map(date => new Date(`${date}T00:00:00Z`).getUTCDay())).toEqual([1, 2, 3]);
    const [monday, tuesday, wednesday] = dates.map(date => contestFor(CLEAN_CITY, date));
    const store = browser();
    const tue = { ...shift, score: 12 }, wed = { ...shift, score: 7 };
    store.save(tue, tuesday);
    store.save(wed, wednesday);
    store.save({ ...shift, score: 900 }, monday);
    expect(store.read(tuesday)).toEqual({ status: "ready", best: tue });
    expect(store.read(wednesday)).toEqual({ status: "ready", best: wed });
    expect(store.read(monday).status).toBe("none");
    expect(JSON.parse(store.raw()!).map((item: { contest: string }) => item.contest)).toEqual([contestKey(wednesday), contestKey(tuesday)]);
    expect(store.setItem).toHaveBeenCalledTimes(2);
  });

  it("distinguishes hydration, missing records and a refused read; never writes over an unreadable store", () => {
    expect(personalBest(undefined, today).status).toBe("unread");
    expect(personalBest(JSON.stringify([entry]), undefined).status).toBe("unread");
    const blocked = () => { throw new Error("blocked"); };
    const setItem = vi.fn();
    for (const get of [blocked, () => ({ getItem: blocked, setItem })]) {
      expect(personalBest(readStoredText(get), today).status).toBe("blocked");
      expect(() => recordPersonalBest(today, shift, get)).not.toThrow();
    }
    expect(setItem).not.toHaveBeenCalled();
    const full = browser(JSON.stringify([entry]));
    full.setItem.mockImplementation(blocked);
    full.save({ ...shift, score: 40 });
    expect(full.read()).toEqual({ status: "ready", best: shift });
  });

  it("rejects malformed or oversized data, recovering only on a finished shift", () => {
    for (const text of [
      "{", "null", "{}", "[null]", JSON.stringify([entry, entry, entry]),
      JSON.stringify([entry]) + " ".repeat(4096), JSON.stringify([{ ...entry, binned: -1 }]),
      JSON.stringify([{ ...entry, handoffs: 1.5 }]), JSON.stringify([{ ...entry, score: "12" }]),
      JSON.stringify([{ ...entry, score: Number.MAX_SAFE_INTEGER + 1 }]),
    ]) {
      const store = browser(text);
      expect(store.read().status).toBe("damaged");
      expect(store.setItem).not.toHaveBeenCalled();
      store.save(shift);
      expect(store.read()).toEqual({ status: "ready", best: shift });
    }
  });

  it("doesn't lose a valid higher score to a broken or duplicate neighbour", () => {
    for (const other of [null, { ...entry, score: -100 }]) {
      const store = browser(JSON.stringify([other, entry]));
      store.save({ ...shift, score: -90 });
      expect(store.read()).toEqual({ status: "ready", best: shift });
      expect(store.setItem).not.toHaveBeenCalled();
    }
  });

  it("refuses invalid scores and counts before opening storage", () => {
    const store = browser();
    for (const invalid of [{ score: NaN }, { score: Infinity }, { handoffs: -1 }, { binned: 1.5 }]) {
      store.save({ ...shift, ...invalid });
    }
    expect(store.getItem).not.toHaveBeenCalled();
    expect(store.setItem).not.toHaveBeenCalled();
  });
});
