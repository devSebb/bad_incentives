import { lazy, type ComponentType, type ReactNode } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CLEAN_CITY, DEPOT, RELEASED_WORLDS, type WorldDefinition } from "../../lib/worlds/catalog";
import type { WorldExperienceProps } from "./registry";
import WorldRoot from "./WorldRoot";

type ExperienceModule = { default: ComponentType<WorldExperienceProps> };

const fixture = (id: string, name: string): WorldDefinition => ({
  id, slug: id, name, scenario: "daily", simVersion: 1, scoreLabel: "Score", robotMetricLabel: "Credits",
});
const A = fixture("fixture-a", "Fixture A"), B = fixture("fixture-b", "Fixture B");
const WORLDS = [A, B];
const A_COPY = ["Alpha yard", "alpha-rules", "alpha-board"], B_COPY = ["Beta quay", "beta-rules", "beta-board"];

function FixtureA({ world, worldSelector }: WorldExperienceProps) {
  return <main data-world={world.id}><header>{worldSelector}</header><h1>Alpha yard</h1><p>alpha-rules</p><table><caption>alpha-board</caption></table></main>;
}
function FixtureB({ world, worldSelector }: WorldExperienceProps) {
  return <article data-world={world.id}><h2>Beta quay</h2><ol><li>beta-rules</li><li>beta-board</li></ol><footer>{worldSelector}</footer></article>;
}
const SYNC = { "fixture-a": FixtureA, "fixture-b": FixtureB };

const lazyFixture = (load: () => Promise<ExperienceModule>) => {
  const factory = vi.fn(load);
  return { factory, Experience: lazy(factory) };
};

async function stream(node: ReactNode) {
  const html = await renderToReadableStream(node);
  await html.allReady;
  return new Response(html).text();
}
const body = (html: string) => html.replace(/<!--.*?-->/g, "");
function expectOnly(html: string, own: string[], other: string[]) {
  for (const copy of own) expect(html).toContain(copy);
  for (const copy of other) expect(html).not.toContain(copy);
}
function expectNoFallback(html: string) {
  expect(html).not.toMatch(/Loading|aria-busy|role="status"|<template|\shidden[\s=>]/);
}
function notFoundDigest(node: ReactNode) {
  try {
    renderToStaticMarkup(node);
  } catch (error) {
    return (error as { digest?: unknown }).digest;
  }
  return "rendered";
}

