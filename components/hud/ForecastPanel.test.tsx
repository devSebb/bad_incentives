import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dailySeed, dayConditions, forecast } from "../../lib/sim";
import type { DayConditions } from "../../lib/sim/types";
import { BoardNotice } from "./BoardNotice";
import { HINT_WORDING, forecastLanes, openShift, type ForecastData } from "./ForecastModel";
import { ForecastPanel } from "./ForecastPanel";

const day = (rain: DayConditions["rain"]): DayConditions => ({
  title: rain ? "Wet Pavement" : "Clear Run", payrollRate: 0.35, electricityPrice: 0.04, fragileShare: 0.4,
  hillShare: 0.35, hillPremium: 1.2, rush: { start: 600, end: 825, intensity: 2.5 }, rain,
});
const facts = [
  "Today's forecast: Wet Pavement.",
  "Payroll is expected at $0.35 per robot credit paid out.",
  "About 40% of orders are expected to be fragile & 35% for the hill.",
  "Rush expected 11:40–12:40: orders arrive about 2.5× faster.",
  "Rain forecast 12:40–14:00.",
];
const dryFacts = ["Today's forecast: Clear Run.", "Rush expected 11:40–12:40: orders arrive about 2.5× faster.", "Dry: no rain forecast."];
const openingCopy = "Set your opening incentives. Free until the clock starts; each memo after costs $25.";
const opening = <>
  <p>{openingCopy}</p>
  <button>Open the depot ▶</button>
