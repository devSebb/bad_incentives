import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseBoard, type Board, type BoardView } from "../../../lib/worlds/board";
import { CLEAN_CITY, DEPOT, contestFor } from "../../../lib/worlds/catalog";
import { LEVERS, MAX_NOTCH, SHIFT_TICKS } from "../../../lib/worlds/clean-city/types";
import { useWorldBoard } from "../../worlds-board/useWorldBoard";
import CityBoard, { CityBoardView, parseCityRow, rankingLabel, type CityRow } from "./CityBoard";

const mocked = vi.hoisted(() => ({
  view: undefined as BoardView<CityRow> | undefined,
  retry: vi.fn(),
}));

// The real hook runs unless a test sets `mocked.view`.
vi.mock("../../worlds-board/useWorldBoard", async importOriginal => {
  const actual = await importOriginal<typeof import("../../worlds-board/useWorldBoard")>();
  return {
    useWorldBoard: vi.fn((...args: Parameters<typeof actual.useWorldBoard>) =>
      mocked.view ? { state: mocked.view, retry: mocked.retry } : actual.useWorldBoard(...args)),
  };
});

afterEach(() => {
  mocked.view = undefined;
  mocked.retry.mockReset();
  vi.mocked(useWorldBoard).mockClear();
  vi.unstubAllGlobals();
});

const DATE = "2026-12-10";
const POLICY = { clearance: 2, disposal: 0, handoffFine: 3, energyFine: 1 };
const row = (id: string, score = 100, extra: Partial<CityRow> = {}): CityRow => ({
  id, nickname: `Ward ${id}`, score, clearances: 12, loopholes: [], created_at: "2026-12-10T09:30:00Z", ...extra,
});
const wire = (id: string, extra: Record<string, unknown> = {}) => ({
  id, nickname: `Ward ${id}`, profit: 640, robot_credits: 31, loopholes: ["curbPingPong"], created_at: "2026-12-10T09:30:00Z", ...extra,
});
const board = (extra: Partial<Board<CityRow>> = {}): Board<CityRow> => ({
  world: CLEAN_CITY.id, date: DATE, scenario: CLEAN_CITY.scenario, simVersion: CLEAN_CITY.simVersion,
  totalRuns: 3, top: [], shame: [], loopholes: [], ...extra,
});
const ready = (extra: Partial<Board<CityRow>> = {}): BoardView<CityRow> => ({ status: "ready", board: board(extra) });
const render = (view: BoardView<CityRow>, props: { date?: string; compact?: boolean; cacheBust?: boolean } = {}) => {
  mocked.view = view;
  return renderToStaticMarkup(<CityBoard {...props} />);
};
const ranks = (html: string) => [...html.matchAll(/<td data-label="Rank">#(\d+)<\/td>/g)].map(match => Number(match[1]));

type Props = { children?: ReactNode; onClick?: () => void };
function findButton(node: ReactNode, text: string): ReactElement<Props> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findButton(child, text);
      if (found) return found;
    }
    return undefined;
  }
  if (!isValidElement<Props>(node)) return undefined;
  if (node.type === "button" && node.props.children === text) return node;
  return findButton(node.props.children, text);
}

