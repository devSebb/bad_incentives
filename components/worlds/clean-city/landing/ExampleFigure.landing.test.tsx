import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import ExampleFigure from "./ExampleFigure";

describe("ExampleFigure server markup", () => {
  const html = renderToStaticMarkup(<ExampleFigure />);

  it("labels the example and shows its counters", () => {
    expect(html).toContain("Example morning, unscored");
    expect(html).toContain("<figure");
    expect(html).toContain("Handoffs");
    expect(html).toContain("Binned");
  });

  it("has no play toggle without scripts", () => {
    expect(html).not.toContain("<button");
  });
});
