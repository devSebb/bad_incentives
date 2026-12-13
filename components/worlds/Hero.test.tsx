import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import Hero from "../landing/Hero";

vi.mock("../landing/Depot", () => ({ default: () => null }));

const mast = (html: string) => html.match(/<header class="bi-mast">(.*?)<\/header>/)?.[1] ?? "";

describe("hero world selector slot", () => {
  it("keeps the brand, Account and Depot Garage even without a selector", () => {
    const html = renderToStaticMarkup(<Hero stage={<i />} />);
    expect(mast(html)).toMatch(/^<div class="bi-brand"><svg.*<\/svg><span>Goal Diggers<\/span><\/div><div class="bi-mast-tools"><a class="[^"]+" href="\/account"><svg.*<\/svg><span>Account<\/span><\/a><a class="[^"]+" href="\/garage\?world=depot">Garage <span aria-hidden="true">→<\/span><\/a><\/div>$/);
    expect(renderToStaticMarkup(<Hero stage={<i />} worldSelector={undefined} />)).toBe(html);
    expect(renderToStaticMarkup(<Hero stage={<i />} worldSelector={null} />)).toBe(html);
  });

  it("places the selector in the masthead between the brand and the Account link", () => {
    const html = renderToStaticMarkup(<Hero stage={<i />} worldSelector={<span data-slot="worlds">Fixture A</span>} />);
    expect(mast(html)).toMatch(/<\/div><span data-slot="worlds">Fixture A<\/span><div class="bi-mast-tools"><a class="[^"]+" href="\/account">/);
    expect(html.match(/data-slot="worlds"/g)).toHaveLength(1);
    expect(html.replace("<span data-slot=\"worlds\">Fixture A</span>", "")).toBe(renderToStaticMarkup(<Hero stage={<i />} />));
  });
});
