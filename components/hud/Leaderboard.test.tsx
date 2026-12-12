import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_INCENTIVES } from "../../lib/sim/types";
import { LeaderboardView, rankingLabel } from "./Leaderboard";

const empty = { date: "2026-12-11", seed: 7, totalRuns: 0, top: [], shame: [], loopholes: [] };
const finalMemos = [{ tick: 0, incentives: DEFAULT_INCENTIVES }, { tick: 40, incentives: { ...DEFAULT_INCENTIVES, energyFine: 4 } }];
const bare = (id: string, profit = 100) => ({ id, nickname: `Crew ${id}`, profit, robot_credits: 10, loopholes: [], created_at: "" });
describe("daily board", () => {
  it("distinguishes loading, error and a valid empty board", () => {
    const loading = renderToStaticMarkup(<LeaderboardView state={{ status: "loading" }} />);
    expect(loading).toContain("aria-busy=\"true\"");
    expect(loading).toContain("role=\"status\"");
    expect(renderToStaticMarkup(<LeaderboardView state={{ status: "ready", data: empty }} />)).toContain("Be the first name on the board.");
  });

  it("makes a failed load actionable with a Try again button", () => {
    const html = renderToStaticMarkup(<LeaderboardView state={{ status: "error" }} onRetry={() => {}} />);
    expect(html).toContain("role=\"status\"");
    expect(html).toContain("Today&#x27;s board couldn&#x27;t be loaded.");
    expect(html).toMatch(/<button type="button"[^>]*>Try again<\/button>/);
  });

  it("shows the final policy, actual profit, discoveries, and daily rarity independently of credits", () => {
    const row = { id: "1", nickname: "Test crew", profit: -100, robot_credits: 500, loopholes: ["canal"], memos: finalMemos, created_at: "" };
    const html = renderToStaticMarkup(<LeaderboardView state={{ status: "ready", data: {
      ...empty, totalRuns: 3, top: [row], shame: [row], loopholes: [{ loophole: "canal", runs: 1 }],
    } }} highlightId="1" compact />);
    for (const text of ["#1", "You", "−$100", "500 cr", "Energy fine: 4", "height:80%", "1 of 9 loopholes found", "Hall of shame", "The Canal Strategy", "33%"]) expect(html).toContain(text);
  });

  it("labels first submissions as First filed", () => {
    const html = renderToStaticMarkup(<LeaderboardView state={{ status: "ready", data: { ...empty, totalRuns: 1, top: [bare("a")], firstTry: [bare("a")] } }} />);
    expect(html).toContain(">First filed</button>");
    expect(rankingLabel(true)).toBe("First filed shifts by company profit");
    expect(html).not.toMatch(/first attempt/i);
  });

  it("shares a rank between equal profits (1, 1, 3)", () => {
    const html = renderToStaticMarkup(<LeaderboardView state={{ status: "ready", data: { ...empty, totalRuns: 3, top: [bare("a", 50), bare("b", 50), bare("c", 40)] } }} />);
    expect(html.match(/<td>#\d+<\/td>/g)).toEqual(["<td>#1</td>", "<td>#1</td>", "<td>#3</td>"]);
  });

  it("hides every policy while submissions are open, even if a memo slips through", () => {
    const html = renderToStaticMarkup(<LeaderboardView state={{ status: "ready", data: {
      ...empty, totalRuns: 2, policiesHidden: true, top: [bare("a"), { ...bare("b"), memos: finalMemos }],
    } }} />);
    expect(html).toContain("Policies stay hidden until submissions close.");
    expect(html.match(/aria-label="Policy hidden"/g)).toHaveLength(2);
    for (const text of ["Energy fine", "height:", "Final policy", "No policy recorded"]) expect(html).not.toContain(text);
  });

  it("shows only the final memo after close, and copes with rows that have none", () => {
    const html = renderToStaticMarkup(<LeaderboardView state={{ status: "ready", data: {
      ...empty, totalRuns: 2, top: [{ ...bare("a"), memos: [finalMemos[1]] }, bare("b"), { ...bare("c"), memos: [] }],
    } }} />);
    expect(html).toContain("Final policy: ");
    expect(html).toContain("Energy fine: 4");
    expect(html.match(/aria-label="No policy recorded"/g)).toHaveLength(2);
    expect(html).not.toContain("Policy hidden");
  });

  it("labels the histogram sample against all filed shifts and keeps rarity on the full count", () => {
    const histogram = { bins: [{ from: 0, to: 10, count: 2 }, { from: 10, to: 20, count: 1 }], median: 5 };
    const html = renderToStaticMarkup(<LeaderboardView state={{ status: "ready", data: {
      ...empty, totalRuns: 1200, top: [bare("a")], histogram, loopholes: [{ loophole: "canal", runs: 396 }],
    } }} />);
    expect(html).toContain("<p>Sample: 3 of 1,200 filed shifts</p>");
    expect(html).toContain("33%");
  });
});
