import { describe, expect, it, vi } from "vitest";
import { readWorldCasebook, recordWorldCases, worldCasebookKey, type WorldCasebookSpec } from "./casebook";

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: vi.fn((key: string) => data.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { data.set(key, value); }),
  };
}

const ALPHA: WorldCasebookSpec = { worldId: "alpha", caseIds: ["canal", "tow"] };
const BETA: WorldCasebookSpec = { worldId: "beta", caseIds: ["canal"] };
const DEPOT: WorldCasebookSpec = { worldId: "depot", caseIds: ["canal", "shortcut", "runningOnEmpty"], legacyKey: "gd.casebook" };

describe("key naming and validation", () => {
  it("namespaces the key by world", () => {
    expect(worldCasebookKey("depot")).toBe("gd.casebook.depot");
    expect(worldCasebookKey("clean-city")).toBe("gd.casebook.clean-city");
    expect(worldCasebookKey("2-wards")).toBe("gd.casebook.2-wards");
  });
  it.each(["", "Depot", "../x", "a--b", "a-", "a".repeat(41)])("rejects world id %j", worldId => {
    expect(() => worldCasebookKey(worldId)).toThrow(TypeError);
    expect(() => readWorldCasebook(null, { worldId, caseIds: [] })).toThrow(TypeError);
  });
  it("accepts camelCase case ids and rejects malformed ones", () => {
    expect(() => readWorldCasebook(null, { worldId: "alpha", caseIds: ["runningOnEmpty"] })).not.toThrow();
    for (const bad of ["Running_On", "__proto__", "_x", "", "a".repeat(41)]) {
      expect(() => readWorldCasebook(null, { worldId: "alpha", caseIds: [bad] })).toThrow(TypeError);
      expect(() => recordWorldCases(fakeStorage(), { worldId: "alpha", caseIds: [bad] }, [], "2026-12-11")).toThrow(TypeError);
    }
  });
});

describe("world separation", () => {
  it("keeps colliding and distinct case ids apart per world", () => {
    const storage = fakeStorage();
    expect(recordWorldCases(storage, ALPHA, ["canal", "tow"], "2026-12-11")).toEqual({ saved: true, added: ["canal", "tow"] });
    expect(readWorldCasebook(storage, ALPHA)).toEqual({ canal: "2026-12-11", tow: "2026-12-11" });
    expect(readWorldCasebook(storage, BETA)).toEqual({});
    expect(readWorldCasebook(storage, { ...BETA, caseIds: ["canal", "tow"] })).toEqual({});
    expect(readWorldCasebook(storage, DEPOT)).toEqual({});
    expect(recordWorldCases(storage, BETA, ["canal", "tow"], "2026-12-12")).toEqual({ saved: true, added: ["canal"] });
    expect(readWorldCasebook(storage, BETA)).toEqual({ canal: "2026-12-12" });
    expect(readWorldCasebook(storage, ALPHA)).toEqual({ canal: "2026-12-11", tow: "2026-12-11" });
  });
});

describe("recording", () => {
  it("writes the first discovery to the namespaced key only", () => {
    const storage = fakeStorage();
    expect(recordWorldCases(storage, ALPHA, ["canal"], "2026-12-11")).toEqual({ saved: true, added: ["canal"] });
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(storage.setItem).toHaveBeenCalledWith("gd.casebook.alpha", JSON.stringify({ canal: "2026-12-11" }));
  });
  it("keeps the first date and adds only new ids", () => {
    const storage = fakeStorage();
    expect(recordWorldCases(storage, ALPHA, ["canal", "canal"], "2026-12-10").added).toEqual(["canal"]);
    expect(recordWorldCases(storage, ALPHA, ["canal", "tow"], "2026-12-11").added).toEqual(["tow"]);
    expect(readWorldCasebook(storage, ALPHA)).toEqual({ canal: "2026-12-10", tow: "2026-12-11" });
    storage.setItem.mockClear();
    expect(recordWorldCases(storage, ALPHA, ["canal", "tow"], "2026-12-12")).toEqual({ saved: true, added: [] });
    expect(storage.setItem).not.toHaveBeenCalled();
  });
  it("preserves namespaced entries outside caseIds", () => {
    const storage = fakeStorage({ "gd.casebook.alpha": JSON.stringify({ retired: "2026-11-01" }) });
    recordWorldCases(storage, ALPHA, ["canal"], "2026-12-11");
    expect(JSON.parse(storage.data.get("gd.casebook.alpha")!)).toEqual({ retired: "2026-11-01", canal: "2026-12-11" });
  });
});

