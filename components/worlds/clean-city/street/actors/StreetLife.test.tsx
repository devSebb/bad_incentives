import { isValidElement, type ReactNode } from "react";
import * as T from "three";
import { describe, expect, it, vi } from "vitest";
import { createStreetRun, sampleStreet } from "../../../../../lib/worlds/clean-city/street";
import { advance, sampleTime } from "../playback";
import { advanceClock, createClock } from "./layout";
import StreetLife from "./StreetLife";

// There is no canvas here, so StreetLife is mounted by hand: its real components run, their
// useFrame callbacks are collected, and their refs are filled with real three.js objects.
const frameCallbacks = vi.hoisted(() => [] as (() => void)[]);
vi.mock("@react-three/fiber", () => ({ useFrame: (callback: () => void) => frameCallbacks.push(callback) }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useMemo: <V,>(make: () => V) => make(),
  useRef: <V,>(current: V) => ({ current }),
}));

type NodeProps = { children?: ReactNode; ref?: { current: unknown }; args?: ConstructorParameters<typeof T.InstancedMesh> };

function mount(node: ReactNode, objects: T.Object3D[]) {
  if (Array.isArray(node)) return node.forEach((child) => mount(child, objects));
  if (!isValidElement<NodeProps>(node)) return;
  if (typeof node.type === "function") return mount((node.type as (p: NodeProps) => ReactNode)(node.props), objects);
  const { ref, args, children } = node.props;
  if (ref) {
    const object = node.type === "instancedMesh" ? new T.InstancedMesh(...args!) : new T.Group();
    ref.current = object;
    objects.push(object);
  }
  mount(children, objects);
}

function deepFreeze<V>(value: V): V {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

/** Where every moving part of the background life currently is. */
const pose = (objects: T.Object3D[]) =>
  objects.map((o) => (o instanceof T.InstancedMesh ? Array.from(o.instanceMatrix.array) : [o.position.x, o.rotation.x, o.rotation.z]));

/** Plays one whole morning the way the demo does, with or without the background life animating. */
function playMorning(bonus: number, life: boolean) {
  const run = createStreetRun(bonus), clock = createClock(), objects: T.Object3D[] = [];
  frameCallbacks.length = 0;
  if (life) mount(<StreetLife clock={{ current: clock }} reducedMotion={false} />, objects);
  const callbacks = [...frameCallbacks], poses: ReturnType<typeof pose>[] = [];
  const events: ReturnType<typeof sampleStreet>["events"][] = [];
  let time = 0, ended = false, frames = 0, frame = sampleStreet(run, 0);
  while (!ended) {
    ({ time, ended } = advance(time, 1 / 30, run.duration, false));
    frame = deepFreeze(sampleStreet(run, sampleTime(time, run.duration)));
    advanceClock(clock, frame);
    for (const callback of callbacks) callback(); // a write to the frozen frame would throw
    // Every 157 frames: a round number of seconds would catch the looping jets in the same phase.
    if (life && frames % 157 === 0) poses.push(pose(objects));
    events.push(frame.events);
    frames++;
  }
  return {
    result: {
      frames,
      eventsByFrame: events,
      events: frame.events,
      cupIds: frame.cups.map((c) => c.id),
      handoffs: frame.handoffs,
      binned: frame.binned,
    },
    callbacks: callbacks.length,
    poses,
  };
}

describe("decorative street life never changes a result", () => {
  it.each([0, 3])("gives the same events, cups and tallies with life on and off at bonus +%i", (bonus) => {
    const off = playMorning(bonus, false), on = playMorning(bonus, true);
    expect(off.callbacks).toBe(0);
    // Walkers, tram and fountain really ran and really moved.
    expect(on.callbacks).toBe(3);
    expect(on.poses.length).toBeGreaterThan(2);
    for (let i = 0; i < on.poses[0].length; i++) {
      expect(new Set(on.poses.map((p) => JSON.stringify(p[i]))).size, `moving part ${i}`).toBeGreaterThan(1);
    }
    expect(off.result.events.length).toBeGreaterThan(0);
    expect(on.result).toEqual(off.result);
  });

  it("compares mornings that the bonus can tell apart", () => {
    expect(playMorning(0, false).result.events).not.toEqual(playMorning(3, false).result.events);
  });
});
