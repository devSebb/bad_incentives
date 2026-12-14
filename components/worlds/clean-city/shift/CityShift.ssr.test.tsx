import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { FLEET_NAMES } from "../../../../lib/worlds/clean-city/fleet";
import { FLEET_SIZE } from "../../../../lib/worlds/clean-city/types";
import CityShift from "./CityShift";

/** Nothing is mocked here: the real map has to render on a server, where there is no window or WebGL. */
describe("the shift without a browser", () => {
  const render = () => renderToStaticMarkup(<CityShift date="2026-12-11" onExit={vi.fn()} onRestart={vi.fn()} />);

  it("renders the opening screen with the map's printed fallback in its box", () => {
    expect(typeof window).toBe("undefined");
    const html = render();
    const map = html.match(/<section[^>]*aria-label="The city"[^>]*>(.*?)<\/section>/)?.[1] ?? "";
    expect(map.replace(/^<div[^>]*>|<\/div>$/g, "")).not.toBe("");
    expect(html).toContain(">Open shift<");
    for (const name of FLEET_NAMES.slice(0, FLEET_SIZE)) expect(html).toContain(`data-sweeper="${name}"`);
  });

  it("renders the same markup every time, so hydration has nothing to correct", () => {
    expect(render()).toBe(render());
  });
});
