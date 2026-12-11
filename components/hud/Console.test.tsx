import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DEFAULT_INCENTIVES } from "../../lib/sim/types";
import { Console } from "./Console";

it("shows a free, confirmational opening policy instead of a paid memo", () => {
  const html = renderToStaticMarkup(<Console active={DEFAULT_INCENTIVES} onMemo={() => {}} opening atLimit={false} />);
  expect(html).toMatch(/<button [^>]*disabled=""[^>]*>Opening policy · free<\/button>/);
  expect(html).toContain("Free until the depot opens.");
  expect(html).not.toContain("Issue memo · $25");
});

it("explains why another paid memo cannot be issued at the limit", () => {
  const html = renderToStaticMarkup(<Console active={DEFAULT_INCENTIVES} onMemo={() => {}} opening={false} atLimit />);
  expect(html).toMatch(/<button [^>]*disabled=""[^>]*>Issue memo · \$25/);
  expect(html).toContain("Memo limit reached for this shift.");
});
