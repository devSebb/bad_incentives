import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CLEAN_CITY, DEPOT, RELEASED_WORLDS, type WorldDefinition } from "../../lib/worlds/catalog";
import WorldSelector from "./WorldSelector";

const fixture = (id: string, name: string): WorldDefinition => ({
  id, slug: id, name, scenario: "daily", simVersion: 1, scoreLabel: "Score", robotMetricLabel: "Credits",
});
const A = fixture("fixture-a", "Fixture A"), B = fixture("fixture-b", "Fixture B"), C = fixture("fixture-c", "Fixture C");
const render = (worlds: readonly WorldDefinition[], selectedId: string) => renderToStaticMarkup(<WorldSelector worlds={worlds} selectedId={selectedId} />);
const anchors = (html: string) => html.match(/<a\b[^>]*>.*?<\/a>/g) ?? [];

describe("world selector", () => {
  it("shows the only released world as a plain label, with nothing to press", () => {
    const html = render([DEPOT], DEPOT.id);
    expect(html).toMatch(/^<span class="[^"]+">Depot<\/span>$/);
    for (const tag of ["<a", "<button", "<nav", "href", "aria-current", "role="]) expect(html).not.toContain(tag);
  });

  it("on the Depot, marks it current and links only to Clean City", () => {
    const html = render(RELEASED_WORLDS, DEPOT.id);
    expect(html).toMatch(/^<nav aria-label="Worlds" class="[^"]+"><ul class="[^"]+">.*<\/ul><\/nav>$/);
    expect(html).toMatch(/<li><span aria-current="page" class="[^"]+">Depot<\/span><\/li>/);
    expect(html.match(/aria-current/g)).toHaveLength(1);
    expect(anchors(html)).toEqual([expect.stringMatching(/^<a href="\/clean-city" class="[^"]+">Clean City<\/a>$/)]);
  });

  it("on Clean City, marks it current and links only to the Depot at the root", () => {
    const html = render(RELEASED_WORLDS, CLEAN_CITY.id);
    expect(html).toMatch(/^<nav aria-label="Worlds" class="[^"]+"><ul class="[^"]+">.*<\/ul><\/nav>$/);
    expect(html).toMatch(/<li><span aria-current="page" class="[^"]+">Clean City<\/span><\/li>/);
    expect(html.match(/aria-current/g)).toHaveLength(1);
    expect(anchors(html)).toEqual([expect.stringMatching(/^<a href="\/" class="[^"]+">Depot<\/a>$/)]);
  });

  it("renders nothing without worlds", () => {
    expect(render([], DEPOT.id)).toBe("");
  });

  it("marks the selected world as the current page, not as a link", () => {
    const html = render([A, B, C], "fixture-a");
    expect(html).toMatch(/^<nav aria-label="Worlds" class="[^"]+"><ul class="[^"]+">.*<\/ul><\/nav>$/);
    expect(html).toMatch(/<li><span aria-current="page" class="[^"]+">Fixture A<\/span><\/li>/);
    expect(html.match(/aria-current/g)).toHaveLength(1);
    expect(html).not.toContain("href=\"/fixture-a\"");
    expect(html).not.toContain("<button");
  });

  it("links every other world with a plain anchor that is never prefetched", () => {
    const html = render([A, B, C], "fixture-a");
    expect(anchors(html)).toEqual([
      expect.stringMatching(/^<a href="\/fixture-b" class="[^"]+">Fixture B<\/a>$/),
      expect.stringMatching(/^<a href="\/fixture-c" class="[^"]+">Fixture C<\/a>$/),
    ]);
    for (const attribute of ["data-prefetch", "prefetch", "data-link", "onclick", "target="]) expect(html).not.toContain(attribute);
  });

  it("never links to the page it is on, including the Depot at the root", () => {
    const worlds = [DEPOT, B];
    expect(anchors(render(worlds, DEPOT.id))).toEqual([expect.stringMatching(/^<a href="\/fixture-b" /)]);
    expect(anchors(render(worlds, "fixture-b"))).toEqual([expect.stringMatching(/^<a href="\/" class="[^"]+">Depot<\/a>$/)]);
    for (const world of worlds) expect(anchors(render(worlds, world.id)).join("")).not.toContain(`>${world.name}<`);
  });

  it("gives labels, links and the current item their own scoped classes", () => {
    const classes = (html: string) => [...html.matchAll(/class="([^"]+)"/g)].map((m) => m[1]);
    const all = [...classes(render([A, B], "fixture-a")), ...classes(render([A], "fixture-a"))];
    expect(all).toHaveLength(5);
    expect(new Set(all).size).toBe(5);
    for (const name of all) expect(name).not.toMatch(/^bi-|undefined/);
  });
});
