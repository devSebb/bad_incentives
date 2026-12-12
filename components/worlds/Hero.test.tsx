import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import Hero from "../landing/Hero";

vi.mock("../landing/Depot", () => ({ default: () => null }));

const mast = (html: string) => html.match(/<header class="bi-mast">(.*?)<\/header>/)?.[1] ?? "";

describe("hero world selector slot", () => {
  it("leaves the masthead as it was without a selector", () => {
    const html = renderToStaticMarkup(<Hero stage={<i />} />);
    expect(mast(html)).toMatch(/^<div class="bi-brand"><svg.*<\/svg><span>Goal Diggers<\/span><\/div><div class="bi-mast-status bi-mono"><i><\/i> Fleet online<\/div>$/);
    expect(renderToStaticMarkup(<Hero stage={<i />} worldSelector={undefined} />)).toBe(html);
    expect(renderToStaticMarkup(<Hero stage={<i />} worldSelector={null} />)).toBe(html);
  });

  it("places the selector in the masthead between the brand and the status", () => {
    const html = renderToStaticMarkup(<Hero stage={<i />} worldSelector={<span data-slot="worlds">Fixture A</span>} />);
    expect(mast(html)).toMatch(/<\/div><span data-slot="worlds">Fixture A<\/span><div class="bi-mast-status bi-mono">/);
    expect(html.match(/data-slot="worlds"/g)).toHaveLength(1);
    expect(html.replace("<span data-slot=\"worlds\">Fixture A</span>", "")).toBe(renderToStaticMarkup(<Hero stage={<i />} />));
  });
});
