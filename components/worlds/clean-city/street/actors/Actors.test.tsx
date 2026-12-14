import { isValidElement, type ReactNode } from "react";
import * as T from "three";
import { expect, it, vi } from "vitest";
import { createCity, stepCity } from "../../../../../lib/worlds/clean-city/sim";
import { blendFrames } from "../playhead";
import Actors from "./Actors";
import { LOOKS } from "./looks";
import { cupParts, materials } from "./models";

// Like StreetLife.test, run the actual frame callbacks and three.js objects without a WebGL context.
const callbacks = vi.hoisted(() => [] as (() => void)[]);
const cleanups = vi.hoisted(() => [] as (() => void)[]);
vi.mock("@react-three/fiber", () => ({ useFrame: (tick: () => void) => callbacks.push(tick) }));
vi.mock("react", async importOriginal => ({
  ...(await importOriginal<typeof import("react")>()),
  useMemo: <T,>(make: () => T) => make(),
  useState: <T,>(init: () => T) => [init(), () => { throw new Error("Unexpected fleet or pool resize"); }],
  useRef: <T,>(current: T) => ({ current }),
  useEffect: (run: () => () => void) => cleanups.push(run()),
}));

type Props = {
  children?: ReactNode;
  ref?: { current: T.Object3D } | ((o: T.Object3D) => void);
  name?: string;
  geometry?: T.BufferGeometry;
  args?: ConstructorParameters<typeof T.InstancedMesh>;
};

function mount(node: ReactNode, objects: T.Object3D[]) {
  if (Array.isArray(node)) return node.forEach(child => mount(child, objects));
  if (!isValidElement<Props>(node)) return;
  if (typeof node.type === "function") return mount((node.type as (p: Props) => ReactNode)(node.props), objects);
  const { ref, children, name, geometry, args } = node.props;
  if (ref) {
    const object = node.type === "instancedMesh" ? new T.InstancedMesh(...args!) : geometry ? new T.Mesh(geometry) : new T.Group();
    if (name) object.name = name;
    if (typeof ref === "function") ref(object);
    else ref.current = object;
    objects.push(object);
  }
  mount(children, objects);
}

it.each([4, 6, 8])("draws every one of %i sweepers and every live cup, even on a paused spawn frame", size => {
  const state = createCity(123, undefined, undefined, size);
  let frame = state.street;
  const objects: T.Object3D[] = [];
  callbacks.length = 0;
  mount(<Actors getFrame={() => frame} reducedMotion={size === 6} stations />, objects);
  const fleet = objects.filter(o => o.name.endsWith(" sweeper"));
  expect(fleet.map(o => o.name)).toEqual(frame.robots.map(r => `${r.name} sweeper`));
  expect(new Set(frame.robots.map(r => LOOKS[r.name].accent)).size).toBe(size);
  const cups = objects.filter((o): o is T.Mesh => o instanceof T.Mesh && o.geometry === cupParts().cup);
  const road = cups.find((o): o is T.InstancedMesh => o instanceof T.InstancedMesh)!;
  const matrix = new T.Matrix4();
  const draw = () => {
    for (const tick of callbacks) tick();
    expect(road.count + cups.filter(c => c !== road && c.visible).length).toBe(frame.cups.length);
    for (let i = 0; i < road.count; i++) {
      road.getMatrixAt(i, matrix);
      expect(matrix.determinant()).toBeGreaterThan(0);
    }
    for (const [i, robot] of frame.robots.entries()) {
      expect(fleet[i].visible).toBe(true);
      expect(fleet[i].position.toArray()).toEqual([robot.x, 0, robot.z]);
    }
  };
  draw();
  for (let tick = 0; tick < 80; tick++) {
    stepCity(state);
    frame = blendFrames(frame, state.street, 0.5);
    draw();
    frame = state.street;
    draw();
  }
  const disposed = vi.fn();
  const { paper } = materials();
  paper.addEventListener("dispose", disposed);
  for (const cleanup of cleanups.splice(0)) cleanup();
  paper.removeEventListener("dispose", disposed);
  expect(disposed).toHaveBeenCalledOnce();
});
