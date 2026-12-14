import { Children, type EffectCallback, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import GameStage from "./GameStage";
import type { HudProps } from "./hud/Hud";
import { dailySeed } from "../lib/sim";
import { SHIFT_TICKS } from "../lib/sim/types";
import { DEPOT, contestFor } from "../lib/worlds/catalog";

const effects = vi.hoisted(() => [] as EffectCallback[]);
const hud = vi.hoisted(() => vi.fn<(props: HudProps) => null>(() => null));
const submitFiling = vi.hoisted(() => vi.fn(async () => ({ error: "stubbed" })));

// Server rendering never runs effects, so collect them and run them by hand.
vi.mock("react", async original => {
  const react = await original<typeof import("react")>();
  return { ...react, useEffect: (setup: EffectCallback) => effects.push(setup) };
});
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/hud/Hud", () => ({ default: hud }));
vi.mock("@/components/hud/ForecastModel", () => import("./hud/ForecastModel"));
vi.mock("@/components/hud/ForecastPanel", () => ({ ForecastPanel: () => null }));
vi.mock("@/components/hud/ForecastPanel.module.css", () => ({ default: {} }));
vi.mock("@/components/hud/hud.module.css", () => ({ default: {} }));
vi.mock("@/components/hud/player", () => ({ getPlayerId: () => "guest" }));
vi.mock("@/components/landing/Depot", () => ({ default: () => null }));
vi.mock("@/components/world/Legend", () => ({ default: () => null }));
vi.mock("@/components/worlds/depot/filing", () => ({ submitFiling }));
vi.mock("@/components/stepClock", () => import("./stepClock"));
vi.mock("@/lib/sim", () => import("../lib/sim"));
vi.mock("@/lib/sim/types", () => import("../lib/sim/types"));
vi.mock("@/lib/worlds/catalog", () => import("../lib/worlds/catalog"));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Begins a shift and presses play through GameStage's own callbacks. Render-phase updates make the server
 * renderer run the stage again with real state, so the effects kept are those of the running game. */
function RunningShift() {
  effects.length = 0;
  const tree = GameStage({ renderLanding: () => null }) as ReactElement<{ onBegin?: () => void; children?: ReactNode }>;
  if (tree.props.onBegin) tree.props.onBegin();
  else {
    const view = Children.toArray(tree.props.children).find(
      child => (child as ReactElement).type === hud,
    ) as ReactElement<HudProps>;
    if (view.props.paused) view.props.onPause(false);
  }
  return tree;
}

it("keeps a guest's shift in progress when back navigation replays the stage's effects", async () => {
  const DAY = "2026-12-11";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${DAY}T23:59:00Z`));
  let frame: FrameRequestCallback = () => {};
  let now = 0;
  vi.stubGlobal("window", { scrollTo: () => {} });
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible", documentElement: { style: { overflow: "" } } }));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frame = callback; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const attach = () => {
    const cleanups = effects.map(setup => setup());
    return () => cleanups.forEach(cleanup => cleanup?.());
  };
  const play = (frames: number) => {
    for (let n = 0; n < frames; n++) frame(now += 250);
  };

  renderToStaticMarkup(<RunningShift />);
  const props = hud.mock.lastCall![0];
  const detach = attach();
  const state = props.getState();
  props.onMemo({ ...state.incentives, speedBonus: 4 });
  play(40);
  props.onMemo({ ...state.incentives, damageFine: 1 });
  const tick = state.tick;
  const memos = structuredClone(state.memos);
  expect(tick).toBeGreaterThan(0);
  expect(memos.map(memo => memo.tick)).toEqual([0, tick]);

  // Leave, then come back after UTC midnight: Activity cleans up the effects and runs them again.
  detach();
  vi.setSystemTime(new Date("2026-12-12T00:05:00Z"));
  const detachAgain = attach();

  expect(props.getState()).toBe(state);
  expect(state).toMatchObject({ phase: "running", tick, seed: dailySeed(DAY) });
  expect(state.memos).toEqual(memos);
  expect(props.date).toBe(DAY);

  // The same shift resumes, and still files under the day and contest it began in.
  play(SHIFT_TICKS);
  expect(props.getState()).toBe(state);
  expect(state.phase).toBe("ended");
  await props.onSubmit("Ada");
  expect(submitFiling).toHaveBeenCalledExactlyOnceWith(contestFor(DEPOT, DAY), "Ada", state.memos, "guest", expect.any(Function));
  detachAgain();
});
