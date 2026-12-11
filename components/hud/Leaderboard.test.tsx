import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_INCENTIVES } from "../../lib/sim/types";
import { LeaderboardView } from "./Leaderboard";

const empty = { date: "2026-12-11", seed: 7, totalRuns: 0, top: [], shame: [], loopholes: [] };
describe("daily board", () => {
  it("distinguishes loading, error and a valid empty board", () => {
    expect(renderToStaticMarkup(<LeaderboardView state={{ status: "loading" }} />)).toContain("aria-busy=\"true\"");
    expect(renderToStaticMarkup(<LeaderboardView state={{ status: "error" }} />)).toContain("be loaded. Try again later.");
    expect(renderToStaticMarkup(<LeaderboardView state={{ status: "ready", data: empty }} />)).toContain("Be the first name on the board.");
  });

  it("shows the final policy, actual profit, discoveries, and daily rarity independently of credits", () => {
    const row = { id: "1", nickname: "Test crew", profit: -100, robot_credits: 500, loopholes: ["canal"],
      memos: [{ tick: 0, incentives: DEFAULT_INCENTIVES }, { tick: 40, incentives: { ...DEFAULT_INCENTIVES, energyFine: 4 } }], created_at: "" };
    const html = renderToStaticMarkup(<LeaderboardView state={{ status: "ready", data: {
      ...empty, totalRuns: 3, top: [row], shame: [row], loopholes: [{ loophole: "canal", runs: 1 }],
    } }} highlightId="1" compact />);
    for (const text of ["#1", "You", "−$100", "500 cr", "Energy fine: 4", "height:80%", "1 of 9 loopholes found", "Hall of shame", "The Canal Strategy", "33%"]) expect(html).toContain(text);
  });
});
