import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Histogram, sampleLabel } from "./Histogram";

const data = { bins: [{ from: -50, to: 0, count: 1 }, { from: 0, to: 50, count: 2 }], median: 10 };

describe("profit histogram", () => {
  it("labels a sample smaller than the board as visible text outside the decorative plot", () => {
    const html = renderToStaticMarkup(<Histogram data={data} totalRuns={1200} />);
    expect(html).toContain("<p>Sample: 3 of 1,200 filed shifts</p>");
    expect(html).toMatch(/<div[^>]*aria-hidden="true"[^>]*>(?:(?!<\/div>).)*<\/div><p>/);
    expect(html.split("aria-hidden=\"true\"")[1].split("</div>")[0]).not.toContain("Sample");
  });

  it("says All when every filed shift is in the bins, and omits the label without a total", () => {
    expect(renderToStaticMarkup(<Histogram data={data} totalRuns={3} />)).toContain("<p>All 3 filed shifts</p>");
    expect(renderToStaticMarkup(<Histogram data={data} />)).not.toContain("filed shift");
    expect(sampleLabel([{ from: 0, to: 1, count: 1 }], 1)).toBe("All 1 filed shift");
  });

  it("renders nothing without bins", () => {
    expect(renderToStaticMarkup(<Histogram data={{ bins: [], median: null }} totalRuns={5} />)).toBe("");
  });
});
