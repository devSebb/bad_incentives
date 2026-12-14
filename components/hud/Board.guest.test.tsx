import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { createSim, step } from "../../lib/sim";
import { Board } from "./Board";
import { snapshot } from "./model";

// Board and Ledgers import these through the `@/` alias, which the Vitest setup does not resolve.
vi.mock("@/lib/design", () => import("../../lib/design"));
vi.mock("@/lib/sim/types", () => import("../../lib/sim/types"));
afterEach(() => vi.unstubAllGlobals());

it("tells a guest what becomes public before they file, and files nothing on render", () => {
  const sim = createSim(42, "running");
  while (sim.phase !== "ended") step(sim);
  const onSubmit = vi.fn(), fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);

  const html = renderToStaticMarkup(<Board s={snapshot(sim)} date="2026-12-11" onSubmit={onSubmit} onRestart={() => {}} />);

  const inputs = html.match(/<input [^>]*>/g) ?? [];
  expect(inputs).toHaveLength(1);
  expect(inputs[0]).toContain('id="shift-nickname"');
  expect(inputs[0]).toContain('aria-describedby="shift-filing-note"');
  expect(html).toMatch(/<label for="shift-nickname"[^>]*>Board nickname<\/label>/);
  // An attribute-free paragraph apart from its id, so nothing hides it, and it comes before the submit button.
  expect(html).toMatch(/<p id="shift-filing-note">Your nickname and score are public\. Future weekly boards may group this browser’s scores under your latest nickname that week\.<\/p>.*<button [^>]*>Submit to today’s board<\/button>/);

  expect(html).not.toContain("<a ");
  expect(html).not.toMatch(/private|account|sign.?in|sign.?up|friend|challenge/i);
  expect(onSubmit).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});
