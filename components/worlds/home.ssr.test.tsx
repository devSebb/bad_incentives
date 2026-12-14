import type { ReactNode } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DEPOT } from "../../lib/worlds/catalog";
import HomeClient, { HOME_EXPERIENCES } from "../HomeClient";

type Landing = (props: { stage: ReactNode; onBegin: () => void }) => ReactNode;

vi.mock("@/components/GameStage", () => ({
  default: ({ renderLanding }: { renderLanding: Landing }) => renderLanding({ stage: null, onBegin: () => {} }),
}));
vi.mock("@/components/landing/Hero", () => import("../landing/Hero"));
vi.mock("@/components/landing/Sections", () => import("../landing/Sections"));
vi.mock("@/components/world/Legend", () => import("../world/Legend"));
vi.mock("@/components/hud/Leaderboard", () => import("../hud/Leaderboard"));
vi.mock("@/components/iso/iso-kit", () => import("../iso/iso-kit"));
vi.mock("@/components/iso/react/draw", () => import("../iso/react/draw"));
vi.mock("@/components/iso/react/live", () => import("../iso/react/live"));
vi.mock("@/components/iso/iso.css", () => ({}));
vi.mock("@/lib/design", () => import("../../lib/design"));
vi.mock("@/lib/sim/types", () => import("../../lib/sim/types"));

function expectNoPendingWorld(html: string) {
  expect(html).not.toContain("Loading…");
  expect(html).not.toMatch(/<div aria-busy="true" class="min-h-svh/);
  expect(html).not.toMatch(/<p role="status"[^>]*>Loading/);
  expect(html).not.toContain("<template");
  expect(html.replace(/="[^"]*"/g, "")).not.toMatch(/<[^>]*\shidden[\s/>]/);
}

describe("home route server markup", () => {
  let html = "";
  beforeAll(() => {
    html = renderToStaticMarkup(<HomeClient />);
  });

  it("contains the Depot hero and manual copy without JavaScript", () => {
    expect(html).toMatch(/^<main><section class="bi-hero" id="top" aria-labelledby="bi-title"/);
    expect(html).toMatch(/<h1 id="bi-title">Goal <em>Diggers<\/em><\/h1>/);
    for (const copy of ["You don&#x27;t control the robots.", "Begin shift", "How to play", "<h2>Your first shift.</h2>", "<span>Goal Diggers</span>"]) expect(html).toContain(copy);
    expect(html).toMatch(/<\/main>$/);
  });

  it("keeps the world selector in the masthead, with the Depot current and a link to Clean City", () => {
    expect(html).toMatch(
      /<span>Goal Diggers<\/span><\/div><nav aria-label="Worlds" class="[^"]+"><ul class="[^"]+"><li><span aria-current="page" class="[^"]+">Depot<\/span><\/li><li><a href="\/clean-city" class="[^"]+">Clean City<\/a><\/li><\/ul><\/nav><\/header>/,
    );
  });

  it("keeps the masthead to the brand and the world selector, with no hidden routes", () => {
    const mast = html.match(/<header class="bi-mast">(.*?)<\/header>/)?.[1] ?? "";
    expect(mast).toMatch(/^<div class="bi-brand">/);
    expect(mast).not.toMatch(/bi-mast-status|Fleet|<button|\shidden[\s=/>]/);
    expect(mast.match(/href="[^"]*"/g)).toEqual(['href="/clean-city"']);
    expect(html).not.toMatch(/href="\/(account|garage|weekly|challenges|sign|tools|social)/);
  });

  it("renders the same markup every time", () => {
    expect(renderToStaticMarkup(<HomeClient />)).toBe(html);
  });

  it("shows no pending-world fallback and hides nothing", () => {
    expectNoPendingWorld(html);
  });

  it("streams the landing complete, with nothing to reveal later", async () => {
    const stream = await renderToReadableStream(<HomeClient />);
    await stream.allReady;
    const streamed = await new Response(stream).text();
    expect(streamed.replace(/<!--.*?-->/g, "")).toBe(html);
    expectNoPendingWorld(streamed);
    expect(streamed).not.toContain("<script");
  });

  it("serves only the Depot experience at /", () => {
    expect(Object.keys(HOME_EXPERIENCES)).toEqual([DEPOT.id]);
  });
});