describe("legacy read-through", () => {
  it("returns the earliest date across sources and never writes the legacy key", () => {
    const legacy = JSON.stringify({ canal: "2026-12-10" });
    const later = fakeStorage({ "gd.casebook": legacy, "gd.casebook.depot": JSON.stringify({ canal: "2026-12-12" }) });
    expect(readWorldCasebook(later, DEPOT)).toEqual({ canal: "2026-12-10" });
    const earlier = fakeStorage({ "gd.casebook": legacy, "gd.casebook.depot": JSON.stringify({ canal: "2026-12-09" }) });
    expect(readWorldCasebook(earlier, DEPOT)).toEqual({ canal: "2026-12-09" });

    const storage = fakeStorage({ "gd.casebook": legacy });
    expect(recordWorldCases(storage, DEPOT, ["canal", "shortcut"], "2026-12-11")).toEqual({ saved: true, added: ["shortcut"] });
    expect(storage.setItem.mock.calls.map(([key]) => key)).toEqual(["gd.casebook.depot"]);
    expect(storage.data.get("gd.casebook")).toBe(legacy);
    expect(readWorldCasebook(storage, DEPOT)).toEqual({ canal: "2026-12-10", shortcut: "2026-12-11" });
  });
});

describe("blocked or malformed storage", () => {
  it("treats a throwing getItem as empty", () => {
    const storage = { getItem: vi.fn(() => { throw Error("blocked"); }), setItem: vi.fn() };
    expect(readWorldCasebook(storage, DEPOT)).toEqual({});
    expect(recordWorldCases(storage, DEPOT, ["canal"], "2026-12-11")).toEqual({ saved: false, added: [] });
    expect(storage.setItem).not.toHaveBeenCalled();
  });
  it("reports a failed write without throwing or changing stored data", () => {
    const raw = JSON.stringify({ tow: "2026-12-01" });
    const storage = fakeStorage({ "gd.casebook.alpha": raw });
    storage.setItem.mockImplementation(() => { throw Error("quota"); });
    expect(recordWorldCases(storage, ALPHA, ["canal"], "2026-12-11")).toEqual({ saved: false, added: [] });
    expect(storage.data.get("gd.casebook.alpha")).toBe(raw);
  });
  it("reads past invalid JSON but never overwrites it", () => {
    const storage = fakeStorage({ "gd.casebook.depot": "{", "gd.casebook": JSON.stringify({ canal: "2026-12-01" }) });
    expect(readWorldCasebook(storage, DEPOT)).toEqual({ canal: "2026-12-01" });
    expect(recordWorldCases(storage, DEPOT, ["shortcut"], "2026-12-11")).toEqual({ saved: false, added: [] });
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(readWorldCasebook(fakeStorage({ "gd.casebook.alpha": "{" }), ALPHA)).toEqual({});
  });
  it.each(["[]", "null", "5", JSON.stringify(["canal"])])("treats raw %j as absent and does not clobber it", raw => {
    const storage = fakeStorage({ "gd.casebook.alpha": raw });
    expect(readWorldCasebook(storage, ALPHA)).toEqual({});
    expect(recordWorldCases(storage, ALPHA, ["canal"], "2026-12-11")).toEqual({ saved: false, added: [] });
    expect(storage.data.get("gd.casebook.alpha")).toBe(raw);
  });
  it("handles missing storage", () => {
    expect(readWorldCasebook(null, ALPHA)).toEqual({});
    expect(readWorldCasebook(undefined, ALPHA)).toEqual({});
    expect(recordWorldCases(null, ALPHA, ["canal"], "2026-12-11")).toEqual({ saved: false, added: [] });
  });
});

describe("input validation", () => {
  it.each(["2026-02-30", "2026-13-01", "2026-1-01", "2026-12-11T00:00:00Z", 20261211, null])("rejects date %j", date => {
    const storage = fakeStorage({ "gd.casebook.alpha": JSON.stringify({ canal: date }) });
    expect(readWorldCasebook(storage, ALPHA)).toEqual({});
    expect(recordWorldCases(storage, ALPHA, ["tow"], date as unknown as string)).toEqual({ saved: true, added: [] });
    expect(storage.setItem).not.toHaveBeenCalled();
  });
  it("drops ids outside caseIds", () => {
    const storage = fakeStorage({ "gd.casebook.alpha": JSON.stringify({ stray: "2026-12-01" }) });
    expect(readWorldCasebook(storage, ALPHA)).toEqual({});
    expect(recordWorldCases(storage, ALPHA, ["stray", "canal"], "2026-12-11").added).toEqual(["canal"]);
  });
  it("is safe against prototype keys in stored JSON", () => {
    const raw = '{"__proto__":{"polluted":"yes"},"constructor":"2026-12-01","toString":"2026-12-02","canal":"2026-12-03"}';
    const storage = fakeStorage({ "gd.casebook.alpha": raw });
    const book = readWorldCasebook(storage, ALPHA);
    expect(Object.getPrototypeOf(book)).toBeNull();
    expect(Object.keys(book)).toEqual(["canal"]);
    expect(readWorldCasebook(storage, { worldId: "alpha", caseIds: ["canal", "constructor"] })).toEqual({
      canal: "2026-12-03",
      constructor: "2026-12-01",
    });
    recordWorldCases(storage, ALPHA, ["tow"], "2026-12-11");
    expect(Object.keys(JSON.parse(storage.data.get("gd.casebook.alpha")!)).sort()).toEqual(["canal", "constructor", "toString", "tow"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
