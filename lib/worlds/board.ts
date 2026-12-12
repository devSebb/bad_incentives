import { boardUrl, contestKey, type Contest } from "./catalog";

/** Score distribution sample; structurally identical to `Distribution` in `components/hud/Histogram.tsx`. */
export type BoardHistogram = { bins: { from: number; to: number; count: number }[]; median: number | null };

/** Share of filed shifts that found a loophole. */
export type LoopholeCount = { loophole: string; runs: number };

/** A validated board for exactly one contest. Row shape is owned by the world's view. */
export type Board<Row> = {
  world: string;
  date: string;
  scenario: string;
  simVersion: number;
  totalRuns: number;
  top: Row[];
  shame: Row[];
  loopholes: LoopholeCount[];
  firstTry?: Row[];
  policiesHidden?: boolean;
  seed?: number;
  histogram?: BoardHistogram;
};

/** Validates one row; returns `undefined` to reject it. */
export type RowParser<Row> = (value: unknown) => Row | undefined;

/** Loader output, tagged with the contest key it belongs to. */
export type BoardSnapshot<Row> =
  | { readonly key: string; readonly status: "loading" | "error" }
  | { readonly key: string; readonly status: "ready"; readonly board: Board<Row> };

/** What a view may render for its current contest. */
export type BoardView<Row> = { readonly status: "loading" | "error" } | { readonly status: "ready"; readonly board: Board<Row> };

/** A board request or response that cannot be shown for the requested contest. */
export class BoardError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = "BoardError";
    this.status = status;
  }
}

const LOADING = Object.freeze({ status: "loading" as const });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function fail(field: string): never {
  throw new BoardError(`Invalid board ${field}`);
}

function parseRows<Row>(value: unknown, field: string, parseRow: RowParser<Row>): Row[] {
  if (!Array.isArray(value)) fail(field);
  return value.map(item => parseRow(item) ?? fail(`${field} row`));
}

function parseLoophole(value: unknown): LoopholeCount {
  if (!isRecord(value) || typeof value.loophole !== "string" || !isFiniteNumber(value.runs)) fail("loopholes entry");
  return { loophole: value.loophole, runs: value.runs };
}

function parseHistogram(value: unknown): BoardHistogram {
  if (!isRecord(value) || !Array.isArray(value.bins) || !(value.median === null || isFiniteNumber(value.median))) fail("histogram");
  const bins = value.bins.map(bin => {
    if (!isRecord(bin) || !isFiniteNumber(bin.from) || !isFiniteNumber(bin.to) || !isFiniteNumber(bin.count)) fail("histogram bin");
    return { from: bin.from, to: bin.to, count: bin.count };
  });
  return { bins, median: value.median };
}

/** UTC calendar date of `now` as "YYYY-MM-DD". */
export function utcDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Milliseconds from `now` until the next 00:00:00.000 UTC (a full day when `now` is midnight). */
export function msUntilNextUtcMidnight(now: Date): number {
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now.getTime();
}

/** The contest's board URL, plus a `fresh` cache-busting param when given. */
export function boardRequestUrl(contest: Contest, fresh?: number): string {
  const url = boardUrl(contest);
  if (fresh === undefined) return url;
  const [path, query] = url.split("?");
  const params = new URLSearchParams(query);
  params.append("fresh", String(fresh));
  return `${path}?${params}`;
}

/**
 * Accepts a board body only if its flat identity fields exactly match `contest`
 * and every field and row has the expected shape. Throws `BoardError` otherwise.
 */
export function parseBoard<Row>(value: unknown, contest: Contest, parseRow: RowParser<Row>): Board<Row> {
  if (!isRecord(value)) fail("body");
  for (const field of ["world", "date", "scenario", "simVersion"] as const) {
    if (value[field] !== contest[field]) fail(field);
  }
  if (!Number.isSafeInteger(value.totalRuns) || (value.totalRuns as number) < 0) fail("totalRuns");
  if (!Array.isArray(value.loopholes)) fail("loopholes");
  const board: Board<Row> = {
    world: contest.world,
    date: contest.date,
    scenario: contest.scenario,
    simVersion: contest.simVersion,
    totalRuns: value.totalRuns as number,
    top: parseRows(value.top, "top", parseRow),
    shame: parseRows(value.shame, "shame", parseRow),
    loopholes: value.loopholes.map(parseLoophole),
  };
  if (value.firstTry !== undefined) board.firstTry = parseRows(value.firstTry, "firstTry", parseRow);
  if (value.policiesHidden !== undefined) {
    if (typeof value.policiesHidden !== "boolean") fail("policiesHidden");
    board.policiesHidden = value.policiesHidden;
  }
  if (value.seed !== undefined) {
    if (!isFiniteNumber(value.seed)) fail("seed");
    board.seed = value.seed;
  }
  if (value.histogram !== undefined) board.histogram = parseHistogram(value.histogram);
  return board;
}

