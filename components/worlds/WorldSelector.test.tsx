import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLEAN_CITY, DEPOT, RELEASED_WORLDS, type WorldDefinition } from "../../lib/worlds/catalog";
import { trackShiftWrite } from "../garage/integration/pending";
import WorldSelector, { switchWorld } from "./WorldSelector";

describe("world switch while a shift saves", () => {
  afterEach(() => vi.unstubAllGlobals());

  function setup() {
    const location = { href: "https://example.test/", assign: vi.fn() };
    vi.stubGlobal("window", { location });
    const intent = { current: 0 }, waiting = vi.fn();
    const link = { target: "", href: `${location.href}clean-city`, pathname: "/clean-city", isConnected: true, hasAttribute: () => false };
    const click = { currentTarget: link, button: 0, preventDefault: vi.fn() };
    const follow = (override = {}) => switchWorld({ ...click, ...override } as unknown as Parameters<typeof switchWorld>[0], intent, waiting);
    return { location, intent, waiting, link, click, follow };
  }

  it("uses native navigation when idle and leaves modified, new-tab and cancelled clicks alone even during saves", async () => {
    const { location, click, follow, waiting, link } = setup();
    await follow();
    const lock = Promise.withResolvers<void>();
    const saving = trackShiftWrite(lock.promise);
    const otherClicks = [
      { defaultPrevented: true }, { button: 1 }, { button: 2 }, { metaKey: true }, { ctrlKey: true },
      { altKey: true }, { shiftKey: true }, { currentTarget: { ...link, target: "_blank" } },
      { currentTarget: { ...link, hasAttribute: () => true } },
    ].map(follow);
    lock.resolve();
    await Promise.all([saving, ...otherClicks]);
    expect(click.preventDefault).not.toHaveBeenCalled();
    expect(waiting).not.toHaveBeenCalled();
    expect(location.assign).not.toHaveBeenCalled();
  });

  it.each(["detached", "route changed", "cancelled", "link changed"])("drops a stale destination: %s", async reason => {
    const { location, click, follow, waiting, link, intent } = setup();
    const lock = Promise.withResolvers<void>();
    const saving = trackShiftWrite(lock.promise);
    const leaving = follow();
    expect(click.preventDefault).toHaveBeenCalledOnce();
    expect(waiting).toHaveBeenCalledWith("/clean-city");
    if (reason === "detached") link.isConnected = false;
    if (reason === "route changed") location.href += "garage";
    if (reason === "cancelled") intent.current++;
    if (reason === "link changed") link.href += "-other";
    lock.resolve();
    await Promise.all([saving, leaving]);
    expect(location.assign).not.toHaveBeenCalled();
  });

  it("honours just the latest click and releases navigation on a failed save", async () => {
    const { location, click, follow, link, waiting } = setup();
    const lock = Promise.withResolvers<void>();
    const saving = trackShiftWrite(lock.promise);
    const first = follow();
    const last = follow({ currentTarget: { ...link, target: "_self", pathname: "/other", href: `${location.href}other` } });
    expect(click.preventDefault).toHaveBeenCalledTimes(2);
    expect(location.assign).not.toHaveBeenCalled();
    lock.reject(new Error("denied"));
    await expect(saving).rejects.toThrow("denied");
    await Promise.all([first, last]);
    expect(waiting).toHaveBeenLastCalledWith("");
    expect(location.assign).toHaveBeenCalledExactlyOnceWith("https://example.test/other");
  });
});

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
