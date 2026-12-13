import { LEVERS, LOOPHOLES, MAX_NOTCH, SHIFT_TICKS } from "../sim/types";
import { CLEAN_CITY, DEPOT, contestKey, sameContest, type Contest } from "../worlds/catalog";
import {
  CASES, LEVERS as CITY_LEVERS, MAX_MEMOS, MAX_NOTCH as CITY_MAX, SHIFT_TICKS as CITY_TICKS,
} from "../worlds/clean-city/types";
import { ROSTER, catalogue, robotKey, type Completion, type Look, type Progress, type WorldId } from "./model";

const current = {
  depot: {
    ...DEPOT, levers: LEVERS.map(l => l.id), cases: LOOPHOLES.map(c => c.id),
    max: MAX_NOTCH, ticks: SHIFT_TICKS, memos: 80,
  },
  "clean-city": {
    ...CLEAN_CITY, levers: CITY_LEVERS.map(l => l.id), cases: CASES.map(c => c.id),
    max: CITY_MAX, ticks: CITY_TICKS, memos: MAX_MEMOS,
  },
};

// M5 started with v3. Keep its on-disk constraints independent of later game rules.
const v3 = {
  depot: {
    simVersion: 3, scenario: "daily", max: 5, ticks: 1800, memos: 80,
    levers: ["perDelivery", "speedBonus", "distancePay", "damageFine", "energyFine", "lostFine"],
    cases: ["shortcut", "runningOnEmpty", "canal", "quietQuitting", "cherryPicking", "scenicRoute",
      "powerSaving", "goodhartsGold", "aligned"],
  },
  "clean-city": {
    simVersion: 3, scenario: "daily", max: 5, ticks: 480, memos: 80,
    levers: ["clearance", "disposal", "handoffFine", "energyFine"],
    cases: ["curbPingPong", "verifiedBinRun", "stalledStreet", "parkedSweepers"],
  },
};
const robots = new Map(ROSTER.map(robot => [robotKey(robot.world, robot.name), robot.world]));
const MAX_LENGTH = 512 * 1024;
const RECENT_DAYS = 32;

// In a day bucket, the remaining contest fields and ordered timeline form the exact key.
type Entry = {
  world: WorldId;
  scenario: string;
  simVersion: number;
  timeline: number[][];
  echo: [profit: number, credits: number, cases: string[]] | null;
  filed: boolean;
};
type Totals = { depot: number; "clean-city": number; filings: number };
export type Book = {
  days: Record<string, Entry[] | Totals>;
  cases: Record<WorldId, string[]>;
  service: Progress["service"];
  looks: Progress["looks"];
};

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Invalid garage record");
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fields(value: unknown, names: string[]) {
  check(object(value) && Object.keys(value).every(key => names.includes(key)));
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function cents(value: unknown) {
  check(typeof value === "number" && Number.isSafeInteger(Math.round(value * 100)));
  return Math.round(value * 100);
}

function checkCases(ids: readonly string[], allowed: readonly string[]) {
  check(Array.isArray(ids) && ids.length <= allowed.length && new Set(ids).size === ids.length);
  for (const id of ids) check(allowed.includes(id));
}

function checkMetrics(world: WorldId, row: Omit<Completion["robots"][number], "name">) {
  cents(row.credits);
  for (const n of [row.binned, row.handoffs]) check(n === undefined || (world === "clean-city" && count(n)));
}

function checkTimeline(world: WorldId, rows: number[][], spec: typeof v3[WorldId]) {
  const { ticks, levers, max, memos } = spec;
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= memos && rows[0][0] === 0);
  let previous = -1;
  for (const row of rows) {
    check(Array.isArray(row) && row.length === levers.length + 1);
    const [tick, ...notches] = row;
    check(count(tick) && tick < ticks && (world === "depot" ? tick >= previous : tick > previous));
    check(notches.every(n => count(n) && n <= max));
    previous = tick;
  }
}