/**
 * Fetches and validates the board for `contest`. Throws `BoardError` for a non-ok
 * status, invalid JSON or a mismatched body; an abort rejects with the fetch's own error.
 */
export async function fetchBoard<Row>(
  contest: Contest,
  { parseRow, signal, fresh, fetch: fetchImpl = fetch }: { parseRow: RowParser<Row>; signal: AbortSignal; fresh?: number; fetch?: typeof fetch },
): Promise<Board<Row>> {
  const response = await fetchImpl(boardRequestUrl(contest, fresh), { signal, cache: "no-store" });
  if (!response.ok) throw new BoardError(`Board unavailable (${response.status})`, response.status);
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    if (signal.aborted) throw error;
    throw new BoardError("Invalid board JSON");
  }
  return parseBoard(body, contest, parseRow);
}

/** A board loader that only ever reports the latest request. */
export type BoardLoader = {
  load(contest: Contest, options?: { fresh?: number }): void;
  retry(options?: { fresh?: number }): void;
  dispose(): void;
};

/**
 * Loads one contest's board at a time. Each `load` aborts the previous request,
 * and a response is applied only while its request is still current and unaborted.
 */
export function createBoardLoader<Row>({ parseRow, fetch: fetchImpl, onChange }: {
  parseRow: RowParser<Row>;
  fetch?: typeof fetch;
  onChange: (snapshot: BoardSnapshot<Row>) => void;
}): BoardLoader {
  let token = 0;
  let controller: AbortController | undefined;
  let last: Contest | undefined;
  let disposed = false;

  function load(contest: Contest, { fresh }: { fresh?: number } = {}) {
    if (disposed) return;
    const key = contestKey(contest);
    controller?.abort();
    const mine = ++token;
    const active = new AbortController();
    controller = active;
    last = contest;
    const current = () => !disposed && mine === token && !active.signal.aborted;
    onChange({ key, status: "loading" });
    fetchBoard(contest, { parseRow, signal: active.signal, fresh, fetch: fetchImpl }).then(
      board => { if (current()) onChange({ key, status: "ready", board }); },
      () => { if (current()) onChange({ key, status: "error" }); },
    );
  }

  return {
    load,
    retry: options => { if (last) load(last, options); },
    dispose() {
      disposed = true;
      token++;
      controller?.abort();
    },
  };
}

/** The snapshot's board only if it belongs to `contest`; otherwise loading. */
export function visibleBoard<Row>(snapshot: BoardSnapshot<Row> | undefined, contest: Contest): BoardView<Row> {
  if (!snapshot || snapshot.key !== contestKey(contest)) return LOADING;
  return snapshot.status === "ready" ? { status: "ready", board: snapshot.board } : { status: snapshot.status };
}

/**
 * Calls `onDate` when the UTC date changes, checked at each UTC midnight and when
 * the document becomes visible. Returns an unsubscribe function.
 */
export function watchUtcDate(onDate: (date: string) => void): () => void {
  let current = utcDate(new Date());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    const next = utcDate(new Date());
    if (next === current) return;
    current = next;
    onDate(next);
  };
  const schedule = () => {
    timer = setTimeout(() => {
      check();
      schedule();
    }, msUntilNextUtcMidnight(new Date()));
  };
  const doc = typeof document === "undefined" ? undefined : document;
  const onVisibility = () => { if (doc?.visibilityState === "visible") check(); };
  schedule();
  doc?.addEventListener("visibilitychange", onVisibility);
  return () => {
    clearTimeout(timer);
    doc?.removeEventListener("visibilitychange", onVisibility);
  };
}
