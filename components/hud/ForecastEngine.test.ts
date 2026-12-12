import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createSim, dailySeed, dayConditions, forecast } from "../../lib/sim";
import { SHIFT_TICKS } from "../../lib/sim/types";
import { DRY_TEXT, HINT_WORDING, forecastLanes, type Lane } from "./ForecastModel";
import { ForecastPanel } from "./ForecastPanel";

const dates = ["2026-12-11", "2026-12-12", "2026-12-31", "2027-01-01", "2027-02-28", "2027-06-30"];
const seeds = [...Array.from({ length: 200 }, (_, n) => n), ...dates.map(dailySeed)];
/** The times a lane's screen-reader text carries, e.g. "11:20–12:35" from "Rush 11:20–12:35". */
const times = (l: Lane) => l.text.slice(l.name.length + 1);

describe("engine-backed forecast", () => {
  it("states facts only, for every seed", () => {
    for (const seed of seeds) for (const line of forecast(seed)) expect(line, `seed ${seed}`).not.toMatch(HINT_WORDING);
  });

  it("keeps the rush and rain inside the contract", () => {
    for (const seed of seeds) {
      const { rush, rain } = dayConditions(seed), where = `seed ${seed}`;
      expect(rush.start, where).toBeGreaterThanOrEqual(525);
      expect(rush.start, where).toBeLessThanOrEqual(900);
      expect((rush.start - 525) % 75, where).toBe(0);
      expect(rush.end - rush.start, where).toBe(225);
      if (rain) {
        expect(rain.start, where).toBeGreaterThanOrEqual(0);
        expect(rain.start, where).toBeLessThan(rain.end);
        expect(rain.end, where).toBeLessThanOrEqual(SHIFT_TICKS);
      }
    }
  });

  it("is a pure function of the seed", () => {
    for (const seed of seeds.slice(0, 20)) {
      expect(dayConditions(seed)).toEqual(dayConditions(seed));
      expect(forecast(seed)).toEqual(forecast(seed));
    }
  });

  it("gives timeline lanes screen-reader times that match the fact lines", () => {
    for (const seed of seeds) {
      const c = dayConditions(seed), [rush, rain] = forecastLanes(c), text = forecast(seed).join("\n"), where = `seed ${seed}`;
      expect(times(rush), where).toMatch(/^\d\d:\d\d–\d\d:\d\d$/);
      expect(text, where).toContain(`Rush expected ${times(rush)}`);
      if (rain.segments.length) expect(text, where).toContain(`Rain forecast ${times(rain)}`);
      else {
        expect(c.rain, where).toBeNull();
        expect(rain.text, where).toBe(DRY_TEXT);
        expect(text, where).not.toContain("Rain forecast");
      }
    }
  });

  it("renders hint-free panels from engine data", () => {
    for (const seed of seeds) {
      const html = renderToStaticMarkup(createElement(ForecastPanel, { date: "2026-12-11", conditions: dayConditions(seed), facts: forecast(seed) }));
      expect(html.replace(/<[^>]+>/g, " "), `seed ${seed}`).not.toMatch(HINT_WORDING);
    }
  });

  it("gives a running shift the same conditions as the forecast", () => {
    for (const date of dates.slice(0, 3)) {
      const seed = dailySeed(date);
      expect(createSim(seed, "running").conditions).toEqual(dayConditions(seed));
    }
  });
});