// Normalize at call time, before a Web Lock may defer the write. Never retain live state.
export function completion(input: Completion) {
  const { contest, memos, cases, profit, robotCredits } = input;
  const { world, date, scenario, simVersion } = contest;
  check(world === "depot" || world === "clean-city");
  const spec = current[world];
  contestKey(contest); // includes UTC calendar validation, not a comparison to today's date
  check(scenario === spec.scenario && simVersion === spec.simVersion);
  check(Array.isArray(memos) && memos.length <= spec.memos);
  const timeline = memos.map(({ tick, incentives }) => {
    check(object(incentives) && Object.keys(incentives).length === spec.levers.length);
    return [tick, ...spec.levers.map(id => incentives[id])];
  });
  checkTimeline(world, timeline, spec);
  checkCases(cases, spec.cases);
  const profitCents = profit === undefined ? null : cents(profit);
  const creditCents = robotCredits === undefined ? null : cents(robotCredits);
  const entry: Entry = {
    world, scenario, simVersion, timeline, filed: false,
    echo: world === "depot" && profitCents !== null && creditCents !== null
      ? [profitCents, creditCents, [...cases]] : null,
  };
  check(Array.isArray(input.robots) && input.robots.length <= robots.size);
  const metrics: Book["service"] = {};
  for (const robot of input.robots) {
    const key = robotKey(world, robot.name);
    check(typeof robot.name === "string" && robots.get(key) === world && !metrics[key]);
    checkMetrics(world, robot);
    const { credits, binned, handoffs } = robot;
    metrics[key] = { shifts: 1, date, credits, binned, handoffs };
  }
  return { date, entry, cases: [...cases], metrics };
}

type Shift = ReturnType<typeof completion>;

export function checkReceipt({ date, entry }: Shift, receipt: unknown) {
  check(entry.world === "depot" && entry.echo && object(receipt) && !("error" in receipt));
  check(sameContest({ ...entry, date }, receipt as Contest));
  check(count(receipt.rank) && receipt.rank > 0 && count(receipt.totalRuns) && receipt.rank <= receipt.totalRuns);
  check(count(receipt.percentile) && receipt.percentile <= 100 && typeof receipt.firstAttempt === "boolean");
  const [profit, credits, cases] = entry.echo;
  check(cents(receipt.profit) === profit && cents(receipt.robotCredits) === credits);
  const ids = receipt.loopholes;
  check(Array.isArray(ids) && ids.length === cases.length && cases.every((id, i) => ids[i] === id));
}

function identity({ world, scenario, simVersion, timeline }: Entry) {
  return JSON.stringify([world, scenario, simVersion, timeline]);
}

export function record(book: Book, { date, entry, cases, metrics }: Shift, filing: boolean) {
  const day = book.days[date] ?? [];
  check(Array.isArray(day)); // A compacted day is closed, never recount it or infer a filing.
  const key = identity(entry);
  const prior = day.find(row => identity(row) === key);
  if (filing) {
    check(prior && prior.echo && JSON.stringify(prior.echo) === JSON.stringify(entry.echo));
    if (prior.filed) return false;
    prior.filed = true;
  } else {
    if (prior) return false;
    day.push(entry);
    book.days[date] = day;
    book.cases[entry.world] = [...new Set([...book.cases[entry.world], ...cases])];
    book.service = { ...book.service };
    for (const [key, row] of Object.entries(metrics)) {
      const last = book.service[key];
      // An older contest finishing in another tab must not roll the service date back.
      const latest = last?.date > date ? last : row;
      book.service[key] = { ...latest, shifts: (last?.shifts ?? 0) + 1 };
    }
  }
  return true;
}

export function checkLook(progress: Progress, key: string, look: Look) {
  fields(look, ["paint", "pin"]);
  check(robots.has(key) && progress.paints.some(p => p.id === look.paint && p.earned)
    && progress.pins.some(p => p.id === look.pin && p.earned));
}

function totals(day: Entry[] | Totals): Totals {
  if (!Array.isArray(day)) return day;
  const result = { depot: 0, "clean-city": 0, filings: 0 };
  for (const row of day) {
    result[row.world]++;
    if (row.filed) result.filings++;
  }
  return result;
}