</>;
const renderData = (data: ForecastData) => renderToStaticMarkup(<ForecastPanel {...data}>{opening}</ForecastPanel>);
const render = (c: DayConditions, lines = facts) => renderData({ date: "2026-12-11", conditions: c, facts: lines });
const unescape = (html: string) => html.replace(/&#x27;/g, "'").replace(/&quot;/g, "\"").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const text = (html: string) => unescape(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
/** What a sighted player sees: the markup without its visually hidden text alternatives. */
const visible = (html: string) => text(html.replace(/<span class="[^"]*srOnly[^"]*">[^<]*<\/span>/g, ""));
const srOnly = (html: string) => text(html.match(/<span class="[^"]*srOnly[^"]*">(.*?)<\/span>/)?.[1] ?? "");
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Items of the list labelled by the heading with this text. */
function listUnder(html: string, heading: string) {
  const id = html.match(new RegExp(`<h3 id="([^"]+)"[^>]*>${escapeRe(heading)}</h3>`))?.[1] ?? "";
  expect(id, heading).not.toBe("");
  const list = html.match(new RegExp(`<ol[^>]*aria-labelledby="${escapeRe(id)}"[^>]*>(.*?)</ol>`))?.[1] ?? "";
  return [...list.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map(m => m[1]);
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("pre-shift forecast panel", () => {
  it("renders the engine's fact lines verbatim and in order, without the line restating the title", () => {
    const html = render(day({ start: 825, end: 1125 }));
    expect(listUnder(html, "Today&#x27;s facts").map(unescape)).toEqual(facts.slice(1));
    expect(count(visible(html), "Wet Pavement")).toBe(1);
  });

  it("is a section labelled by the day's title", () => {
    const html = render(day(null), dryFacts);
    const id = html.match(/<section[^>]*aria-labelledby="([^"]+)"/)?.[1] ?? "";
    expect(id).not.toBe("");
    expect(html).toMatch(new RegExp(`<h2 id="${escapeRe(id)}"[^>]*>Clear Run</h2>`));
  });

  it("gives every lane a text alternative with its times", () => {
    const wet = listUnder(render(day({ start: 825, end: 1125 })), "Shift windows");
    expect(wet.map(srOnly)).toEqual(["Rush 11:40–12:40", "Rain 12:40–14:00", "Board 10:00–11:00, 12:00–13:00"]);
    const dry = listUnder(render(day(null), dryFacts), "Shift windows");
    expect(dry.map(srOnly)).toEqual(["Rush 11:40–12:40", "No rain", "Board 10:00–11:00, 12:00–13:00"]);
  });

  it("names the rush and rain lanes without times and keeps the board's fixed hours labelled", () => {
    const lanes = listUnder(render(day({ start: 825, end: 1125 })), "Shift windows");
    expect(lanes.map(visible)).toEqual(["Rush", "Rain", "Board 10:00–11:00, 12:00–13:00"]);
  });

  it("shows each rush and rain time once, in the fact lines", () => {
    // The board lane keeps its fixed hours, which a rush can share (a 12:00–13:00 rush on 2026-12-31).
    const withoutBoard = (html: string) => visible(html.replace(/<li[^>]*data-lane="board".*?<\/li>/, ""));
    const copy = withoutBoard(render(day({ start: 825, end: 1125 })));
    expect(count(copy, "11:40–12:40")).toBe(1);
    expect(count(copy, "12:40–14:00")).toBe(1);
    for (const date of ["2026-12-11", "2026-12-12", "2026-12-31", "2027-01-01"]) {
      const { forecast: data } = openShift(date), [rush, rain] = forecastLanes(data.conditions), shown = withoutBoard(renderData(data));
      expect(count(shown, rush.segments[0].label), date).toBe(1);
      if (rain.segments.length) expect(count(shown, rain.segments[0].label), date).toBe(1);
    }
  });

  it("shows a dry day as an empty rain lane reading None, without repeating it", () => {
    const html = render(day(null), dryFacts);
    const rain = html.match(/<li[^>]*data-lane="rain"[^>]*>(.*?)<\/li>/)?.[1] ?? "";
    expect(visible(rain)).toBe("Rain None");
    expect(rain).not.toContain("<i");
    expect(visible(html)).not.toMatch(/dry day/i);
    expect(count(visible(html), "Dry")).toBe(1);
  });

  it("states that the forecast is the same for everyone on this UTC date, briefly and without hint wording", () => {
    for (const c of [day(null), day({ start: 825, end: 1125 })]) {
      const html = render(c), copy = text(html);
      expect(copy).toContain("Same for everyone on 2026-12-11 (UTC).");
      expect(html).toMatch(/<time datetime="2026-12-11">2026-12-11<\/time>/i);
      expect(copy).not.toMatch(/facts only|guidance/i);
      expect(copy).not.toMatch(HINT_WORDING);
    }
  });

  it("flags wording that would steer a player", () => {
    for (const hint of ["You should raise it", "Best policy", "We recommend", "Try a fine", "Consider speed", "Avoid the hill",
      "Prefer safety", "Favour hill runs", "Favor hill runs", "Optimal mix", "Worth it", "Tip:", "Hint:", "Advice:", "Optimise pay", "maximize profit"]) {
      expect(hint).toMatch(HINT_WORDING);
    }
    for (const copy of ["Same for everyone on 2026-12-11 (UTC).", openingCopy]) expect(copy).not.toMatch(HINT_WORDING);
  });

  it("renders the same markup whatever the wall clock or Math.random returns", () => {
    vi.useFakeTimers();
    const random = vi.spyOn(Math, "random");
    const inputs = [() => render(day({ start: 825, end: 1125 })), () => renderData(openShift("2026-12-11").forecast)];
    vi.setSystemTime(new Date("2026-12-11T08:00:00Z"));
    random.mockReturnValue(0.1);
    const first = inputs.map(f => f());
    vi.setSystemTime(new Date("2031-07-04T23:59:59Z"));
    random.mockReturnValue(0.9);
    expect([Date.now(), Math.random()]).toEqual([Date.parse("2031-07-04T23:59:59Z"), 0.9]);
    expect(inputs.map(f => f())).toEqual(first);
  });
});

describe("opening a shift", () => {
  it("starts the date's running shift and freezes its forecast from the sim's own conditions", () => {
    const date = "2026-12-11", seed = dailySeed(date), { sim, forecast: data } = openShift(date);
    expect(sim.phase).toBe("running");
    expect(data.conditions).toBe(sim.conditions);
    expect(data.conditions).toEqual(dayConditions(seed));
    expect(data.facts).toEqual(forecast(seed));
    expect(data.date).toBe(date);
  });
});

describe("board notice", () => {
  it("says the morning figure is a delivery count for the hour the forecast shows", () => {
    const html = renderToStaticMarkup(<BoardNotice target={{ morningStart: 9, morningEnd: 14, lunchStart: 24, required: 6 }} />);
    const morning = forecastLanes(day(null))[2].segments[0].label;
    expect(morning).toBe("10:00–11:00");
    expect(text(html)).toContain(`Morning hour (${morning}): 5 deliveries. Deliver 6 this hour.`);
    expect(text(html)).toContain("Need deliveries up 20% by 13:00.");
    expect(text(html)).toContain("From: The Board · 12:00");
    expect(text(renderToStaticMarkup(<BoardNotice target={{ morningStart: 9, morningEnd: 10, lunchStart: 24, required: 2 }} />)))
      .toContain("Morning hour (10:00–11:00): 1 delivery. Deliver 2 this hour.");
  });

  it("keeps the 13:00 result copy", () => {
    const html = renderToStaticMarkup(<BoardNotice target={{ morningStart: 9, morningEnd: 14, lunchStart: 24, lunchEnd: 30, required: 6, actual: 6, hit: true }} />);
    expect(text(html)).toContain("From: The Board · 13:00");
    expect(text(html)).toContain("6 deliveries / target 6.");
  });
});
