import { describe, expect, it } from "vitest";
import { isCalendarDate, isOpenBoardDate, utcWindow } from "./utc";

describe("utcWindow", () => {
  it("reads today and yesterday from one clock reading on both sides of UTC midnight", () => {
    expect(utcWindow(new Date("2026-12-10T23:59:59.999Z"))).toEqual({ today: "2026-12-10", yesterday: "2026-12-09" });
    expect(utcWindow(new Date("2026-12-11T00:00:00.000Z"))).toEqual({ today: "2026-12-11", yesterday: "2026-12-10" });
    expect(utcWindow(new Date("2028-03-01T00:00:00.000Z"))).toEqual({ today: "2028-03-01", yesterday: "2028-02-29" });
  });
});

describe("isCalendarDate", () => {
  it.each(["0001-01-01", "2028-02-29", "9999-12-31"])("accepts %j", value => {
    expect(isCalendarDate(value)).toBe(true);
  });
  it.each([
    "0000-01-01", "2026-02-29", "2026-02-30", "2026-13-01", "2026-12-00", "", "2026-12-10\n", "20261210", "10000-01-01",
  ])("rejects %j", value => {
    expect(isCalendarDate(value)).toBe(false);
  });
  it.each([undefined, null, 20261210, ["2026-12-10"], {}])("rejects the non-string %j", value => {
    expect(isCalendarDate(value)).toBe(false);
  });
});

describe("isOpenBoardDate", () => {
  it("keeps yesterday, today and later open across UTC midnight", () => {
    const before = utcWindow(new Date("2026-12-10T23:59:59.999Z"));
    const after = utcWindow(new Date("2026-12-11T00:00:00.000Z"));
    expect(["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"].map(d => isOpenBoardDate(d, before))).toEqual([false, true, true, true]);
    expect(["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"].map(d => isOpenBoardDate(d, after))).toEqual([false, true, true, true]);
  });
  it("handles the edge years", () => {
    expect(isOpenBoardDate("0001-01-01", utcWindow(new Date("0001-01-02T00:00:00.000Z")))).toBe(true);
    expect(isOpenBoardDate("9999-12-29", utcWindow(new Date("9999-12-31T00:00:00.000Z")))).toBe(false);
    expect(isOpenBoardDate("9999-12-31", utcWindow(new Date("9999-12-31T00:00:00.000Z")))).toBe(true);
  });
});