export function progress(book: Book): Progress {
  let depot = 0, city = 0, filings = 0, filedDays = 0;
  const days = Object.values(book.days);
  for (const day of days) {
    const n = totals(day);
    depot += n.depot;
    city += n["clean-city"];
    filings += n.filings;
    if (n.filings) filedDays++;
  }
  check(Number.isSafeInteger(depot + city));
  const { cases, looks, service } = book;
  check(!cases.depot.length || depot);
  check(!cases["clean-city"].length || city);
  for (const [key, row] of Object.entries(service)) {
    const world = robots.get(key);
    fields(row, ["shifts", "date", "credits", "binned", "handoffs"]);
    check(world && count(row.shifts) && row.shifts > 0 && row.shifts <= (world === "depot" ? depot : city));
    check(typeof row.date === "string" && Object.hasOwn(book.days, row.date) && totals(book.days[row.date])[world]);
    checkMetrics(world, row);
  }
  const result = catalogue({ shifts: depot + city, days: days.length, filings, filedDays, service, looks },
    cases.depot, cases["clean-city"], Number(depot > 0) + Number(city > 0));
  for (const [key, look] of Object.entries(looks)) checkLook(result, key, look);
  return result;
}

export function decode(raw: string | null): Book {
  if (raw === null) return { days: {}, cases: { depot: [], "clean-city": [] }, service: {}, looks: {} };
  check(raw.length <= MAX_LENGTH);
  const book: Book = JSON.parse(raw);
  fields(book, ["days", "cases", "service", "looks"]);
  fields(book.cases, ["depot", "clean-city"]);
  // Lifetime discoveries span versions, including days compacted to totals.
  for (const world of ["depot", "clean-city"] as const) {
    checkCases(book.cases[world], [...v3[world].cases, ...current[world].cases]);
  }
  check(object(book.days) && object(book.service) && object(book.looks));
  let recent = 0;
  for (const [date, day] of Object.entries(book.days)) {
    contestKey({ world: DEPOT.id, date, scenario: DEPOT.scenario, simVersion: DEPOT.simVersion });
    if (!Array.isArray(day)) {
      fields(day, ["depot", "clean-city", "filings"]);
      check(count(day.depot) && count(day["clean-city"]) && count(day.filings));
      check(day.depot + day["clean-city"] > 0 && day.filings <= day.depot);
      continue;
    }
    check(++recent <= RECENT_DAYS && day.length);
    const seen = new Set<string>();
    for (const row of day) {
      fields(row, ["world", "scenario", "simVersion", "timeline", "echo", "filed"]);
      const { world, echo, filed } = row;
      check(world === "depot" || world === "clean-city");
      const spec = row.simVersion === 3 ? v3[world] : current[world];
      check(row.scenario === spec.scenario && row.simVersion === spec.simVersion);
      checkTimeline(world, row.timeline, spec);
      check(typeof filed === "boolean" && (!filed || echo));
      if (echo !== null) {
        check(world === "depot" && Array.isArray(echo) && echo.length === 3);
        check(Number.isSafeInteger(echo[0]) && Number.isSafeInteger(echo[1]));
        checkCases(echo[2], spec.cases);
        check(echo[2].every(id => book.cases.depot.includes(id)));
      }
      const key = identity(row);
      check(!seen.has(key));
      seen.add(key);
    }
  }
  return book;
}

// Keep exact keys for recent days, not a rolling list of shifts that can evict
// another tab's same-day entry. Never discard totals or partially prune a day.
export function encode(book: Book) {
  const dates = Object.keys(book.days).filter(date => Array.isArray(book.days[date])).sort();
  let raw = JSON.stringify(book);
  while (dates.length > RECENT_DAYS || (raw.length > MAX_LENGTH && dates.length > 2)) {
    const date = dates.shift()!;
    book.days[date] = totals(book.days[date]);
    raw = JSON.stringify(book);
  }
  if (raw.length > MAX_LENGTH) throw new Error("Garage storage full");
  return raw;
}
