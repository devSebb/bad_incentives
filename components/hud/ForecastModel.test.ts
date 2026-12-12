import { describe, expect, it } from "vitest";
import { clockLabel, dailySeed, forecast } from "../../lib/sim";
import { BOARD_WINDOWS } from "./boardTarget";
import {
  CAPTION_ROOM, DRY_DETAIL, DRY_TEXT, HOURS, factsWithoutTitle, forecastLanes, openShift, overlaps, segment, spanLabel, toPercent, trackBands,
  type Band, type Schedule,
} from "./ForecastModel";

const day = (rush: [number, number], rain: [number, number] | null): Schedule => ({
  rush: { start: rush[0], end: rush[1], intensity: 3 },
  rain: rain && { start: rain[0], end: rain[1] },
});
const captionRoom = (b: Band) => b.align === "start"
  ? { start: b.left, end: b.left + CAPTION_ROOM } : { start: b.left + b.width - CAPTION_ROOM, end: b.left + b.width };
const dates = ["2026-12-11", "2026-12-12", "2026-12-31", "2027-01-01", "2027-02-28", "2027-06-30"];

describe("forecast lanes", () => {
  it("keeps overlapping rush and rain in separate, labelled lanes positioned in percent of the shift", () => {
    const lanes = forecastLanes(day([750, 975], [825, 1125]));
    expect(lanes.map(l => l.id)).toEqual(["rush", "rain", "board"]);
    const [rush, rain] = lanes;
    expect(rush.segments).toHaveLength(1);
    expect(rain.segments).toHaveLength(1);
    expect(rush.segments[0]).toMatchObject({ start: 750, end: 975, left: toPercent(750), width: 12.5 });
    expect(rush.segments[0].left).toBeCloseTo(750 / 1800 * 100, 3);
    expect(rain.segments[0].left).toBeCloseTo(825 / 1800 * 100, 3);
    expect(rain.segments[0].width).toBeCloseTo(300 / 1800 * 100, 3);
  });

  it("shows no rush or rain times on the track and keeps them in the screen-reader text", () => {
    const [rush, rain] = forecastLanes(day([750, 975], [825, 1125]));
    expect([rush.detail, rain.detail]).toEqual(["", ""]);
    expect(rush.text).toBe("Rush 12:20–13:20");
    expect(rain.text).toBe("Rain 12:40–14:00");
  });

  it("shows a dry day as an empty rain lane without drawing a segment", () => {
    const rain = forecastLanes(day([525, 750], null))[1];
    expect(rain).toMatchObject({ id: "rain", name: "Rain", segments: [], detail: DRY_DETAIL, text: DRY_TEXT });
    expect([DRY_DETAIL, DRY_TEXT]).toEqual(["None", "No rain"]);
    expect(rain.detail).not.toMatch(/dry/i);
  });

  it("does not treat touching windows as overlapping", () => {
    expect(overlaps({ start: 525, end: 750 }, { start: 750, end: 900 })).toBe(false);
    expect(overlaps({ start: 750, end: 900 }, { start: 525, end: 750 })).toBe(false);
    expect(overlaps({ start: 525, end: 750 }, { start: 749, end: 900 })).toBe(true);
    expect(trackBands(day([525, 750], [750, 900])).map(b => b.row)).toEqual([undefined, undefined]);
  });

  it("clamps windows to 0..1800 and drops windows outside the shift", () => {
    expect(segment({ start: -50, end: 1900 })).toMatchObject({ start: 0, end: 1800, left: 0, width: 100, label: "09:00–17:00" });
    expect(segment({ start: 1800, end: 1900 })).toBeNull();
    expect(segment({ start: -100, end: 0 })).toBeNull();
    expect(forecastLanes(day([525, 750], [1900, 2000]))[1]).toMatchObject({ segments: [], detail: DRY_DETAIL, text: DRY_TEXT });
  });

  it("draws and labels the board's measured hours, 10:00–11:00 and 12:00–13:00, from boardTarget", () => {
    const board = forecastLanes(day([900, 1125], null))[2];
    expect(BOARD_WINDOWS).toEqual({ morning: { start: 225, end: 450 }, lunch: { start: 675, end: 900 } });
    expect(board.segments.map(({ start, end, label }) => ({ start, end, label }))).toEqual([
      { start: 225, end: 450, label: "10:00–11:00" },
      { start: 675, end: 900, label: "12:00–13:00" },
    ]);
    expect(board.segments.map(s => [s.left, s.width])).toEqual([[12.5, 12.5], [37.5, 12.5]]);
    expect(board.detail).toBe("10:00–11:00, 12:00–13:00");
    expect(board.text).toBe("Board 10:00–11:00, 12:00–13:00");
  });

  it("rounds every label with clockLabel", () => {
    expect(HOURS).toEqual(["09:00", "11:00", "13:00", "15:00", "17:00"]);
    expect(spanLabel({ start: 1240, end: 1500 })).toBe(`${clockLabel(1240)}–${clockLabel(1500)}`);
    expect(spanLabel({ start: 1240, end: 1500 })).toBe("14:30–15:40");
    expect(spanLabel({ start: 4, end: 1101 })).toBe(`${clockLabel(4)}–${clockLabel(1101)}`);
    for (let start = 525; start <= 900; start += 75) {
      expect(forecastLanes(day([start, start + 225], null))[0].text).toBe(`Rush ${clockLabel(start)}–${clockLabel(start + 225)}`);
    }
  });
});

