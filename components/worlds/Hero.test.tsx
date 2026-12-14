import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import Hero from "../landing/Hero";

vi.mock("../landing/Depot", () => ({ default: () => null }));

const mast = (html: string) => html.match(/<header class="bi-mast">(.*?)<\/header>/)?.[1] ?? "";

describe("hero world selector slot", () => {
  it("shows only the brand in the masthead without a selector", () => {
    const html = renderToStaticMarkup(<Hero stage={<i />} />);
    expect(mast(html)).toMatch(/^<div class="bi-brand"><svg.*<\/svg><span>Goal Diggers<\/span><\/div>$/);
    expect(mast(html)).not.toMatch(/Fleet|bi-mast-status|<a |<button|href=|\shidden[\s=/>]/);
    expect(renderToStaticMarkup(<Hero stage={<i />} worldSelector={undefined} />)).toBe(html);
    expect(renderToStaticMarkup(<Hero stage={<i />} worldSelector={null} />)).toBe(html);
    expect(renderToStaticMarkup(<Hero stage={<i />} />)).toBe(html);
  });

  it("places the selector right after the brand, with nothing after it", () => {
    const html = renderToStaticMarkup(<Hero stage={<i />} worldSelector={<span data-slot="worlds">Fixture A</span>} />);
    expect(mast(html)).toMatch(/^<div class="bi-brand">.*<\/div><span data-slot="worlds">Fixture A<\/span>$/);
    expect(html.match(/data-slot="worlds"/g)).toHaveLength(1);
    expect(html.replace("<span data-slot=\"worlds\">Fixture A</span>", "")).toBe(renderToStaticMarkup(<Hero stage={<i />} />));
    expect(mast(html)).not.toMatch(/<a |<button|<input|<select|href=|onclick|\shidden[\s=/>]|Fleet|account|garage|weekly|challenge|sign|tools|social/i);
  });
});
