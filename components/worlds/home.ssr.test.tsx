import type { ReactNode } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { RELEASED_WORLDS } from "../../lib/worlds/catalog";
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

  it("keeps the world label in the masthead", () => {
    expect(html).toMatch(/<span>Goal Diggers<\/span><\/div><span class="[^"]+">Depot<\/span><div class="bi-mast-status bi-mono">/);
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

  it("provides an experience for exactly the released worlds", () => {
    expect(Object.keys(HOME_EXPERIENCES)).toEqual(RELEASED_WORLDS.map((world) => world.id));
  });
});
