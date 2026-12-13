import * as T from "three";
import { expect, it, vi } from "vitest";
import { FACTORY, ROSTER } from "../../../lib/garage/model";
import { createSim } from "../../../lib/sim";
import Fleet from "../../world/Fleet";
import Actors from "../../worlds/clean-city/street/actors/Actors";
import { materials } from "../../worlds/clean-city/street/actors/models";
import City from "./City";
import Depot from "./Depot";

// Shallow render the four actual canvas owners. Replay commit effects without a GPU or game clock.
const effects = vi.hoisted(() => [] as (() => () => void)[]);
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useMemo: (make: () => unknown) => make(),
  useState: (init: () => unknown) => [init(), vi.fn()],
  useRef: (current: unknown) => ({ current }),
  useEffect: (setup: () => () => void) => effects.push(setup),
}));
vi.mock("@/lib/design", () => import("../../../lib/design"));
vi.mock("@react-three/drei", () => ({ Html: () => null }));
vi.mock("@react-three/fiber", () => ({ useFrame: vi.fn() }));

function owner(render: () => unknown) {
  render();
  const setups = effects.splice(0);
  return () => {
    const cleanups = setups.map(setup => setup());
    return () => cleanups.forEach(cleanup => cleanup());
  };
}

it.each(["depot", "clean-city"])("releases %s materials only after the last live or preview canvas leaves", world => {
  const robot = ROSTER.find(r => r.world === world)!;
  const preview = owner(() => (world === "depot" ? Depot : City)({ robot, look: FACTORY, turn: 0, onError: vi.fn() }));
  const live = world === "depot"
    ? owner(() => Fleet({
        getState: () => createSim(1), interactive: false, portal: { current: null! },
        selected: null, release: vi.fn(), rollout: { current: 0 },
      }))
    : owner(() => Actors({
        getFrame: () => ({ robots: [], cups: [], time: 0, events: [], handoffs: 0, binned: 0 }), reducedMotion: true,
      }));
  const dispose = vi.spyOn(T.Material.prototype, "dispose");
  try {
    for (const [first, second] of [[live, preview], [preview, live], [live, live]]) {
      const leaveFirst = first();
      second()(); // Strict Mode setup → cleanup → setup while another canvas is active.
      const leaveSecond = second();
      leaveFirst();
      expect(dispose).not.toHaveBeenCalled();
      leaveSecond();
      expect(dispose).toHaveBeenCalledTimes(world === "depot" ? 4 : Object.keys(materials()).length);
      dispose.mockClear();
    }
  } finally {
    dispose.mockRestore();
  }
});
