import { z } from "zod";
import { FACTORY, catalogue, robotKey, type Completion, type Look, type Progress } from "../garage/model";
import { checkLook } from "../garage/records";
import { contestKey } from "../worlds/catalog";
import type { HistoryItem, Profile } from "./types";

export const HISTORY_PAGE = 20;

const count = z.number().int().min(0);
// Older rules versions are valid here: a linked public filing keeps the version it was played on.
const rowSchema = z.object({
  contest: z.object({
    world: z.enum(["depot", "clean-city"]), date: z.string(), scenario: z.string(), simVersion: z.number(),
  }),
  memos: z.array(z.object({ tick: count, incentives: z.record(z.string(), count) })).min(1),
  score: z.number(),
  cases: z.array(z.string()),
  robots: z.array(z.object({
    name: z.string(), credits: z.number(), binned: count.optional(), handoffs: count.optional(),
  })),
  ranked: z.boolean(),
  firstFiled: z.boolean(),
  savedAt: z.string().refine(value => !Number.isNaN(Date.parse(value))),
});
const looksSchema = z.record(z.string(), z.object({ paint: z.string(), pin: z.string() }));

type Row = z.infer<typeof rowSchema>;
/** One distinct shift. Server only: `robots` feeds the service record and is not part of a history item. */
export type Shift = HistoryItem & { contest: Row["contest"]; robots: Completion["robots"] };

/** The contest plus the full ordered timeline. Object key order does not matter; every tick and notch does. */
function identity({ contest, memos }: Row): string {
  return JSON.stringify([contestKey(contest), memos.map(({ tick, incentives }) =>
    [tick, Object.entries(incentives).sort(([a], [b]) => (a < b ? -1 : 1))])]);
}

/**
 * Merges newest-first rows into distinct shifts, keeping that order. A shift saved privately and also filed, or
 * filed twice, is one shift. Throws on a row it cannot read: dropping it would understate the record.
 */
export function distinctShifts(rows: readonly unknown[]): Shift[] {
  const shifts = new Map<string, Shift>();
  for (const value of rows) {
    const row = rowSchema.parse(value);
    const key = identity(row);
    const prior = shifts.get(key);
    if (prior) {
      prior.ranked ||= row.ranked;
      prior.firstFiled ||= row.firstFiled;
      // A public filing has no per-robot figures. The private copy of the same shift does.
      if (!prior.robots.length) prior.robots = row.robots;
      continue;
    }
    const { contest, score, cases, robots, ranked, firstFiled, savedAt } = row;
    shifts.set(key, { contest, score, cases, robots, ranked, firstFiled, savedAt: new Date(savedAt).toISOString() });
  }
  return [...shifts.values()];
}

function serviceOf(shifts: readonly Shift[]): Progress["service"] {
  const service: Progress["service"] = {};
  // Oldest first, so of two shifts on one date the later save is the latest service.
  for (const { contest: { world, date }, robots } of shifts.toReversed()) {
    for (const { name, ...metrics } of robots) {
      const key = robotKey(world, name);
      const last = service[key];
      const latest = last?.date > date ? last : { ...metrics, date };
      service[key] = { ...latest, shifts: (last?.shifts ?? 0) + 1 };
    }
  }
  return service;
}

/** Everything here is counted from server-verified shifts. Only `looks` is a stored choice. */
export function progressOf(shifts: readonly Shift[], storedLooks: unknown): Progress {
  const filed = shifts.filter(shift => shift.ranked);
  const dates = (list: readonly Shift[]) => new Set(list.map(shift => shift.contest.date)).size;
  const casesIn = (world: string) =>
    [...new Set(shifts.flatMap(shift => shift.contest.world === world ? shift.cases : []))];
  const progress = catalogue({
    shifts: shifts.length, days: dates(shifts), filings: filed.length, filedDays: dates(filed),
    service: serviceOf(shifts), looks: {},
  }, casesIn("depot"), casesIn("clean-city"), new Set(shifts.map(shift => shift.contest.world)).size);

  for (const [key, { paint, pin }] of Object.entries(looksSchema.parse(storedLooks))) {
    const look = { paint, pin } as Look;
    // Factory is the default, so it is left out, as in the browser record.
    if (paint === FACTORY.paint && pin === FACTORY.pin) continue;
    // A look this record does not entitle is never shown as earned. That robot falls back to Factory.
    if (entitled(progress, key, look)) progress.looks[key] = look;
  }
  return progress;
}

export function entitled(progress: Progress, key: string, look: Look): boolean {
  try {
    checkLook(progress, key, look);
    return true;
  } catch {
    return false;
  }
}

/** The public shape. Items are copied field by field so that nothing private can ride along. */
export function profileOf(shifts: readonly Shift[], progress: Progress, offset: number): Profile {
  return {
    progress, total: shifts.length,
    history: shifts.slice(offset, offset + HISTORY_PAGE).map(
      ({ contest, score, ranked, firstFiled, cases, savedAt }) => ({ contest, score, ranked, firstFiled, cases, savedAt })),
  };
}
