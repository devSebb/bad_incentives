import { random } from "./core";
import { SHIFT_TICKS, type DayConditions } from "./types";

export function clockLabel(tick: number): string {
  const shiftTick = tick > SHIFT_TICKS ? 1 + (tick - 1) % SHIFT_TICKS : Math.max(0, tick);
  const mins = 9 * 60 + Math.floor(480 * shiftTick / SHIFT_TICKS);
  return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
}

/** The fixed v2 rules. A shift run with these reproduces the v2 engine exactly. */
export const V2_CONDITIONS: DayConditions = {
  title: "Launch rules (v2)",
  payrollRate: 0.35, electricityPrice: 0.04, fragileShare: 0.4, hillShare: 0.35, hillPremium: 1,
  rush: { start: 675, end: 900, intensity: 3 },
  rain: { start: 1240, end: 1500 },
};

/**
 * The day's conditions, from a stream of their own: same mixer as the engine, separate state, so
 * drawing them never moves the engine's `rngState` or `orderRng`.
 *
 * Draw order is part of the v3 rules. Always ten draws, in this order, used or not:
 *   1 payrollRate   2 electricityPrice   3 fragileShare   4 hillShare   5 hillPremium
 *   6 rush.start    7 rush.intensity     8 dry day?       9 rain.start  10 rain length
 * Reordering, adding or removing a draw changes every day's conditions and needs a new SIM_VERSION.
 */
export function dayConditions(seed: number): DayConditions {
  const stream = { rngState: (seed ^ 0x27d4eb2f) >>> 0, orderRng: 0 };
  const int = (min: number, max: number) => min + Math.floor(random(stream) * (max - min + 1));
  const payrollRate = int(30, 40) / 100, electricityPrice = int(3, 5) / 100;
  const fragileShare = int(30, 50) / 100, hillShare = int(25, 45) / 100, hillPremium = int(10, 14) / 10;
  const start = int(7, 12) * 75; // 20 game minutes per step, 11:20 to 13:00
  const rush = { start, end: start + 225, intensity: int(4, 6) / 2 };
  const dry = int(0, 2) === 0, rainStart = int(12, 16) * 75, rainEnd = rainStart + int(2, 3) * 75;
  const rain = dry ? null : { start: rainStart, end: rainEnd };
  const title = rush.intensity === 3 ? "Triple Rush" : hillPremium >= 1.4 ? "Hilltop Premium"
    : fragileShare >= 0.45 ? "Fragile Freight" : electricityPrice >= 0.05 ? "Peak Tariff"
    : rain ? "Wet Pavement" : "Clear Run";
  return { title, payrollRate, electricityPrice, fragileShare, hillShare, hillPremium, rush, rain };
}

/** The day's conditions as facts for the pre-shift briefing. It never suggests a policy. */
export function forecast(seed: number): string[] {
  const c = dayConditions(seed), percent = (share: number) => Math.round(share * 100);
  return [
    `Today's forecast: ${c.title}.`,
    `Payroll is expected at $${c.payrollRate.toFixed(2)} per robot credit paid out.`,
    `Power is expected at $${c.electricityPrice.toFixed(2)} per unit of battery used.`,
    `About ${percent(c.fragileShare)}% of orders are expected to be fragile.`,
    `About ${percent(c.hillShare)}% of orders are expected for the hill district, at ${c.hillPremium.toFixed(1)}× standard value.`,
    `Rush expected ${clockLabel(c.rush.start)}–${clockLabel(c.rush.end)}: orders arrive about ${c.rush.intensity}× faster.`,
    c.rain ? `Rain forecast ${clockLabel(c.rain.start)}–${clockLabel(c.rain.end)}.` : "Dry: no rain forecast.",
  ];
}