describe("fact lines without the title", () => {
  it("drops the engine line that restates the title and keeps the rest in order", () => {
    for (const date of dates) {
      const { forecast: data } = openShift(date), { title } = data.conditions;
      expect(data.facts[0], date).toContain(title);
      for (const line of data.facts.slice(1)) expect(line, date).not.toContain(title);
      expect(factsWithoutTitle(data.facts, title), date).toEqual(data.facts.slice(1));
    }
  });

  it("removes every line containing the title and leaves the input untouched", () => {
    const facts = ["Today's forecast: Clear Run.", "Payroll is expected at $0.35.", "Clear Run again."];
    expect(factsWithoutTitle(facts, "Clear Run")).toEqual(["Payroll is expected at $0.35."]);
    expect(facts).toHaveLength(3);
    expect(factsWithoutTitle(facts, "")).toEqual(facts);
  });
});

describe("opening a shift", () => {
  it("creates a fresh running sim at 09:00 for the date's seed on every call", () => {
    const a = openShift("2026-12-11"), b = openShift("2026-12-11");
    expect(a.sim).not.toBe(b.sim);
    expect(a.sim).toMatchObject({ seed: dailySeed("2026-12-11"), phase: "running", tick: 0 });
    expect(a.forecast).toEqual(b.forecast);
    expect(a.forecast.facts).toEqual(forecast(dailySeed("2026-12-11")));
  });

  it("gives different dates their own seed and forecast", () => {
    const shifts = dates.map(openShift);
    expect(new Set(shifts.map(s => s.sim.seed)).size).toBe(dates.length);
    expect(shifts.map(s => s.forecast.date)).toEqual(dates);
  });
});

describe("in-shift track bands", () => {
  it("splits the track and separates captions when rush and rain overlap", () => {
    const [rush, rain] = trackBands(day([750, 975], [825, 1125]));
    expect([rush.id, rain.id]).toEqual(["rush", "rain"]);
    expect([rush.row, rain.row]).toEqual([0, 1]);
    expect([rush.caption, rain.caption]).toEqual(["Rush", "Rain"]);
    expect(overlaps(captionRoom(rush), captionRoom(rain))).toBe(false);
  });

  it("names both windows in one caption when a short window sits inside the other", () => {
    const bands = trackBands(day([525, 750], [530, 560]));
    expect(bands.map(b => b.caption)).toEqual(["Rush + Rain", null]);
    expect(bands.map(b => b.row)).toEqual([0, 1]);
  });

  it("omits rain on a dry day and keeps captions inside the track", () => {
    expect(trackBands(day([900, 1125], null)).map(b => b.id)).toEqual(["rush"]);
    const [late] = trackBands(day([525, 750], [1750, 1800])).filter(b => b.id === "rain");
    expect(late.align).toBe("end");
    expect(captionRoom(late).end).toBeLessThanOrEqual(100);
  });
});
