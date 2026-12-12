import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_INCENTIVES } from "../../lib/sim/types";
import { Coach, topGains } from "./Coach";

const { neighbours } = vi.hoisted(() => ({ neighbours: vi.fn() }));
vi.mock(import("../../lib/sim"), async importOriginal => ({ ...await importOriginal(), neighbours }));

const memos = [{ tick: 0, incentives: DEFAULT_INCENTIVES }];

describe("deferred policy coach", () => {
  beforeEach(() => {
    neighbours.mockReset();
    neighbours.mockReturnValue([
      { lever: "perDelivery", delta: 1, profit: 0, gain: 50 },
      { lever: "energyFine", delta: -1, profit: 0, gain: -5 },
      { lever: "speedBonus", delta: 1, profit: 0, gain: 20 },
      { lever: "lostFine", delta: 1, profit: 0, gain: 10 },
    ]);
  });

  it("offers analysis behind an explicit button without re-running the day on render", () => {
    const html = renderToStaticMarkup(<Coach seed={7} memos={memos} />);
    expect(neighbours).not.toHaveBeenCalled();
    expect(html).toContain("Policy coach");
    expect(html).toMatch(/<button type="button" aria-expanded="false" aria-controls="[^"]+"[^>]*>Analyse this policy<\/button>/);
    expect(html).toContain("re-runs the day, so it may take a moment");
    for (const text of ["We re-ran the same day", "notch →", "No single-notch change"]) expect(html).not.toContain(text);
  });

  it("runs the comparison once on request and keeps the top two gains", () => {
    const best = topGains(7, memos);
    expect(neighbours).toHaveBeenCalledTimes(1);
    expect(neighbours).toHaveBeenCalledWith(7, memos);
    expect(best.map(b => b.gain)).toEqual([50, 20]);
  });
});
