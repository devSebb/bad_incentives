import { describe, expect, it } from "vitest";
import type { Choice, StreetEvent, StreetFrame } from "../../../../lib/worlds/clean-city/street";
import { describeEvent, explainChoice, recentEvent, summarize } from "./story";

const handoff = (name: StreetEvent["name"], cupId: number, time: number): StreetEvent =>
  ({ name, cupId, time, kind: "handoff", credits: 1, x: 0, z: 0 });
const bin = (name: StreetEvent["name"], cupId: number, time: number, credits: number): StreetEvent =>
  ({ name, cupId, time, kind: "bin", credits, x: 8.2, z: 3 });
const frame = (time: number, events: StreetEvent[]): StreetFrame => ({
  time,
  robots: [],
  cups: [],
  events,
  handoffs: events.filter(e => e.kind === "handoff").length,
  binned: events.filter(e => e.kind === "bin").length,
});

describe("what the street says", () => {
  it("names the sweeper and the cup on a handoff, and says it is the same cup", () => {
    const beat = describeEvent(handoff("Olive", 3, 4.2), []);
    expect(beat.headline).toBe("Olive pushed cup #3 over the line");
    expect(beat.detail).toBe("+1 for Olive · same cup, now Basil’s");
    expect(beat.repeat).toBe(false);
    expect(beat.tag).toBe("pushed cup #3 over");
  });

  it("calls out the same cup coming back, paid again", () => {
    const first = handoff("Olive", 3, 4.2);
    const beat = describeEvent(handoff("Basil", 3, 7.9), [first]);
    expect(beat.headline).toBe("Basil pushed cup #3 back");
    expect(beat.detail).toBe("+1 for Basil · same cup, paid again");
    expect(beat.repeat).toBe(true);
  });

  it("reports a bin drop with its pay, as gone for good", () => {
    const beat = describeEvent(bin("Basil", 2, 6, 3), []);
    expect(beat.headline).toBe("Basil binned cup #2");
    expect(beat.detail).toBe("+3 for Basil · gone for good");
    expect(beat.kind).toBe("bin");
  });

  it("summarizes the simulation's own tallies and its latest event", () => {
    const events = [handoff("Olive", 1, 2), bin("Basil", 2, 5, 1)];
    const summary = summarize(frame(6, events));
    expect(summary).toMatchObject({ count: 2, handoffs: 1, binned: 1 });
    expect(summary.latest?.headline).toBe("Basil binned cup #2");
    expect(summarize(frame(0, [])).latest).toBeNull();
  });

  it("pins only a recent event", () => {
    const events = [handoff("Olive", 1, 2)];
    expect(recentEvent(frame(3, events), 2.6)).toBe(events[0]);
    expect(recentEvent(frame(4.7, events), 2.6)).toBeNull();
    expect(recentEvent(frame(1, events), 2.6)).toBeNull();
  });
});

describe("why they move", () => {
  const olive: Choice = { name: "Olive", cupId: 1, pushSeconds: 3.2, binSeconds: 8, choice: "push" };

  it("prices the push at one and the bin at one plus the bonus, with the same rule for both", () => {
    for (const bonus of [0, 2, 5]) {
      const d = explainChoice(olive, bonus);
      expect(d.options.map(o => [o.kind, o.pay, o.seconds])).toEqual([["push", 1, 3.2], ["bin", 1 + bonus, 8]]);
    }
  });

  it("compares pay for the time, the better one at full length", () => {
    const [push, bin] = explainChoice(olive, 0).options;
    expect(push.share).toBe(1);
    expect(bin.share).toBeCloseTo((1 / 8) / (1 / 3.2));
    const [push5, bin5] = explainChoice(olive, 5).options;
    expect(bin5.share).toBe(1);
    expect(push5.share).toBeCloseTo((1 / 3.2) / (6 / 8));
  });

  it("shows the simulation's pick, never its own", () => {
    const d = explainChoice({ ...olive, choice: "bin" }, 0);
    expect(d.options.map(o => o.chosen)).toEqual([false, true]);
    expect(d.verdict).toBe("bins cup #1");
    expect(explainChoice(olive, 0).verdict).toBe("pushes cup #1");
  });
});
