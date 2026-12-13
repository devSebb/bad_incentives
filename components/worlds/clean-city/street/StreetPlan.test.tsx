import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createStreetRun, sampleStreet, type StreetFrame } from "../../../../lib/worlds/clean-city/street";
import StreetPlan, { BOT_RADIUS, HOPPER_HEIGHT, HOPPER_Y, hopperLabel, planLayout } from "./StreetPlan";
import { summarize } from "./story";

const STEP = 1 / 60;

describe("plan view (no WebGL)", () => {
  const run = createStreetRun(0);
  const end = sampleStreet(run, run.duration);
  const drop = end.events.find(e => e.kind === "bin" && e.name === "Basil" && e.cupId === 2)!;

  it("has Basil binning cup #2 in the bonus-0 morning", () => {
    expect(drop).toBeDefined();
  });

  it("keeps Basil's cup #2 in sight through the carry and the tip, until the bin accepts it", () => {
    const seen = new Set<string>();
    for (let i = 0; i * STEP <= run.duration; i++) {
      const frame = sampleStreet(run, i * STEP);
      const layout = planLayout(frame);
      const basil = frame.robots.find(r => r.name === "Basil")!;
      const tagged = layout.hoppers.find(h => h.name === "Basil")?.cups.includes(2) ?? false;
      const loose = layout.loose.some(c => c.id === 2);
      const accepted = frame.events.some(e => e.kind === "bin" && e.cupId === 2);

      expect(tagged && loose, `t=${frame.time}`).toBe(false); // drawn once, never twice
      expect(accepted).toBe(frame.time >= drop.time);
      if (!accepted) {
        expect(tagged || loose, `cup #2 missing at t=${frame.time}`).toBe(true);
        if (basil.target === 2 && (basil.action === "carry" || basil.action === "tip")) {
          expect(tagged, `cup #2 not in Basil's hopper tag at t=${frame.time} (${basil.action})`).toBe(true);
          seen.add(basil.action);
        }
      } else {
        expect(tagged || loose, `cup #2 still drawn after the bin at t=${frame.time}`).toBe(false);
      }
    }
    expect([...seen].sort()).toEqual(["carry", "tip"]);
  });

  it("counts the bin drop only when the bin accepts the cup", () => {
    const binnedAt = (t: number) => summarize(sampleStreet(run, t)).binned;
    const earlier = end.events.filter(e => e.kind === "bin" && e.time < drop.time).length;
    expect(binnedAt(drop.time - 0.01)).toBe(earlier);
    expect(binnedAt(drop.time)).toBe(earlier + 1);
    // Picked up and tipping, but not yet accepted: still on the hopper tag, not yet counted.
    const tipping = sampleStreet(run, drop.time - 0.01);
    expect(tipping.robots.find(r => r.name === "Basil")!.action).toBe("tip");
    expect(planLayout(tipping).hoppers.find(h => h.name === "Basil")?.cups).toEqual([2]);
  });

  it("tags the hopper at its sweeper, and every cup still in the frame exactly once", () => {
    for (let i = 0; i * STEP <= run.duration; i++) {
      const frame = sampleStreet(run, i * STEP);
      const layout = planLayout(frame);
      for (const hopper of layout.hoppers) {
        const bot = frame.robots.find(r => r.name === hopper.name)!;
        expect([hopper.x, hopper.z]).toEqual([bot.x, bot.z]);
      }
      const drawn = [...layout.loose.map(c => c.id), ...layout.hoppers.flatMap(h => h.cups)].sort((a, b) => a - b);
      expect(drawn).toEqual(frame.cups.map(c => c.id).sort((a, b) => a - b));
    }
  });

  it("draws a carried cup whose sweeper is missing where it is, rather than dropping it", () => {
    const frame: StreetFrame = { time: 0, robots: [], cups: [{ id: 9, x: 1, z: 2, mode: "carried", by: "Olive" }], events: [], handoffs: 0, binned: 0 };
    expect(planLayout(frame)).toEqual({ bots: [], loose: [{ id: 9, x: 1, z: 2, mode: "carried" }], hoppers: [] });
  });

  it("sits the numbered tag clear above the sweeper, over everything else, leaving its initial readable", () => {
    expect(HOPPER_Y + HOPPER_HEIGHT / 2).toBeLessThan(-BOT_RADIUS);
    expect(hopperLabel([2])).toBe("#2");
    expect(hopperLabel([2, 5])).toBe("#2 #5");
    const html = renderToStaticMarkup(<StreetPlan getFrame={() => sampleStreet(run, 0)} register={() => () => {}} />);
    const order = ["sweepers", "cups", "hoppers"].map(layer => html.indexOf(`data-layer="${layer}"`));
    expect(order.every(i => i > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