describe("CityBoard loading", () => {
  it("renders loading on the server for floating and frozen boards, without fetching", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const loading = renderToStaticMarkup(<CityBoardView state={{ status: "loading" }} />);
    expect(renderToStaticMarkup(<CityBoard />)).toBe(loading);
    expect(renderToStaticMarkup(<CityBoard date={DATE} compact />)).toBe(renderToStaticMarkup(<CityBoardView state={{ status: "loading" }} compact />));
    expect(loading).toContain("role=\"status\"");
    expect(loading).toContain("aria-busy=\"true\"");
    expect(loading).toContain("aria-label=\"Loading City board\"");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("asks useWorldBoard for the Clean City board on the given date, with cache bust off by default", () => {
    render({ status: "loading" }, { date: DATE });
    render({ status: "loading" });
    const hook = vi.mocked(useWorldBoard);
    expect(hook.mock.calls[0][0]).toBe(CLEAN_CITY);
    expect(hook.mock.calls[0][1].date).toBe(DATE);
    expect(hook.mock.calls[1][0]).toBe(CLEAN_CITY);
    expect(hook.mock.calls[1][1].date).toBeUndefined();
    for (const [, options] of hook.mock.calls) {
      expect(options.parseRow).toBe(parseCityRow);
      expect([undefined, false]).toContain(options.cacheBust);
    }
  });

  it("passes cacheBust through to useWorldBoard when asked", () => {
    render({ status: "loading" }, { date: DATE, cacheBust: true });
    expect(vi.mocked(useWorldBoard)).toHaveBeenCalledWith(CLEAN_CITY, { date: DATE, parseRow: parseCityRow, cacheBust: true });
  });

  it("shows the offline copy with a Retry button wired to retry", () => {
    const html = render({ status: "error" });
    expect(html).toContain("role=\"status\"");
    expect(html).toContain("City rankings couldn’t load. You can still play.");
    expect(html).toMatch(/<button type="button"[^>]*>Retry<\/button>/);
    expect(html).not.toMatch(/saved|filed/i);

    // No DOM testing library: invoke the handler from the element tree instead of a click.
    mocked.view = { status: "error" };
    const element = CityBoard({}) as ReactElement<Parameters<typeof CityBoardView>[0]>;
    expect(element.props.onRetry).toBe(mocked.retry);
    findButton(CityBoardView(element.props), "Retry")?.props.onClick?.();
    expect(mocked.retry).toHaveBeenCalledTimes(1);
  });
});

describe("CityBoard ready", () => {
  it("states plainly when nobody has filed a shift for the day", () => {
    const html = render(ready({ totalRuns: 0 }));
    expect(html).toContain("No shifts filed for this day yet.");
    expect(html).not.toMatch(/be the first/i);
    expect(html).not.toContain("<table");
  });

  it("shares a rank between equal scores (1, 1, 3)", () => {
    const html = render(ready({ top: [row("a", 50), row("b", 50), row("c", 40)] }));
    expect(ranks(html)).toEqual([1, 1, 3]);
  });

  it("shows the explicit UTC date, the total and the column headers", () => {
    const html = render(ready({ totalRuns: 1234, top: [row("a")] }));
    expect(html).toContain(`<time dateTime="${DATE}">${DATE} UTC</time>`);
    expect(html).toContain("1,234 shifts filed");
    expect(html).toContain("<h3");
    expect(html).toContain(`aria-label="${rankingLabel(false)}"`);
    expect(rankingLabel(false)).toBe("Best shifts by City score");
    expect(rankingLabel(true)).toBe("First filed shifts by City score");
    expect(html.match(/<th scope="col"[^>]*>([^<]+)<\/th>/g)?.map(th => th.replace(/<[^>]+>/g, ""))).toEqual(["Rank", "City", "Policy", "City score", "Ward clearances"]);
    expect(html).toContain("<th scope=\"row\"");
  });

  it("formats scores with commas and a real minus sign, and counts only known cases", () => {
    const html = render(ready({
      policiesHidden: false,
      top: [
        row("a", 1234567, { clearances: 4321, loopholes: ["curbPingPong", "made-up", "verifiedBinRun", "curbPingPong"] }),
        row("b", -1250),
      ],
    }));
    expect(html).toContain(">1,234,567<");
    expect(html).toContain(">4,321<");
    expect(html).toContain(">\u22121,250<");
    expect(html).toContain("aria-label=\"2 of 4 cases found\"");
    expect(html).toContain("0 of 4 cases");
  });

  it("shows ten rows, or five when compact", () => {
    const top = Array.from({ length: 12 }, (_, i) => row(String(i), 1000 - i));
    expect(ranks(render(ready({ totalRuns: 12, top })))).toHaveLength(10);
    expect(ranks(render(ready({ totalRuns: 12, top }), { compact: true }))).toEqual([1, 2, 3, 4, 5]);
  });

  it("hides every policy while submissions are open or visibility is unknown", () => {
    const memos = [{ tick: 40, incentives: POLICY }];
    for (const policiesHidden of [true, undefined]) {
      const html = render(ready({ policiesHidden, top: [row("a"), row("b", 90, { memos })] }));
      expect(html).toContain("Policies stay hidden until submissions close.");
      expect(html.match(/aria-label="Policy hidden"/g)).toHaveLength(2);
      for (const text of [...LEVERS.map(lever => lever.label), "Final policy", "No policy recorded", `of ${MAX_NOTCH}`, "style=", "height:", "width:"]) {
        expect(html, `${policiesHidden}: ${text}`).not.toContain(text);
      }
    }
  });

  it("shows the final policy with lever labels once the board is closed", () => {
    const html = render(ready({ policiesHidden: false, top: [row("a", 100, { memos: [{ tick: 40, incentives: POLICY }] }), row("b", 90)] }));
    expect(html).toContain("aria-label=\"Final policy: Clearance pay 2 of 5, Disposal bonus 0 of 5, Handoff fine 3 of 5, Energy fine 1 of 5\"");
    for (const { label } of LEVERS) expect(html).toContain(`>${label}<`);
    expect(html).toContain("width:40%");
    expect(html).toContain("width:60%");
    expect(html.match(/aria-label="No policy recorded"/g)).toHaveLength(1);
    expect(html).not.toContain("Policy hidden");
    expect(html).not.toContain("Policies stay hidden");
  });

  it("shows No policy recorded for a closed board whose memo is out of range", () => {
    const body = {
      world: CLEAN_CITY.id, date: DATE, scenario: CLEAN_CITY.scenario, simVersion: CLEAN_CITY.simVersion,
      totalRuns: 2, policiesHidden: false, shame: [], loopholes: [],
      top: [
        wire("late", { memos: [{ tick: SHIFT_TICKS, incentives: POLICY }] }),
        wire("loud", { profit: 500, memos: [{ tick: 40, incentives: { ...POLICY, handoffFine: MAX_NOTCH + 1 } }] }),
      ],
    };
    const parsed = parseBoard(body, contestFor(CLEAN_CITY, DATE), parseCityRow);
    expect(parsed.top.map(r => r.memos)).toEqual([undefined, undefined]);
    // A view handed an invalid memo directly still refuses to show it.
    const injected = row("raw", 10, { memos: [{ tick: SHIFT_TICKS, incentives: POLICY }] });
    const html = render({ status: "ready", board: { ...parsed, top: [...parsed.top, injected] } });
    expect(html.match(/aria-label="No policy recorded"/g)).toHaveLength(3);
    expect(html).not.toContain("Final policy");
    expect(html).not.toContain("Clearance pay");
  });

  it("offers a First filed tab only when the board has firstTry", () => {
    const html = render(ready({ top: [row("a")], firstTry: [row("a")] }));
    expect(html).toContain("role=\"group\" aria-label=\"Ranked shifts\"");
    expect(html).toMatch(/<button type="button"[^>]*aria-pressed="true"[^>]*>Best shifts<\/button>/);
    expect(html).toMatch(/<button type="button"[^>]*aria-pressed="false"[^>]*>First filed<\/button>/);
    expect(render(ready({ top: [row("a")] }))).not.toContain("Ranked shifts");
  });

  it("never prints a dollar sign", () => {
    const outputs = [
      renderToStaticMarkup(<CityBoardView state={{ status: "loading" }} />),
      render({ status: "error" }),
      render(ready({ totalRuns: 0 })),
      render(ready({ policiesHidden: false, top: [row("a", -1250, { memos: [{ tick: 0, incentives: POLICY }] }), row("b", 9000)], firstTry: [] })),
      render(ready({ policiesHidden: true, top: [row("a", 40)] }), { compact: true }),
    ];
    for (const html of outputs) expect(html).not.toContain("$");
  });
});

describe("the board version", () => {
  const body = (patch: Record<string, unknown> = {}) => ({
    world: CLEAN_CITY.id, date: DATE, scenario: CLEAN_CITY.scenario, simVersion: 3,
    totalRuns: 1, shame: [], loopholes: [], top: [wire("a")], ...patch,
  });
  const read = (value: unknown) => parseBoard(value, contestFor(CLEAN_CITY, DATE), parseCityRow);

  it("accepts a version 3 City board", () => {
    expect(CLEAN_CITY.simVersion).toBe(3);
    expect(read(body()).top.map(r => r.id)).toEqual(["a"]);
  });

  it.each([1, 2, 4])("refuses a board on version %i", simVersion => {
    expect(() => read(body({ simVersion }))).toThrow("Invalid board simVersion");
  });

  it("refuses the Depot's board although it shares version 3", () => {
    expect(DEPOT.simVersion).toBe(3);
    expect(() => read(body({ world: DEPOT.id }))).toThrow("Invalid board world");
  });
});

describe("parseCityRow", () => {
  it("rejects rows with a bad required field", () => {
    const good = wire("a");
    expect(parseCityRow(good)).toBeDefined();
    const noId = Object.fromEntries(Object.entries(good).filter(([key]) => key !== "id"));
    for (const bad of [
      null, [], "row", noId, { ...good, id: 1 }, { ...good, nickname: undefined }, { ...good, created_at: 0 },
      { ...good, profit: 640.5 }, { ...good, profit: "640" }, { ...good, profit: NaN }, { ...good, profit: Number.MAX_SAFE_INTEGER + 1 },
      { ...good, robot_credits: "31" }, { ...good, robot_credits: -1 }, { ...good, robot_credits: 1.5 },
      { ...good, loopholes: "curbPingPong" }, { ...good, loopholes: [1] }, { ...good, loopholes: undefined },
    ]) expect(parseCityRow(bad), JSON.stringify(bad)).toBeUndefined();
  });

  it("maps wire fields, strips unknown keys and keeps valid memos", () => {
    const memos = [{ tick: 0, incentives: POLICY }, { tick: SHIFT_TICKS - 1, incentives: { ...POLICY, energyFine: MAX_NOTCH } }];
    const input = wire("a", { profit: -20, ip_hash: "secret", player_id: "p", memos });
    const parsed = parseCityRow(input);
    expect(parsed).toStrictEqual({
      id: "a", nickname: "Ward a", score: -20, clearances: 31, loopholes: ["curbPingPong"], memos, created_at: "2026-12-10T09:30:00Z",
    });
    expect(parsed?.memos).not.toBe(memos);
    expect(parseCityRow(wire("b"))).toStrictEqual({
      id: "b", nickname: "Ward b", score: 640, clearances: 31, loopholes: ["curbPingPong"], created_at: "2026-12-10T09:30:00Z",
    });
  });

  it("drops invalid memos and keeps the row", () => {
    const missingLever = Object.fromEntries(Object.entries(POLICY).filter(([key]) => key !== "energyFine"));
    for (const memos of [
      {}, null, "memo", [null], [{ tick: 40 }],
      [{ tick: SHIFT_TICKS, incentives: POLICY }], [{ tick: -1, incentives: POLICY }], [{ tick: 1.5, incentives: POLICY }], [{ tick: "40", incentives: POLICY }],
      [{ tick: 0, incentives: { ...POLICY, clearance: MAX_NOTCH + 1 } }], [{ tick: 0, incentives: { ...POLICY, disposal: -1 } }],
      [{ tick: 0, incentives: { ...POLICY, handoffFine: 2.5 } }], [{ tick: 0, incentives: { ...POLICY, energyFine: "1" } }],
      [{ tick: 0, incentives: missingLever }], [{ tick: 0, incentives: { ...POLICY, bribe: 1 } }], [{ tick: 0, incentives: [] }],
      [{ tick: 0, incentives: POLICY }, { tick: 40, incentives: {} }],
    ]) {
      const parsed = parseCityRow(wire("a", { memos }));
      expect(parsed, JSON.stringify(memos)).toBeDefined();
      expect(parsed && "memos" in parsed, JSON.stringify(memos)).toBe(false);
      expect(parsed?.score).toBe(640);
    }
  });
});
