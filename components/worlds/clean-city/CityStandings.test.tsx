import { isValidElement, useId, useState, type EffectCallback, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLEAN_CITY, boardUrl, contestFor, contestKey } from "../../../lib/worlds/catalog";
import { citySeed, replayCity } from "../../../lib/worlds/clean-city/sim";
import { DEFAULT_POLICY, SHIFT_TICKS } from "../../../lib/worlds/clean-city/types";
import { formatInteger } from "./CityBoard";
import CityStandings, { CityStandingsView } from "./CityStandings";
import { BEST_KEY, recordPersonalBest } from "./personalBest";
import CityShift from "./shift/CityShift";
import { CASEBOOK_KEY } from "./shift/controller";

// Node has no DOM renderer. Read the client snapshots, and run the real subscriptions and effects
// by hand after rendering. Neither the controller nor the public board loader is mocked.
const effects = vi.hoisted(() => [] as EffectCallback[]);
const changed = vi.hoisted(() => vi.fn());
vi.mock("react", async importOriginal => {
  const react = await importOriginal<typeof import("react")>();
  return {
    ...react,
    useId: vi.fn(react.useId),
    useState: vi.fn(react.useState),
    useEffect: (effect: EffectCallback) => effects.push(effect),
    useSyncExternalStore: (subscribe: (notify: () => void) => () => void, snapshot: () => unknown) => {
      effects.push(() => subscribe(changed));
      return snapshot();
    },
  };
});
vi.mock("./street/CityMap", () => ({ default: () => null }));

function attach() {
  const cleanups = effects.map(effect => effect());
  return () => cleanups.forEach(cleanup => cleanup?.());
}

const contest = contestFor(CLEAN_CITY, "2026-12-12");
const shift = { score: 1234, handoffs: 1, binned: 25 };
const values = new Map<string, string>();
const setItem = vi.fn((key: string, text: string) => { values.set(key, text); });
const fetchSpy = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-12T23:59:59.999Z"));
  const localStorage = { getItem: (key: string) => values.get(key) ?? null, setItem };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage }));
  vi.stubGlobal("fetch", fetchSpy.mockResolvedValue(new Response(null, { status: 503 })));
});

