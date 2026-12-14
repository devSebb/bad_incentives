import { describe, expect, it, vi } from "vitest";
import type { FleetEvent, FleetFrame } from "../../../../lib/worlds/clean-city/fleet";
import { createCity, stepCity } from "../../../../lib/worlds/clean-city/sim";
import { BINS, toLocal, toWorld } from "./actors/layout";
import { blendFrames, createPlayhead } from "./playhead";
import { nextTag, TAG_HOLD, TAG_LIFE, tagText } from "./tags";

const playing = { speed: 1, playing: true, smooth: true };

describe("visual playback", () => {
  it.each([4, 6, 8])("interpolates the real %i-sweeper frames without changing the engine or showing outcomes early", size => {
    const state = createCity(123, undefined, undefined, size);
    const a = state.street;
    stepCity(state);
    const b = state.street, before = structuredClone([a, b]);
    const half = blendFrames(a, b, 0.5);
    expect(half.time).toBe(0.125);
    expect(half.robots).toHaveLength(size);
    for (const [i, r] of half.robots.entries()) {
      expect(r.x).toBeCloseTo((a.robots[i].x + b.robots[i].x) / 2);
      expect(r.z).toBeCloseTo((a.robots[i].z + b.robots[i].z) / 2);
    }
    expect([a, b]).toEqual(before);
    let drops = 0;
    for (let i = 0; i < 80; i++) {
      const from = state.street;
      stepCity(state);
      const to = state.street, mid = blendFrames(from, to, 0.5);
      expect(mid.events).toEqual(from.events);
      expect([mid.binned, mid.handoffs]).toEqual([from.binned, from.handoffs]);
      expect(mid.cups.map(c => c.id)).toEqual(from.cups.map(c => c.id));
      for (const event of to.events.slice(from.events.length)) {
        if (event.kind !== "bin") continue;
        drops++;
        const bin = BINS[event.x < 0 ? 0 : 1];
        const cup = from.cups.find(c => c.id === event.cupId)!;
        const dropping = mid.cups.find(c => c.id === event.cupId)!;
        expect(dropping.x).toBeCloseTo((cup.x + bin.x) / 2);
        expect(dropping.z).toBeCloseTo((cup.z + bin.z) / 2);
        expect(blendFrames(from, to, 1)).toBe(to);
      }
    }
    expect(drops).toBeGreaterThan(0);
  });

  it("turns by the short arc across π with the pushed cup still ahead of the brush", () => {
    const frame = createCity(123).street;
    const pose = (heading: number): FleetFrame => {
      const bot = { ...frame.robots[0], heading };
      const offset = toWorld(heading, 0, 0.75);
      return { ...frame, robots: [bot], cups: [{ id: 1, by: bot.name, mode: "pushed", x: bot.x + offset.x, z: bot.z + offset.z }] };
    };
    const mid = blendFrames(pose(Math.PI - 0.3), pose(-Math.PI + 0.3), 0.5);
    const [bot] = mid.robots, [cup] = mid.cups;
    expect(bot.heading).toBeCloseTo(Math.PI);
    expect(toLocal(bot.heading, cup.x - bot.x, cup.z - bot.z).z).toBeCloseTo(0.75);
  });

  it("keeps a cup right up to its drop when a busy display skips a tick", () => {
    const a = createCity(123).street, cup = a.cups[0];
    const drop: FleetEvent = { ...cup, name: "Olive", kind: "bin", time: 0.25, cupId: cup.id, credits: 1 };
    const b = { ...a, time: 0.5, cups: a.cups.slice(1), events: [drop], binned: 1 };
    expect(blendFrames(a, b, 0.49).cups).toContainEqual(cup);
    expect(blendFrames(a, b, 0.5)).toMatchObject({ cups: b.cups, events: [drop], binned: 1 });
  });

  it("wakes on a new frame, shares a sample, snaps on pause or reduced motion and forgets subscribers", () => {
    const state = createCity(123), first = state.street;
    const playhead = createPlayhead(first), wake = vi.fn(), stop = playhead.subscribe(wake);
    stepCity(state);
    playhead.push(state.street);
    playhead.push(state.street);
    expect(wake).toHaveBeenCalledTimes(1);
    expect(playhead.advance(0.05, playing)).toBe(true);
    const mid = playhead.sample();
    expect(mid.time).toBeGreaterThan(0);
    expect(mid.time).toBeLessThan(state.street.time);
    expect(playhead.sample()).toBe(mid);
    expect(playhead.advance(0, { ...playing, playing: false })).toBe(false);
    expect(playhead.sample()).toBe(state.street);
    stop();
    stepCity(state);
    playhead.push(state.street);
    expect(playhead.advance(0.01, { ...playing, smooth: false })).toBe(false);
    expect(playhead.sample()).toBe(state.street);
    playhead.push(first);
    expect(playhead.sample()).toBe(first);
    playhead.push({ ...first, time: 50 });
    expect(playhead.sample().time).toBe(50);
    expect(wake).toHaveBeenCalledTimes(1);
  });
});

it("labels visible completions, holds while paused, and clears on pan, expiry or restart", () => {
  const first = createCity(123).street;
  const drop: FleetEvent = { name: "Mint", kind: "bin", x: 7, z: 3, time: 5, cupId: 2, credits: 1.25 };
  const pass: FleetEvent = { ...drop, name: "Basil", time: 5.25, kind: "handoff", credits: -0.5 };
  const frame = { ...first, time: 5.25, events: [drop, pass] };
  const visible = () => true;
  const tag = nextTag(null, frame, 0, visible)!;
  expect(tag.event).toBe(drop);
  expect(tagText(drop)).toBe("binned it +1.3");
  expect(tagText(pass)).toBe("passed it on −0.5");
  expect(nextTag(tag, frame, 0, visible)).toEqual(tag);
  expect(nextTag(tag, frame, 0, () => false)).toBeNull();
  expect(nextTag(tag, frame, TAG_HOLD, visible)?.event).toBe(pass);
  expect(nextTag(tag, { ...frame, time: 10 }, TAG_LIFE, visible)).toBeNull();
  expect(nextTag(tag, first, 0, visible)).toBeNull();
});
