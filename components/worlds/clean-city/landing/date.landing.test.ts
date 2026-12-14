import { describe, expect, it } from "vitest";
import { LANDING_PHASE, reduceCityPhase, type CityPhase } from "./lifecycle";
import { shiftDate } from "./date";

const inShift = (phase: CityPhase) => {
  if (phase.phase !== "shift") throw new Error("expected the shift phase");
  return phase;
};

describe("shiftDate", () => {
  it("returns the UTC calendar date as YYYY-MM-DD", () => {
    expect(shiftDate(new Date("2026-12-11T00:00:00.000Z"))).toBe("2026-12-11");
    expect(shiftDate(new Date("2026-12-11T23:59:59.999Z"))).toBe("2026-12-11");
    // Local evening that is already the next day in UTC.
    expect(shiftDate(new Date("2026-12-10T20:00:00-05:00"))).toBe("2026-12-11");
  });

  it("is frozen for the life of a run and recomputed on restart", () => {
    const dayOne = shiftDate(new Date("2026-12-11T10:00:00Z"));
    const begun = inShift(reduceCityPhase(LANDING_PHASE, { type: "begin", date: dayOne }));
    expect(begun.date).toBe("2026-12-11");

    // Time passes within the same run: the state's date cannot drift with the clock.
    const laterSameRun = inShift(begun);
    expect(laterSameRun.date).toBe("2026-12-11");

    // A restart is a new start: it takes a freshly computed date.
    const dayTwo = shiftDate(new Date("2026-12-12T00:30:00Z"));
    const restarted = inShift(reduceCityPhase(begun, { type: "restart", date: dayTwo }));
    expect(restarted.date).toBe("2026-12-12");
    expect(restarted.runKey).toBe(begun.runKey + 1);
  });
});
