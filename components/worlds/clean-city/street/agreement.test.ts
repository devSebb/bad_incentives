import { describe, expect, it } from "vitest";
import { createStreetRun, sampleStreet } from "../../../../lib/worlds/clean-city/street";
import { BONUS_NOTCHES, advance, sampleTime } from "./playback";
import { cupLabel, explainChoice, summarize } from "./story";

// The interface's words and numbers against the real simulation: they must agree, whatever its tuning.
describe.each(BONUS_NOTCHES)("the street at bin bonus %i", bonus => {
  const run = createStreetRun(bonus);
  const end = sampleStreet(run, run.duration);

  it("prices the opening as the simulation pays: a handoff 1, a bin drop 1 plus the bonus", () => {
    for (const choice of run.opening) {
      const [push, bin] = explainChoice(choice, bonus).options;
      expect(push.pay).toBe(1);
      expect(bin.pay).toBe(1 + bonus);
    }
    for (const event of end.events) expect(event.credits).toBe(event.kind === "bin" ? 1 + bonus : 1);
  });

  it("tells every event as it completes, naming the sweeper and the cup, with live tallies", () => {
    let time = 0, told = 0;
    for (let i = 0; i < 60 * 60; i++) {
      const step = advance(time, 1 / 60, run.duration, true);
      if (step.looped) break;
      time = step.time;
      const summary = summarize(sampleStreet(run, sampleTime(time, run.duration)));
      expect(summary.count).toBeGreaterThanOrEqual(told);
      if (summary.count > told) {
        const latest = summary.latest!;
        const event = end.events[summary.count - 1];
        expect(latest.headline).toContain(event.name);
        expect(latest.headline).toContain(cupLabel(event.cupId));
        expect(latest.kind).toBe(event.kind);
        told = summary.count;
      }
    }
    expect(told).toBe(end.events.length);
    expect(summarize(end)).toMatchObject({ handoffs: end.handoffs, binned: end.binned });
  });

  it("starts the same morning as every other bonus: same sweepers, cups and timings; only the pick may differ", () => {
    const base = createStreetRun(0);
    const priced = (r: typeof run) => r.opening.map(c => [c.name, c.cupId, c.pushSeconds, c.binSeconds]);
    // Where everyone stands; each sweeper's planned route follows its pick, so it is left out.
    const scene = (r: typeof run) => {
      const f = sampleStreet(r, 0);
      return { robots: f.robots.map(b => [b.name, b.x, b.z, b.heading]), cups: f.cups, events: f.events };
    };
    expect(run.duration).toBe(base.duration);
    expect(priced(run)).toEqual(priced(base));
    expect(scene(run)).toEqual(scene(base));
  });
});
