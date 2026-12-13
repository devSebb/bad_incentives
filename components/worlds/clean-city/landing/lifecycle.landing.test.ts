import { describe, expect, it } from "vitest";
import { LANDING_PHASE, reduceCityPhase } from "./lifecycle";

describe("landing → shift lifecycle", () => {
  it("moves landing → shift → restart → exit", () => {
    const begun = reduceCityPhase(LANDING_PHASE, { type: "begin", date: "2026-12-11" });
    expect(begun).toEqual({ phase: "shift", date: "2026-12-11", runKey: 0 });

    const restarted = reduceCityPhase(begun, { type: "restart", date: "2026-12-12" });
    expect(restarted).toEqual({ phase: "shift", date: "2026-12-12", runKey: 1 });

    const again = reduceCityPhase(restarted, { type: "restart", date: "2026-12-12" });
    expect(again).toEqual({ phase: "shift", date: "2026-12-12", runKey: 2 });

    expect(reduceCityPhase(again, { type: "exit" })).toEqual({ phase: "landing" });
  });

  it("ignores restart and exit on the landing", () => {
    expect(reduceCityPhase(LANDING_PHASE, { type: "restart", date: "2026-12-12" })).toBe(LANDING_PHASE);
    expect(reduceCityPhase(LANDING_PHASE, { type: "exit" })).toBe(LANDING_PHASE);
  });

  it("starts a fresh run key after exit", () => {
    const cycle = reduceCityPhase(
      reduceCityPhase(reduceCityPhase(LANDING_PHASE, { type: "begin", date: "2026-12-11" }), { type: "restart", date: "2026-12-12" }),
      { type: "exit" },
    );
    expect(reduceCityPhase(cycle, { type: "begin", date: "2026-12-12" })).toEqual({ phase: "shift", date: "2026-12-12", runKey: 0 });
  });
});
