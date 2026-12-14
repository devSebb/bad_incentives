import { describe, expect, it } from "vitest";
import type { Filing } from "../../../hud/player";
import type { Contest } from "../../../../lib/worlds/catalog";
import { UNCONFIRMED, filingOutcome, formatInteger } from "./CityFiling.helpers";

const CONTEST: Contest = { world: "clean-city", date: "2026-12-12", scenario: "daily", simVersion: 3 };
const receipt = (overrides: Record<string, unknown> = {}) => ({ ...CONTEST, rank: 4, profit: 1234, percentile: 60, ...overrides }) as Filing;

describe("formatInteger", () => {
  it("groups thousands and uses a real minus sign", () => {
    expect(formatInteger(0)).toBe("0");
    expect(formatInteger(999)).toBe("999");
    expect(formatInteger(1234)).toBe("1,234");
    expect(formatInteger(-1234567)).toBe("\u22121,234,567");
  });
});

describe("filingOutcome", () => {
  it("confirms a receipt that echoes the contest, a rank and this shift's score", () => {
    expect(filingOutcome(CONTEST, 1234, receipt())).toEqual({ kind: "filed", rank: 4 });
  });

  it("passes the server's message through and never confirms an error", () => {
    expect(filingOutcome(CONTEST, 1234, { error: "That name belongs to another manager" })).toEqual({
      kind: "error", message: "That name belongs to another manager",
    });
    expect(filingOutcome(CONTEST, 1234, receipt({ error: "" }))).toEqual({ kind: "error", message: "Could not file your shift." });
  });

  it.each([
    ["another world", { world: "depot" }],
    ["another date", { date: "2026-12-11" }],
    ["another scenario", { scenario: "weekly" }],
    ["another rules version", { simVersion: 2 }],
    ["no rank", { rank: undefined }],
    ["a rank that is not a number", { rank: "1" }],
    ["an infinite rank", { rank: Infinity }],
    ["a NaN rank", { rank: NaN }],
    ["a zero rank", { rank: 0 }],
    ["a fractional rank", { rank: 1.5 }],
    ["no score", { profit: undefined }],
    ["a different score", { profit: 1233 }],
    ["the score as a string", { profit: "1234" }],
  ])("does not confirm a receipt with %s", (_, overrides) => {
    expect(filingOutcome(CONTEST, 1234, receipt(overrides))).toEqual({ kind: "error", message: UNCONFIRMED });
  });

  it("does not confirm an empty receipt", () => {
    expect(filingOutcome(CONTEST, 1234, null as unknown as Filing)).toEqual({ kind: "error", message: UNCONFIRMED });
    expect(filingOutcome(CONTEST, 1234, {})).toEqual({ kind: "error", message: UNCONFIRMED });
  });
});
