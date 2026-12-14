import { describe, expect, it } from "vitest";
import { canUseNickname, dedupedRank, histogram, isFirstAttempt, percentile, rateLimited } from "./board";

describe("filing rules", () => {
  it("leaves legacy names unclaimed and permits only the owner of a claimed name", () => {
    expect(canUseNickname(null, null)).toBe(true);
    expect(canUseNickname("a", null)).toBe(true);
    expect(canUseNickname("a", "a")).toBe(true);
    expect(canUseNickname(null, "a")).toBe(false);
    expect(canUseNickname("b", "a")).toBe(false);
  });
  it("admits submission ten, but not eleven", () => {
    expect(rateLimited(0)).toBe(false);
    expect(rateLimited(9)).toBe(false);
    expect(rateLimited(10)).toBe(true);
    expect(rateLimited(11)).toBe(true);
  });
  it("has no shared-network limit, whatever else it is handed", () => {
    const loose = rateLimited as (...counts: number[]) => boolean;
    expect(loose(0, 40)).toBe(false);
    expect(loose(9, 1_000_000)).toBe(false);
  });
  it("requires an identity and no earlier run for this shift and version", () => {
    expect(isFirstAttempt("p", false)).toBe(true);
    expect(isFirstAttempt("p", true)).toBe(false);
    expect(isFirstAttempt(null, false)).toBe(false);
  });
});

describe("daily board", () => {
  it("counts distinct better managers, ignoring own replays, case and ties", () => {
    const runs = [
      { nickname: "alice", profit: 500 }, { nickname: "Bob", profit: 40 },
      { nickname: "bob", profit: 35 }, { nickname: "Jim", profit: 20 },
      { nickname: "Liv", profit: 25 }, { nickname: "Kim", profit: -1 },
    ];
    expect(dedupedRank("Alice", 20, runs)).toBe(3);
    expect(dedupedRank("Alice", 40, runs)).toBe(1);
  });
  it("uses strictly lower runs, not lower-or-equal or distinct managers", () => {
    expect(percentile(0, 0)).toBe(0);
    expect(percentile(0, 1)).toBe(0);
    expect(percentile(2, 3)).toBe(67);
  });
  it("handles empty and flat distributions", () => {
    expect(histogram([])).toEqual({ bins: [], median: null });
    expect(histogram([-2, -2, -2])).toEqual({ bins: [{ from: -2, to: -2, count: 3 }], median: -2 });
  });
  it("uses half-open bins, includes the maximum and averages the middle pair", () => {
    const values = [4, -4, 0, 2];
    expect(histogram(values)).toEqual({
      bins: [
        { from: -4, to: -2, count: 1 }, { from: -2, to: 0, count: 0 },
        { from: 0, to: 2, count: 1 }, { from: 2, to: 4, count: 2 },
      ],
      median: 1,
    });
    expect(values).toEqual([4, -4, 0, 2]);
    const many = histogram(Array.from({ length: 101 }, (_, i) => i - 50));
    expect(many.median).toBe(0);
    expect(many.bins).toHaveLength(20);
    expect(many.bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(101);
  });
});
