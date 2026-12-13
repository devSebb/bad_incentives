import type { EffectCallback } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import GameStage from "../../GameStage";
import type { HudProps } from "../../hud/Hud";
import { equip } from "../../../lib/garage";
import { dailySeed } from "../../../lib/sim";
import { DEPOT, contestFor } from "../../../lib/worlds/catalog";
import { pendingShiftWrites } from "./pending";

// Mount just the stage in game mode. Keep React's real refs and replay the same effects,
// as Activity does when hiding and showing a cached route. No DOM renderer or WebGL needed.
const effects = vi.hoisted(() => [] as EffectCallback[]);
const hud = vi.hoisted(() => vi.fn<(props: HudProps) => null>(() => null));
vi.mock("react", async original => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useState: (initial: unknown) => react.useState(initial === "attract" ? "game" : initial),
    useEffect: (setup: EffectCallback) => effects.push(setup),
  };
});
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/components/hud/Hud", () => ({ default: hud }));
vi.mock("@/components/hud/ForecastModel", () => import("../../hud/ForecastModel"));
vi.mock("@/components/hud/ForecastPanel", () => ({ ForecastPanel: () => null }));
vi.mock("@/components/hud/ForecastPanel.module.css", () => ({ default: {} }));
vi.mock("@/components/hud/hud.module.css", () => ({ default: {} }));
vi.mock("@/components/hud/player", () => ({ getPlayerId: () => undefined }));
vi.mock("@/components/landing/Depot", () => ({ default: () => null }));
vi.mock("@/components/world/Legend", () => ({ default: () => null }));
vi.mock("@/components/worlds/depot/filing", () => import("../../worlds/depot/filing"));
vi.mock("@/components/stepClock", () => import("../../stepClock"));
vi.mock("@/lib/sim", () => import("../../../lib/sim"));
vi.mock("@/lib/sim/types", () => import("../../../lib/sim/types"));
vi.mock("@/lib/worlds/catalog", () => import("../../../lib/worlds/catalog"));

function attach() {
  const cleanups = effects.map(setup => setup());
  return () => cleanups.forEach(cleanup => cleanup?.());
}

afterEach(() => {
  effects.length = 0;
  hud.mockClear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("restores the finished Depot board across a Garage visit, credits that shift once and rejects a stale replay response", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-11T23:59:59Z"));
  const data = new Map<string, string>();
  const setItem = vi.fn((key: string, value: string) => { data.set(key, value); });
  const localStorage = { getItem: (key: string) => data.get(key) ?? null, setItem };
  const request = vi.fn(async (_key: string, write: () => unknown) => write());
  vi.stubGlobal("window", { localStorage, navigator: { locks: { request } } });
  vi.stubGlobal("document", Object.assign(new EventTarget(), { documentElement: { style: { overflow: "" } } }));
  const send = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", send);
  let frame: FrameRequestCallback;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frame = callback; return 1; });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());

  renderToStaticMarkup(<GameStage renderLanding={() => null} />);
  const { getState, onRestart, onSubmit } = hud.mock.calls[0][0];
  const leave = attach();
  onRestart();
  for (let t = 0; t <= 400_000 && getState().phase === "running"; t += 250) frame!(t);
  await pendingShiftWrites();
  const closed = getState();
  expect(closed.phase).toBe("ended");
  expect(setItem).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  const contest = contestFor(DEPOT, "2026-12-11");
  const receipt = {
    ...contest, rank: 1, totalRuns: 1, percentile: 0, firstAttempt: true,
    profit: closed.ledger.profit, robotCredits: closed.stats.robotCredits, loopholes: closed.loopholes,
  };

  leave();
  vi.setSystemTime(new Date("2026-12-12T00:01:00Z"));
  const equipped = await equip("depot", closed.robots[0].name, { paint: "founders", pin: "none" });
  expect(equipped.status).toBe("saved");
  const hide = attach();
  frame!(0);
  frame!(250);
  expect(getState()).toBe(closed);
  expect(getState().phase).toBe("ended");
  expect(setItem).toHaveBeenCalledTimes(2); // completion + equip, no second completion
  expect(request).toHaveBeenCalledTimes(2);
  expect(send).not.toHaveBeenCalled();

  // A response from a prior visit must not be mistaken for a fresh submission after restoration.
  const interrupted = Promise.withResolvers<Response>();
  send.mockReturnValueOnce(interrupted.promise);
  const oldVisit = onSubmit("Crew");
  hide();
  const detach = attach();
  interrupted.resolve(Response.json(receipt));
  expect(await oldVisit).toEqual({ error: "That shift is no longer open." });
  expect(request).toHaveBeenCalledTimes(2);
  expect(getState()).toBe(closed);

  send.mockResolvedValueOnce(Response.json(receipt));
  expect(await onSubmit("Crew")).toEqual(receipt);
  await pendingShiftWrites();
  expect(JSON.parse(String(send.mock.calls[1][1]?.body))).toEqual({ ...contest, nickname: "Crew", memos: closed.memos });
  expect(setItem).toHaveBeenCalledTimes(3); // original completion's credit callback still works

  const delayed = Promise.withResolvers<Response>();
  send.mockReturnValueOnce(delayed.promise);
  const late = onSubmit("Crew");
  onRestart();
  delayed.resolve(Response.json(receipt));
  expect(await late).toEqual({ error: "That shift is no longer open." });
  expect(getState()).not.toBe(closed);
  expect(getState()).toMatchObject({ phase: "running", tick: 0, seed: dailySeed("2026-12-12") });
  expect(setItem).toHaveBeenCalledTimes(3);
  expect(request).toHaveBeenCalledTimes(3);
  detach();
});