afterEach(() => {
  effects.length = 0;
  values.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the local City board", () => {
  it("follows UTC midnight on the landing, keeping a closed shift on its own contest", () => {
    recordPersonalBest(contest, shift);
    const first = CityStandings({});
    const html = renderToStaticMarkup(first);
    expect(html).toContain("2026-12-12 UTC");
    expect(html).toContain("Your best City score");
    expect(html).toContain(">1,234<");
    expect(html).toContain("1 handoff · 25 binned");
    expect(html).toContain("Saved in this browser only, not in the public rankings.");
    expect(html).not.toMatch(/<table|#1|Loading City board|offline/);
    const detach = attach();
    vi.advanceTimersByTime(1);
    expect(changed).toHaveBeenCalled();
    const next = CityStandings({});
    expect(first?.key).toBe(contestKey(contest));
    expect(next?.key).not.toBe(first?.key); // also resets the public disclosure
    expect(renderToStaticMarkup(next)).toContain("2026-12-13 UTC");
    expect(renderToStaticMarkup(next)).not.toContain("1,234");
    const result = renderToStaticMarkup(<CityStandings contest={contest} shift={{ ...shift, score: 1200 }} />);
    expect(result).toContain("2026-12-12 UTC");
    expect(result).toContain("This shift came in 34 below it.");
    expect(fetchSpy).not.toHaveBeenCalled();
    detach();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not offer today's board under a frozen contest with archived rules", () => {
    const archived = { ...contest, simVersion: 2 };
    values.set(BEST_KEY, JSON.stringify([{ ...shift, contest: contestKey(archived) }]));
    expect(renderToStaticMarkup(<CityStandings contest={archived} shift={shift} />)).toBe("");
    expect(renderToStaticMarkup(<CityStandings />)).not.toContain("1,234");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("refreshes on storage and pageshow, and releases both listeners on unmount", () => {
    const html = () => renderToStaticMarkup(<CityStandings />);
    expect(html()).toContain("Finish a shift");
    const detach = attach();
    recordPersonalBest(contest, shift);
    window.dispatchEvent(new Event("storage"));
    expect(html()).toContain("1,234");
    values.set(BEST_KEY, "{");
    window.dispatchEvent(new Event("pageshow"));
    expect(html()).toContain("can’t be read");
    detach();
    window.dispatchEvent(new Event("storage"));
    window.dispatchEvent(new Event("pageshow"));
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it("never reports a blocked or silently dropped save as a personal best", () => {
    recordPersonalBest(contest, shift);
    const better = { ...shift, score: 1500 };
    setItem.mockImplementationOnce(() => {});
    recordPersonalBest(contest, better);
    const result = () => renderToStaticMarkup(<CityStandings contest={contest} shift={better} />);
    expect(result()).toContain("couldn’t save");
    expect(result()).not.toMatch(/1,234|1,500|reached it/);
    Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } });
    expect(renderToStaticMarkup(<CityStandings />)).toContain("blocking site storage");
    expect(result()).toContain("couldn’t save");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("makes only a City GET after pressing Public rankings, and aborts it on close", () => {
    const props = { contest, shift, saved: { status: "ready" as const, best: shift } };
    const toggle = vi.fn();
    // Call the button's handler from the host tree, supplying just the disclosure's two hooks.
    function panel(open: boolean) {
      vi.mocked(useState).mockReturnValueOnce([open, toggle]);
      vi.mocked(useId).mockReturnValueOnce("board-panel");
      return CityStandingsView(props);
    }
    function press(node: ReactNode): void {
      if (Array.isArray(node)) return node.forEach(press);
      if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node)) return;
      if (node.type === "button") node.props.onClick?.();
      else press(node.props.children);
    }
    const closed = panel(false);
    const html = renderToStaticMarkup(closed);
    expect(html).toContain('aria-expanded="false" aria-controls="board-panel"');
    expect(html).toContain("This shift reached it.");
    expect(html).not.toContain("Loading City board");
    attach()();
    expect(fetchSpy).not.toHaveBeenCalled();
    press(closed);
    expect(toggle).toHaveBeenCalledWith(true);
    const opened = panel(true);
    const expanded = renderToStaticMarkup(opened);
    expect(expanded).toContain('aria-expanded="true"');
    expect(expanded).toContain("Loading City board");
    const detach = attach();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, options] = fetchSpy.mock.calls[0];
    expect(url).toBe(boardUrl(contest));
    expect(options?.method ?? "GET").toBe("GET");
    expect(options?.body).toBeUndefined();
    expect(options?.signal?.aborted).toBe(false);
    press(opened);
    expect(toggle).toHaveBeenLastCalledWith(false);
    detach();
    expect(options?.signal?.aborted).toBe(true);
    expect(setItem).not.toHaveBeenCalled();
  });

  it("saves only at 17:00, even after effect reattachment, and shows the v3 replay on return", () => {
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frame = callback; return 1; });
    vi.stubGlobal("cancelAnimationFrame", () => { frame = undefined; });
    renderToStaticMarkup(<CityShift date={contest.date} onRestart={vi.fn()} onExit={vi.fn()} />);
    attach()(); // Strict Mode setup, cleanup and setup again
    const detach = attach();
    expect(setItem).not.toHaveBeenCalled();
    window.dispatchEvent(Object.assign(new Event("keydown"), { key: " " }));
    for (let tick = 0; tick < SHIFT_TICKS; tick++) frame!(tick * 125);
    expect(setItem).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1); // shift spans midnight
    frame!(SHIFT_TICKS * 125);
    detach();
    const { score, stats } = replayCity(citySeed(contest.date), [{ tick: 0, incentives: DEFAULT_POLICY }]);
    const result = { score, handoffs: stats.handoffs, binned: stats.disposed };
    expect(JSON.parse(values.get(BEST_KEY)!)).toEqual([{ contest: contestKey(contest), ...result }]);
    expect(setItem.mock.calls.filter(([key]) => key !== CASEBOOK_KEY).map(([key]) => key)).toEqual([BEST_KEY]);
    expect(renderToStaticMarkup(<CityStandings contest={contest} shift={result} />)).toContain("This shift reached it.");
    expect(renderToStaticMarkup(<CityStandings />)).not.toContain("Your best City score");
    vi.setSystemTime(new Date(`${contest.date}T14:00:00Z`));
    expect(renderToStaticMarkup(<CityStandings />)).toContain(`>${formatInteger(score)}<`);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
