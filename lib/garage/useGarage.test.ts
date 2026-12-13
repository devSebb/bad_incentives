import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EMPTY, FACTORY, ROSTER, equip, robotKey, type Look, type RobotInfo } from ".";
import type { AccountState } from "../account/types";
import { useGarage, useLook } from "./useGarage";

// Subscribe as a mounted component would, without a DOM renderer. The stores, the client and its events are real.
const mounted = vi.hoisted(() => ({ stops: [] as (() => void)[] }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useMemo: (make: () => unknown) => make(),
  useSyncExternalStore: (subscribe: (notify: () => void) => () => void, getSnapshot: () => unknown) => {
    mounted.stops.push(subscribe(() => {}));
    return getSnapshot();
  },
}));

const pip = robotKey("depot", "Pip"), olive = robotKey("clean-city", "Olive");
const here: Look = { paint: "signal", pin: "none" }, theirs: Look = { paint: "founders", pin: "laurel" };
const OUT: AccountState = { available: true, email: null, guest: false, profile: null };
const ME: AccountState = {
  ...OUT, email: "crew@example.com",
  profile: { progress: { ...EMPTY, shifts: 7, looks: { [olive]: theirs } }, history: [], total: 7 },
};

let answer: AccountState;
let data: Map<string, string>;
const send = vi.fn<typeof fetch>(async () => Response.json(answer));
const Robot = ({ world, name }: RobotInfo) => useLook(world, name).paint;
const settled = () => new Promise<void>(resolve => setTimeout(resolve, 5));
const changedElsewhere = async (state: AccountState) => {
  answer = state;
  window.dispatchEvent(new Event("gd-account-change"));
  await settled();
};

beforeEach(async () => {
  data = new Map();
  answer = OUT;
  send.mockClear();
  vi.stubGlobal("fetch", send);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  vi.stubGlobal("window", Object.assign(new EventTarget(), {
    location: { origin: "http://localhost:3199" },
    navigator: { locks: { request: async (_key: string, run: () => unknown) => run() } },
    localStorage: { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) },
  }));
  await equip("depot", "Pip", here);
});
afterEach(() => {
  mounted.stops.splice(0).forEach(stop => stop());
  vi.unstubAllGlobals();
});

it("dresses both fleets from one request, from the account while it is signed in and from the browser otherwise", async () => {
  answer = ME;
  renderToStaticMarkup(createElement("div", null, ...ROSTER.map(robot => createElement(Robot, robot))));
  expect(mounted.stops).toHaveLength(ROSTER.length);
  expect(useLook("depot", "Pip")).toEqual(here); // no flash of factory while we ask
  await settled();
  expect(send).toHaveBeenCalledTimes(1);
  expect(useLook("clean-city", "Olive")).toEqual(theirs);
  expect(useLook("depot", "Pip")).toBe(FACTORY); // the browser's look never fills a gap in the account's
  await changedElsewhere(OUT);
  expect(useLook("clean-city", "Olive")).toBe(FACTORY);
  expect(useLook("depot", "Pip")).toEqual(here);
  expect(send).toHaveBeenCalledTimes(2);
});

it("opens neither record until it knows whose it is, then exactly one", async () => {
  answer = ME;
  expect(useGarage()).toMatchObject({ status: "loading", progress: EMPTY, account: { status: "checking" } });
  await settled();
  expect(useGarage()).toMatchObject({ status: "ready", progress: { shifts: 7, looks: { [olive]: theirs } }, account: { email: "crew@example.com" } });
  expect(useGarage().progress.looks).not.toHaveProperty(pip);
  await changedElsewhere(OUT);
  expect(useGarage()).toMatchObject({ status: "ready", progress: { shifts: 0, looks: { [pip]: here } }, account: { status: "browser", change: "signed-out" } });
  await changedElsewhere({ ...ME, profile: null });
  expect(useGarage()).toMatchObject({ status: "blocked", progress: EMPTY, account: { status: "account" } });
});

it("writes nothing from the account to the browser", async () => {
  const before = [...data];
  answer = ME;
  useGarage();
  await settled();
  await changedElsewhere(OUT);
  expect([...data]).toEqual(before);
});

it("leaves a hosted build on the browser's Garage without asking", async () => {
  Object.assign(window, { location: { origin: "https://goaldiggers.example" } });
  useGarage();
  expect(useGarage()).toMatchObject({ status: "ready", progress: { looks: { [pip]: here } }, account: { status: "browser", available: false } });
  expect(useLook("depot", "Pip")).toEqual(here);
  await settled();
  expect(send).not.toHaveBeenCalled();
});
