import { clockLabel, createSim, dailySeed, forecast } from "../../lib/sim";
import { SHIFT_TICKS, type DayConditions, type SimState } from "../../lib/sim/types";
import { BOARD_WINDOWS } from "./boardTarget";

/** Built once per shift from the frozen daily seed; the panel only renders it. */
export interface ForecastData {
  date: string;
  conditions: DayConditions;
  facts: string[];
}

/** The scored shift for a UTC date and its forecast, frozen together. The forecast shows the sim's own conditions. */
export function openShift(date: string): { sim: SimState; forecast: ForecastData } {
  const seed = dailySeed(date), sim = createSim(seed, "running");
  return { sim, forecast: { date, conditions: sim.conditions, facts: forecast(seed) } };
}

/** The panel's heading is the title, so fact lines that restate it are dropped. */
export const factsWithoutTitle = (facts: string[], title: string) => title ? facts.filter(f => !f.includes(title)) : facts;

/** A half-open span of shift ticks, [start, end). */
export interface Span {
  start: number;
  end: number;
}
/** A span clamped to the shift, with its track position in percent of SHIFT_TICKS. */
export interface Segment extends Span {
  left: number;
  width: number;
  label: string;
}
export type LaneId = "rush" | "rain" | "board";
export interface Lane {
  id: LaneId;
  name: string;
  segments: Segment[];
  /** Visible text beside the bars: the board's fixed hours, DRY_DETAIL on a dry day, else empty
   * (rush and rain times are shown once, in the fact lines). */
  detail: string;
  /** Text alternative read in place of the bars, with the times, e.g. "Rush 11:20–12:35". */
  text: string;
}
export type Schedule = Pick<DayConditions, "rush" | "rain">;

/** Copy that would steer a player's levers. The forecast states facts only. */
export const HINT_WORDING =
  /\b(should|best|recommend\w*|try|tries|trying|consider\w*|prefer\w*|favou?r\w*|avoid\w*|optimal\w*|worth\w*|tips?|hints?|advice|advis\w*|optimi[sz]\w*|maximi[sz]\w*)\b/i;

/** The rain lane on a dry day: shown inside an empty track, and read in place of it. */
export const DRY_DETAIL = "None";
export const DRY_TEXT = "No rain";
export const clampTick = (tick: number) => Math.min(SHIFT_TICKS, Math.max(0, tick));
const round = (n: number) => Math.round(n * 1000) / 1000;
export const toPercent = (tick: number) => round(clampTick(tick) / SHIFT_TICKS * 100);
export const spanLabel = ({ start, end }: Span) => `${clockLabel(clampTick(start))}–${clockLabel(clampTick(end))}`;
/** Touching spans (one ends where the other starts) do not overlap. */
export const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;
/** Hour labels under every timeline: 09:00, 11:00 … 17:00. */
export const HOURS = [0, 1, 2, 3, 4].map(i => clockLabel(i * SHIFT_TICKS / 4));

export function segment(span: Span): Segment | null {
  const start = clampTick(span.start), end = clampTick(span.end);
  if (end <= start) return null;
  const left = toPercent(start);
  return { start, end, left, width: round(toPercent(end) - left), label: spanLabel({ start, end }) };
}

function lane(id: LaneId, name: string, spans: readonly Span[], showTimes = false): Lane {
  const segments = spans.map(segment).filter(s => s !== null);
  const times = segments.map(s => s.label).join(", ");
  return { id, name, segments, detail: showTimes ? times : "", text: `${name} ${times}` };
}

const boardSpans = [BOARD_WINDOWS.morning, BOARD_WINDOWS.lunch];

/** One lane each for rush, rain and the board's measured hours, so overlapping windows never share a row.
 * Only the board's fixed comparison hours are labelled on the track. */
export function forecastLanes(c: Schedule): Lane[] {
  const rain = c.rain ? lane("rain", "Rain", [c.rain]) : null;
  return [
    lane("rush", "Rush", [c.rush]),
    rain?.segments.length ? rain : { id: "rain", name: "Rain", segments: [], detail: DRY_DETAIL, text: DRY_TEXT },
    lane("board", "Board", boardSpans, true),
  ];
}

export interface Band extends Segment {
  id: "rush" | "rain";
  name: string;
  /** Set only when the bands overlap: 0 = upper half of the track, 1 = lower half. */
  row?: 0 | 1;
  align: "start" | "end";
  /** Text above the band; null when the other band's caption names both. */
  caption: string | null;
}

/** Room one caption takes above the in-shift track, in percent of its width. */
export const CAPTION_ROOM = 8;

/** Rush and rain bands on the single in-shift track. Overlapping bands split the
 * track height; captions move or merge so they never cover each other. */
export function trackBands(c: Schedule): Band[] {
  const bands: Band[] = forecastLanes(c).flatMap(l => l.id === "board" ? [] :
    l.segments.map(s => ({ ...s, id: l.id as Band["id"], name: l.name, align: "start" as const, caption: l.name })))
    .sort((a, b) => a.start - b.start);
  const split = bands.length === 2 && overlaps(bands[0], bands[1]);
  const placed: Span[] = [];
  const room = (b: Band, align: Band["align"]): Span => align === "start"
    ? { start: b.left, end: b.left + CAPTION_ROOM } : { start: b.left + b.width - CAPTION_ROOM, end: b.left + b.width };
  for (const [i, b] of bands.entries()) {
    if (split) b.row = i as 0 | 1;
    const align = (["start", "end"] as const).find(a => {
      const r = room(b, a);
      return r.start >= 0 && r.end <= 100 && !placed.some(p => overlaps(p, r));
    }) ?? (i ? undefined : "start");
    if (align) {
      b.align = align;
      placed.push(room(b, align));
    } else {
      b.caption = null;
      bands[0].caption = `${bands[0].name} + ${b.name}`;
    }
  }
  return bands;
}
