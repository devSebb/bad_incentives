import { describe, expect, it, vi } from "vitest";
import { CASES } from "../../../lib/worlds/clean-city/types";
import { CASEBOOK_KEY, readCityCasebook, recordCityCases } from "./cityCasebook";

const DATE = "2026-12-11";

describe("City casebook", () => {
  it("keeps plaza and street first dates independently under the same key, with game IDs at both boundaries", () => {
    const ids = CASES.map(c => c.id);
    const plaza = Object.fromEntries(ids.map(id => [id, "2026-12-01"]));
    const original = { ...plaza, retired: "2026-11-30" };
    const data = new Map([["gd.casebook.clean-city", JSON.stringify(original)]]);
    const storage = {
      getItem: vi.fn((key: string) => data.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => { data.set(key, value); }),
    };
    expect(readCityCasebook(storage)).toEqual({ active: {}, plaza });
    expect(storage.getItem.mock.calls).toEqual([["gd.casebook.clean-city"]]);
    expect(storage.setItem).not.toHaveBeenCalled();

    expect(recordCityCases(storage, [...ids, ids[0], "retired", "v3-verifiedBinRun"], DATE)).toEqual({ saved: true, added: ids });
    expect(recordCityCases(storage, ids, "2026-12-12")).toEqual({ saved: true, added: [] });
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect([...data.keys()]).toEqual(["gd.casebook.clean-city"]);
    expect(JSON.parse(data.get(CASEBOOK_KEY)!)).toEqual({
      ...original, "v3-curbPingPong": DATE, "v3-verifiedBinRun": DATE, "v3-stalledStreet": DATE, "v3-parkedSweepers": DATE,
    });
    expect(readCityCasebook(storage)).toEqual({ active: Object.fromEntries(ids.map(id => [id, DATE])), plaza });
  });

  it.each(["{", "null", "[]", null])("does not grant credit or write over corrupt or blocked storage (%j)", raw => {
    const storage = {
      getItem: () => {
        if (raw === null) throw new Error("blocked");
        return raw;
      },
      setItem: vi.fn(),
    };
    expect(readCityCasebook(storage)).toEqual({ active: {}, plaza: {} });
    expect(recordCityCases(storage, ["verifiedBinRun"], DATE)).toEqual({ saved: false, added: [] });
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("never substitutes a plaza or other version's date for an invalid v3 date", () => {
    const storage = {
      getItem: () => JSON.stringify({ verifiedBinRun: DATE, "v3-verifiedBinRun": "2026-02-30", "v4-verifiedBinRun": DATE }),
      setItem: vi.fn(),
    };
    expect(readCityCasebook(storage)).toEqual({ active: {}, plaza: { verifiedBinRun: DATE } });
  });
});