describe("world root", () => {
  it("renders each synchronous world's complete tree, different for each world", () => {
    const a = renderToStaticMarkup(<WorldRoot worldId="fixture-a" worlds={WORLDS} experiences={SYNC} />);
    const b = renderToStaticMarkup(<WorldRoot worldId="fixture-b" worlds={WORLDS} experiences={SYNC} />);
    expect(a).toMatch(/^<main data-world="fixture-a"><header><nav aria-label="Worlds".*<\/nav><\/header><h1>Alpha yard<\/h1>.*<\/main>$/);
    expect(b).toMatch(/^<article data-world="fixture-b"><h2>Beta quay<\/h2>.*<footer><nav aria-label="Worlds".*<\/nav><\/footer><\/article>$/);
    expect(a).not.toBe(b);
    expectOnly(a, A_COPY, B_COPY);
    expectOnly(b, B_COPY, A_COPY);
    for (const html of [a, b]) expectNoFallback(html);
  });

  it("streams a synchronous world with no fallback and nothing hidden", async () => {
    const html = await stream(<WorldRoot worldId="fixture-a" worlds={WORLDS} experiences={SYNC} />);
    expect(body(html)).toMatch(/^<main data-world="fixture-a">.*<\/main>$/);
    expectOnly(html, A_COPY, B_COPY);
    expectNoFallback(html);
    expect(html).not.toContain("<script");
  });

  it("hands the experience its world and a selector with that world current", () => {
    const seen = vi.fn();
    const Spy = (props: WorldExperienceProps) => {
      seen(props.world);
      return <FixtureB {...props} />;
    };
    const html = renderToStaticMarkup(<WorldRoot worldId="fixture-b" worlds={WORLDS} experiences={{ ...SYNC, "fixture-b": Spy }} />);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen.mock.calls[0][0]).toBe(B);
    expect(html).toMatch(/<footer><nav aria-label="Worlds".*<span aria-current="page"[^>]*>Fixture B<\/span>.*<\/nav><\/footer>/);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toMatch(/<a href="\/fixture-a"[^>]*>Fixture A<\/a>/);
    expect(html).not.toContain("href=\"/fixture-b\"");
  });

  it("shows only the selector and a neutral status line while a lazy world is pending", async () => {
    let deliver!: (module: ExperienceModule) => void;
    const pending = lazyFixture(() => new Promise((resolve) => { deliver = resolve; }));
    const tree = <WorldRoot worldId="fixture-a" worlds={WORLDS} experiences={{ "fixture-a": pending.Experience, "fixture-b": FixtureB }} />;
    const html = renderToStaticMarkup(tree);
    expect(html).toMatch(/^<div aria-busy="true"/);
    expect(html).toMatch(/<p role="status"[^>]*>Loading…<\/p>/);
    expect(html).toMatch(/<header[^>]*><nav aria-label="Worlds"/);
    expect(html).toMatch(/<span aria-current="page"[^>]*>Fixture A<\/span>/);
    expectOnly(html, [], [...A_COPY, ...B_COPY]);
    const text = html.replace(/<template[^>]*>.*?<\/template>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    expect(text).toBe("Fixture A Fixture B Loading…");
    expect(pending.factory).toHaveBeenCalledTimes(1);

    deliver({ default: FixtureA });
    const resolved = await stream(tree);
    expectOnly(resolved, A_COPY, B_COPY);
    expectNoFallback(resolved);
    expect(pending.factory).toHaveBeenCalledTimes(1);
  });

  it("renders a resolved lazy world's content", async () => {
    const b = lazyFixture(async () => ({ default: FixtureB }));
    const html = await stream(<WorldRoot worldId="fixture-b" worlds={WORLDS} experiences={{ "fixture-a": FixtureA, "fixture-b": b.Experience }} />);
    expect(body(html)).toMatch(/^<article data-world="fixture-b"><h2>Beta quay<\/h2>.*<span aria-current="page"[^>]*>Fixture B<\/span>.*<\/article>$/);
    expectOnly(html, B_COPY, A_COPY);
    expectNoFallback(html);
    expect(b.factory).toHaveBeenCalledTimes(1);
  });

  it("never invokes an unselected lazy world", async () => {
    const a = lazyFixture(async () => ({ default: FixtureA }));
    const experiences = { "fixture-a": a.Experience, "fixture-b": FixtureB };
    expectOnly(renderToStaticMarkup(<WorldRoot worldId="fixture-b" worlds={WORLDS} experiences={experiences} />), B_COPY, A_COPY);
    expectOnly(await stream(<WorldRoot worldId="fixture-b" worlds={WORLDS} experiences={experiences} />), B_COPY, A_COPY);
    expect(a.factory).not.toHaveBeenCalled();
  });

  it("is not found for an unknown world id, without rendering or loading anything", () => {
    const a = lazyFixture(async () => ({ default: FixtureA }));
    const Sync = vi.fn(FixtureB);
    const experiences = { "fixture-a": a.Experience, "fixture-b": Sync };
    for (const worldId of ["fixture-z", "", "constructor"]) {
      expect(notFoundDigest(<WorldRoot worldId={worldId} worlds={WORLDS} experiences={experiences} />)).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    }
    expect(notFoundDigest(<WorldRoot worldId="fixture-a" experiences={experiences} />)).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(a.factory).not.toHaveBeenCalled();
    expect(Sync).not.toHaveBeenCalled();
  });

  it("is not found for a released world that has no experience", () => {
    const b = lazyFixture(async () => ({ default: FixtureB }));
    const Sync = vi.fn(FixtureA);
    expect(notFoundDigest(<WorldRoot worldId={DEPOT.id} experiences={{ "fixture-a": Sync, "fixture-b": b.Experience }} />)).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(notFoundDigest(<WorldRoot worldId={DEPOT.id} experiences={{}} />)).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(notFoundDigest(<WorldRoot worldId="fixture-a" worlds={WORLDS} experiences={{ "fixture-b": b.Experience }} />)).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    const inherited = fixture("constructor", "Fixture C");
    expect(notFoundDigest(<WorldRoot worldId="constructor" worlds={[...WORLDS, inherited]} experiences={{ "fixture-a": Sync, "fixture-b": b.Experience }} />)).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(b.factory).not.toHaveBeenCalled();
    expect(Sync).not.toHaveBeenCalled();
  });

  it("shows a single world as a label and not a link", () => {
    const html = renderToStaticMarkup(<WorldRoot worldId={DEPOT.id} worlds={[DEPOT]} experiences={{ [DEPOT.id]: FixtureA }} />);
    expect(html).toMatch(/^<main data-world="depot"><header><span class="[^"]+">Depot<\/span><\/header>/);
    for (const tag of ["<a", "<nav", "<button"]) expect(html).not.toContain(tag);
    expectNoFallback(html);
  });

  it("defaults to the released worlds, with the Depot current and a link to Clean City", () => {
    expect(RELEASED_WORLDS).toEqual([DEPOT, CLEAN_CITY]);
    const html = renderToStaticMarkup(<WorldRoot worldId={DEPOT.id} experiences={{ [DEPOT.id]: FixtureA }} />);
    expect(html).toMatch(/^<main data-world="depot"><header><nav aria-label="Worlds"[^>]*>.*<\/nav><\/header>/);
    expect(html).toMatch(/<span aria-current="page"[^>]*>Depot<\/span>/);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html.match(/<a\b[^>]*>.*?<\/a>/g)).toEqual([expect.stringMatching(/^<a href="\/clean-city"[^>]*>Clean City<\/a>$/)]);
    expect(html).not.toContain("<button");
    expectNoFallback(html);
  });

  it("is not found for Clean City where only the Depot has an experience", () => {
    const Sync = vi.fn(FixtureA);
    expect(notFoundDigest(<WorldRoot worldId={CLEAN_CITY.id} experiences={{ [DEPOT.id]: Sync }} />)).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(Sync).not.toHaveBeenCalled();
  });
});
