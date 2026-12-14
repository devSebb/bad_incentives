// G1 filing check: real HTTP filings against a verified disposable local Supabase stack.
//   pnpm exec tsx --conditions=react-server tests/filing/g1-harness.ts --stack "<absolute stack path>"
// Preflight runs first and refuses before any request. Keys stay in this process; output is limited to
// case names, statuses and redacted differences.
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { filePost, readBoard, type FilingPorts } from "../../app/api/runs/filing-core";
import { dailySeed, runShift } from "../../lib/sim";
import { DEFAULT_INCENTIVES, MAX_NOTCH, type Memo } from "../../lib/sim/types";
import { CLEAN_CITY_FILING_OPEN } from "../../lib/worlds/catalog";
import { citySeed, replayCity } from "../../lib/worlds/clean-city/sim";
import { DEFAULT_POLICY, SIM_VERSION as CITY_SIM_VERSION } from "../../lib/worlds/clean-city/types";
import { RELEASED_SERVER_REGISTRY } from "../../lib/worlds/server";
import { utcWindow } from "../../lib/worlds/utc";
import { writesEnabled } from "../../lib/writeGuard";
import { API_ORIGIN, PROJECT, Refused, childEnv, preflight, type Exec, type StackKeys } from "./g1-preflight";
import { guardedFetch, loadProductionHandlers, startServer, type Handlers } from "./g1-server";

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** The environment guard refuses filings outside Vercel production after the world gate passes. */
export const GUARD_BODY = '{"error":"Leaderboard submissions are disabled in this environment."}';
/** Clean City is registered in this release and takes no filings while `CLEAN_CITY_FILING_OPEN` is `false`. */
export const CITY_BODY = '{"error":"Filing for this world is not open yet."}';
// VERSION_ERROR.POST in lib/worlds/server.ts, which does not export it.
export const VERSION_BODY = '{"error":"This shift was played on an older version of the game. Reload the page and play again."}';
const PUBLIC_KEYS = ["created_at", "id", "loopholes", "nickname", "profit", "robot_credits"];
const BOARDS = ["top", "shame", "firstTry"] as const;
type Board = (typeof BOARDS)[number];

/** Removes each given value, then anything shaped like a key, a hash or a documentation IPv6 address. */
export function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets.filter(value => value.length >= 6).sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join("[redacted]");
  }
  return out
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/sb_(?:secret|publishable)_[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/[A-Za-z0-9_-]{40,}/g, "[redacted]")
    .replace(/2001:db8:[0-9a-f:]+(?:\/64)?/gi, "[redacted]");
}

/** Redacted whole, then cut. Cut first, and the piece of a key left at the edge is no longer recognised as one. */
export function diagnostic(text: string, secrets: readonly string[], limit = 160): string {
  return redact(text, secrets).slice(0, limit);
}

export type Identity = {
  date: string; nickname: string; player: string; playerHash: string;
  /** A synthetic client address: sent as a forwarding header, and looked for in every output as a leak. */
  ip: string;
  /** A different fixed address, sent only as misleading forwarding. */
  decoy: string;
  memos: Memo[];
};

/** A fixed documentation address. Its second group is 0, which `ip` never has, so the two always differ. */
const DECOY_IP = "2001:db8:0:dec0::7";

/** One run's synthetic manager. Filing stores no IP data, so the addresses only feed headers and leak checks. */
export function newIdentity(now: Date): Identity {
  // Four hex digits with no leading zero.
  const group = () => randomInt(0x1000, 0x10000).toString(16);
  const player = randomBytes(24).toString("base64url");
  return {
    date: utcWindow(now).today,
    nickname: `G1 ${randomBytes(3).toString("hex")}`,
    player, playerHash: createHash("sha256").update(player).digest("hex"),
    ip: `2001:db8:${group()}:${group()}::5`, decoy: DECOY_IP,
    memos: [
      { tick: 0, incentives: { ...DEFAULT_INCENTIVES } },
      { tick: 240, incentives: { ...DEFAULT_INCENTIVES, damageFine: (DEFAULT_INCENTIVES.damageFine + 2) % (MAX_NOTCH + 1) } },
    ],
  };
}

export type StoredRow = {
  id: string; nickname: string; profit: number; robot_credits: number; first_attempt: boolean; created_at: string;
};

const stored = (row: Record<string, unknown>): StoredRow => ({
  id: String(row.id), nickname: String(row.nickname), profit: Number(row.profit),
  robot_credits: Number(row.robot_credits), first_attempt: row.first_attempt === true, created_at: String(row.created_at),
});

/** A timestamptz as microseconds since the epoch. PostgreSQL trims trailing zeros, so text order is not time order. */
export function micros(timestamp: string): number {
  const match = /^(.+?)(?:\.(\d{1,6}))?(Z|[+-]\d{2}(?::?\d{2})?)$/.exec(timestamp);
  if (!match) return Date.parse(timestamp) * 1000;
  const zone = match[3].length === 3 ? `${match[3]}:00` : match[3];
  return Date.parse(`${match[1]}${zone}`) * 1000 + Number((match[2] ?? "").padEnd(6, "0"));
}

/** JSON equality that ignores key order, as jsonb does. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, i) => sameJson(value, b[i]));
  }
  if (typeof a === "object" && a !== null && typeof b === "object" && b !== null) {
    const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every(key => key in right && sameJson(left[key], right[key]));
  }
  return a === b;
}

/**
 * The receipt rule of `file_run_v3` (and `file_run_v2`), recomputed from one board's rows: rank counts distinct
 * other nicknames with a strictly higher profit; percentile is the share of all runs strictly below this profit.
 */
export function receiptFor(rows: readonly StoredRow[], nickname: string, profit: number) {
  const own = nickname.toLowerCase();
  const above = new Set(rows.filter(row => row.profit > profit && row.nickname.toLowerCase() !== own).map(row => row.nickname.toLowerCase()));
  const lowerRuns = rows.filter(row => row.profit < profit).length;
  return { rank: 1 + above.size, totalRuns: rows.length, lowerRuns, percentile: rows.length ? Math.round(100 * lowerRuns / rows.length) : 0 };
}

/**
 * `board_rows` recomputed: each nickname's best row by score (descending), then earliest `created_at`, then `id`;
 * those rows in the same order; ten rows, or three for shame. Not replicated exactly: SQL `lower()` is
 * collation-aware, and this uses JavaScript's `toLowerCase()`, which agrees for ASCII nicknames.
 */
export function boardFor(rows: readonly StoredRow[], board: Board): StoredRow[] {
  const score = (row: StoredRow) => board === "shame" ? row.robot_credits : row.profit;
  const order = (a: StoredRow, b: StoredRow) =>
    score(b) - score(a) || micros(a.created_at) - micros(b.created_at) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const best = new Map<string, StoredRow>();
  for (const row of rows.filter(r => (board !== "shame" || r.profit < 0) && (board !== "firstTry" || r.first_attempt)).sort(order)) {
    if (!best.has(row.nickname.toLowerCase())) best.set(row.nickname.toLowerCase(), row);
  }
  return [...best.values()].sort(order).slice(0, board === "shame" ? 3 : 10);
}

type Filters = Record<string, string>;

/** Reads the stack through PostgREST directly, apart from the client the handler uses. */
export function restReader(apiOrigin: string, serviceKey: string) {
  const send = guardedFetch(apiOrigin);
  const headers = { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, accept: "application/json" };
  const address = (table: string, query: Filters) =>
    `${apiOrigin}/rest/v1/${table}?${Object.entries(query).map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("&")}`;
  return {
    /** `Prefer: count=exact`, read from `content-range`. */
    async count(table: string, filters: Filters): Promise<number> {
      const response = await send(address(table, { select: "id", ...filters, limit: "1" }), { headers: { ...headers, prefer: "count=exact" } });
      await response.arrayBuffer();
      const total = /\/(\d+)$/.exec(response.headers.get("content-range") ?? "")?.[1];
      if (!response.ok || total === undefined) throw new Error(`count of ${table} failed (HTTP ${response.status})`);
      return Number(total);
    },
    async rows(table: string, filters: Filters): Promise<Record<string, unknown>[]> {
      const all: Record<string, unknown>[] = [];
      for (let offset = 0; ; offset += 500) {
        const response = await send(address(table, { select: "*", ...filters, order: "id.asc", limit: "500", offset: String(offset) }), { headers });
        if (!response.ok) {
          await response.arrayBuffer();
          throw new Error(`read of ${table} failed (HTTP ${response.status})`);
        }
        const page: unknown = await response.json();
        if (!Array.isArray(page)) throw new Error(`read of ${table} did not return rows`);
        all.push(...page);
        if (page.length < 500) return all;
      }
    },
  };
}

export type CaseResult = { name: string; status: number | null; failures: string[]; notes: string[] };

type Check = CaseResult & {
  equal: (field: string, actual: unknown, expected: unknown) => void;
  ok: (field: string, pass: boolean) => void;
};

const show = (value: unknown) => JSON.stringify(value) ?? String(value);

export type Context = {
  /** PostgREST. The entry point always passes `API_ORIGIN`; only the self-test's rehearsal passes another. */
  apiOrigin: string;
  keys: StackKeys;
  /** The real route exports. */
  production: Handlers;
  now: Date;
  print: (line: string) => void;
};

/**
 * The seven live cases, in order. Creates two rows in `runs` on the stack behind `apiOrigin`, and one in
 * `contest_runs` while `CLEAN_CITY_FILING_OPEN` is `true`.
 */
export async function runCases({ apiOrigin, keys, production, now, print }: Context): Promise<CaseResult[]> {
  const run = newIdentity(now);
  const calls = { writeDb: 0, readDb: 0, requests: 0 };
  const stackFetch = guardedFetch(apiOrigin);
  const client = createClient(apiOrigin, keys.serviceKey, {
    auth: { persistSession: false },
    global: {
      fetch: (input, init) => {
        calls.requests++;
        return stackFetch(input, init);
      },
    },
  });
  // The one explicit bypass: the write decision. The client is the verified local one, never `lib/db`.
  const ports: FilingPorts = {
    writesAllowed: () => true,
    writeDb: () => {
      calls.writeDb++;
      return client;
    },
    readDb: () => {
      calls.readDb++;
      return client;
    },
  };
  // Only filing and board reads take the injected ports. The retired path is the route's own export.
  const local = await startServer({
    post: request => filePost(request, RELEASED_SERVER_REGISTRY, ports),
    legacyPost: production.legacyPost,
    get: request => readBoard(request, RELEASED_SERVER_REGISTRY, ports),
  });
  const guard = await startServer(production);
  const toLocal = guardedFetch(local.origin), toGuard = guardedFetch(guard.origin);
  const rest = restReader(apiOrigin, keys.serviceKey);
  const secrets = [
    keys.serviceKey, keys.anonKey, run.player, run.playerHash, run.ip, run.decoy,
    ...[local.url, guard.url].map(url => url.split("/")[4]),
  ];
  const leaks: [label: string, value: string][] = [
    ["the player id", run.player], ["the player hash", run.playerHash], ["the service key", keys.serviceKey],
    ["the anon key", keys.anonKey], ["the client address", run.ip],
  ];
  /** An IPv4 documentation address, sent as `x-forwarded-for` in the retry only. */
  const forwardedV4 = "203.0.113.9";
  const misleading: [label: string, value: string][] = [
    ["the client address", run.ip], ["the decoy address", run.decoy], ["the forwarded IPv4 address", forwardedV4],
  ];

  /** Refused cases send the default forwarding header, where it does not matter. `headers` replaces it entirely. */
  const post = (send: typeof fetch, url: string, body: unknown, headers: Record<string, string> = { "x-vercel-forwarded-for": run.ip }) =>
    send(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  /** Database clients opened by the handler since `before`. */
  const opened = (before: typeof calls) => ({ writeDb: calls.writeDb - before.writeDb, readDb: calls.readDb - before.readDb });
  const depotFiling = { simVersion: 3, player: run.player, nickname: run.nickname, date: run.date, memos: run.memos };
  const dayRuns = { shift_date: `eq.${run.date}`, sim_version: "eq.3" };
  const replay = runShift(dailySeed(run.date), run.memos);
  const profit = Math.round(replay.ledger.profit * 100) / 100;
  const cityMemos = [{ tick: 0, incentives: { ...DEFAULT_POLICY } }];
  const cityFiling = {
    world: "clean-city", scenario: "daily", simVersion: CITY_SIM_VERSION, date: run.date, nickname: run.nickname, player: run.player,
    memos: cityMemos,
  };
  const cityDay = { world_id: "eq.clean-city", scenario: "eq.daily", shift_date: `eq.${run.date}`, sim_version: `eq.${CITY_SIM_VERSION}` };
  let filedId: string | null = null;

  const results: CaseResult[] = [];
  async function runCase(name: string, body: (check: Check) => Promise<void>) {
    const check: Check = {
      name, status: null, failures: [], notes: [],
      equal(field, actual, expected) {
        if (!sameJson(actual, expected)) {
          this.failures.push(`${field}: expected ${diagnostic(show(expected), secrets)}, got ${diagnostic(show(actual), secrets)}`);
        }
      },
      ok(field, pass) {
        if (!pass) this.failures.push(field);
      },
    };
    const seen = local.errors.length + guard.errors.length;
    try {
      await body(check);
    } catch (error) {
      check.failures.push(`stopped: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    for (const message of [...local.errors, ...guard.errors].slice(seen)) check.failures.push(`handler threw: ${message}`);
    print(`${check.failures.length > 0 ? "FAIL" : "PASS"} ${name} ${check.status ?? "-"}`);
    for (const failure of check.failures) print(`  ${name}: ${redact(failure, secrets)}`);
    for (const note of check.notes) print(`  note: ${redact(note, secrets)}`);
    results.push({ name, status: check.status, failures: check.failures, notes: check.notes });
  }
  /** Reads a response once. Only the status and a redacted, shortened body ever reach a failure line. */
  async function answer(check: Check, response: Response, status: number) {
    const text = await response.text();
    check.status = response.status;
    if (response.status !== status) check.failures.push(`status: expected ${status}, got ${response.status} with body ${diagnostic(text, secrets, 200)}`);
    return text;
  }
  async function receiptMatches(check: Check, receipt: Record<string, unknown>) {
    const all = (await rest.rows("runs", dayRuns)).map(stored);
    const expected = receiptFor(all, run.nickname, profit);
    check.equal("independent count of the day's rows", await rest.count("runs", dayRuns), all.length);
    check.equal("totalRuns", receipt.totalRuns, expected.totalRuns);
    check.equal("percentile", receipt.percentile, expected.percentile);
    check.equal("rank", receipt.rank, expected.rank);
    if (all.some(row => /[^\x20-\x7e]/.test(row.nickname))) {
      check.notes.push("a non-ASCII nickname is on this board: SQL lower() is not replicated exactly for it");
    }
    return all;
  }

  try {
    await runCase("guard-denial", async check => {
      check.equal("writesEnabled on a synthetic preview", writesEnabled({ NODE_ENV: "test", VERCEL: "1", VERCEL_ENV: "preview" }), false);
      check.equal("writesEnabled on synthetic production", writesEnabled({ NODE_ENV: "test", VERCEL: "1", VERCEL_ENV: "production" }), true);
      const before = await rest.count("runs", { shift_date: `eq.${run.date}` });
      const cityBefore = await rest.count("contest_runs", cityDay);
      const text = await answer(check, await post(toGuard, guard.filingUrl, depotFiling), 403);
      check.equal("body", text, GUARD_BODY);
      check.equal("rows in runs for the date", await rest.count("runs", { shift_date: `eq.${run.date}` }), before);
      const cityText = await answer(check, await post(toGuard, guard.filingUrl, cityFiling), 403);
      check.equal("City body", cityText, CLEAN_CITY_FILING_OPEN ? GUARD_BODY : CITY_BODY);
      check.equal("rows in runs for the date after the City filing", await rest.count("runs", { shift_date: `eq.${run.date}` }), before);
      check.equal("rows in contest_runs for the City contest", await rest.count("contest_runs", cityDay), cityBefore);
    });

    // A filing that would be accepted at /api/runs/v3, sent to the retired path: refused unread, nothing written.
    await runCase("legacy-url-retired", async check => {
      const before = await rest.count("runs", { shift_date: `eq.${run.date}` });
      const sent = { ...calls };
      for (const [send, url] of [[toGuard, guard.url], [toLocal, local.url]] as const) {
        const text = await answer(check, await post(send, url, depotFiling), 400);
        check.equal("body", text, VERSION_BODY);
      }
      check.equal("database clients opened and requests sent by the handler", calls, sent);
      check.equal("rows in runs for the date", await rest.count("runs", { shift_date: `eq.${run.date}` }), before);
    });

    // A valid filing with no forwarding header at all.
    await runCase("happy-path", async check => {
      const sent = { ...calls };
      const text = await answer(check, await post(toLocal, local.filingUrl, depotFiling, {}), 200);
      check.equal("database clients opened by the filing", opened(sent), { writeDb: 1, readDb: 0 });
      if (check.status !== 200) return;
      const receipt = JSON.parse(text) as Record<string, unknown>;
      check.equal("contest", [receipt.world, receipt.date, receipt.scenario, receipt.simVersion], ["depot", run.date, "daily", 3]);
      check.equal("profit", receipt.profit, profit);
      check.equal("robotCredits", receipt.robotCredits, replay.stats.robotCredits);
      check.equal("loopholes", receipt.loopholes, replay.loopholes);
      check.equal("firstAttempt", receipt.firstAttempt, true);
      for (const [label, value] of leaks) check.ok(`the receipt contains ${label}`, !text.includes(value));

      const mine = await rest.rows("runs", { ...dayRuns, nickname: `eq.${run.nickname}` });
      check.equal("stored rows for the nickname", mine.length, 1);
      const row = mine[0];
      if (!row) return;
      filedId = String(row.id);
      check.equal("row profit", Number(row.profit), profit);
      check.equal("row robot_credits", Number(row.robot_credits), Math.round(replay.stats.robotCredits * 100) / 100);
      check.equal("row seed", Number(row.seed), dailySeed(run.date));
      check.equal("row memos", row.memos, run.memos);
      check.equal("row player_hash", row.player_hash, run.playerHash);
      check.ok("row ip_hash is absent or not null", "ip_hash" in row && row.ip_hash === null);
      check.equal("row first_attempt", row.first_attempt, true);
      check.equal("row ledger", row.ledger, JSON.parse(JSON.stringify(replay.ledger)));
      check.equal("row stats", row.stats, JSON.parse(JSON.stringify(replay.stats)));
      check.equal("row loopholes", row.loopholes, replay.loopholes);
      await receiptMatches(check, receipt);
    });

    await runCase("board-read", async check => {
      const sent = { ...calls };
      const response = await toLocal(`${local.url}?date=${run.date}&simVersion=3`);
      const text = await answer(check, response, 200);
      // readBoard opens one read client and runs all six queries on it.
      check.equal("database clients opened by the board read", opened(sent), { writeDb: 0, readDb: 1 });
      if (check.status !== 200) return;
      check.equal("Cache-Control", response.headers.get("cache-control"), "public, s-maxage=10, stale-while-revalidate=30");
      const board = JSON.parse(text) as Record<string, unknown>;
      check.equal("contest", [board.world, board.date, board.scenario, board.simVersion], ["depot", run.date, "daily", 3]);
      check.equal("seed", board.seed, dailySeed(run.date));
      check.equal("policiesHidden", board.policiesHidden, true);
      const all = (await rest.rows("runs", dayRuns)).map(stored);
      check.equal("totalRuns", board.totalRuns, await rest.count("runs", dayRuns));
      for (const name of BOARDS) {
        const listed = board[name];
        if (!Array.isArray(listed)) {
          check.failures.push(`${name}: not a list`);
          continue;
        }
        const rows = listed as Record<string, unknown>[];
        check.ok(`${name}: a row has keys other than ${PUBLIC_KEYS.join(", ")}`, rows.every(row => sameJson(Object.keys(row).sort(), PUBLIC_KEYS)));
        const expected = boardFor(all, name);
        check.equal(`${name} order`, rows.map(row => row.id), expected.map(row => row.id));
        check.equal(
          `${name} rows`, rows.map(row => [row.nickname, Number(row.profit), Number(row.robot_credits), micros(String(row.created_at))]),
          expected.map(row => [row.nickname, row.profit, row.robot_credits, micros(row.created_at)]),
        );
      }
      if (!filedId) check.failures.push("the happy path filed no row to look for");
      else if (boardFor(all, "top").some(row => row.id === filedId)) {
        const top = Array.isArray(board.top) ? board.top as Record<string, unknown>[] : [];
        check.ok("top does not list the filed nickname with its profit", top.some(row => row.nickname === run.nickname && row.profit === profit));
      } else check.notes.push("the filed run is outside the top ten by the independent ordering, so its presence is not asserted");
      for (const [label, value] of leaks) check.ok(`the board contains ${label}`, !text.includes(value));
      check.ok('the board contains "memos"', !text.includes('"memos"'));
      if (all.some(row => /[^\x20-\x7e]/.test(row.nickname))) {
        check.notes.push("a non-ASCII nickname is on this board: SQL lower() is not replicated exactly for it");
      }
    });

    // The same filing again, with misleading forwarding headers that must change nothing.
    await runCase("retry", async check => {
      const before = await rest.count("runs", dayRuns);
      const sent = { ...calls };
      const text = await answer(check, await post(toLocal, local.filingUrl, depotFiling, {
        "x-forwarded-for": forwardedV4, "x-vercel-forwarded-for": run.decoy,
      }), 200);
      check.equal("database clients opened by the filing", opened(sent), { writeDb: 1, readDb: 0 });
      if (check.status !== 200) return;
      const receipt = JSON.parse(text) as Record<string, unknown>;
      check.equal("firstAttempt", receipt.firstAttempt, false);
      check.equal("profit", receipt.profit, profit);
      check.equal("totalRuns", receipt.totalRuns, before + 1);
      for (const [label, value] of [...leaks, ...misleading]) check.ok(`the receipt contains ${label}`, !text.includes(value));
      const all = await receiptMatches(check, receipt);
      check.equal("rows for the day after the retry", all.length, before + 1);
      // Raw records: `stored()` drops ip_hash.
      const raw = await rest.rows("runs", { ...dayRuns, player_hash: `eq.${run.playerHash}` });
      check.ok("a stored row of the player has an ip_hash that is absent or not null", raw.every(row => "ip_hash" in row && row.ip_hash === null));
      const mine = raw.map(stored).sort((a, b) => micros(a.created_at) - micros(b.created_at));
      check.equal("first_attempt of the player's rows, oldest first", mine.map(row => row.first_attempt), [true, false]);
      check.equal("profit of the player's rows", mine.map(row => row.profit), [profit, profit]);
      const board = await toLocal(`${local.url}?date=${run.date}&simVersion=3`);
      const boardText = await board.text();
      check.equal("board status after the retry", board.status, 200);
      for (const [label, value] of [...leaks, ...misleading]) check.ok(`the board after the retry contains ${label}`, !boardText.includes(value));
    });

    const refusedBeforeTheDatabase = (name: string, table: string, filters: Filters, filing: unknown, status: number, body: string) =>
      runCase(name, async check => {
        const before = await rest.count(table, filters);
        const sent = { ...calls };
        const text = await answer(check, await post(toLocal, local.filingUrl, filing), status);
        check.equal("body", text, body);
        check.equal("database clients opened by the handler", opened(sent), { writeDb: 0, readDb: 0 });
        check.equal("database clients opened and requests sent by the handler", calls, sent);
        check.equal(`rows in ${table}`, await rest.count(table, filters), before);
      });
    if (CLEAN_CITY_FILING_OPEN) {
      // A valid City filing through the injected ports: one row in contest_runs, none in runs.
      await runCase("city-filed", async check => {
        const seed = citySeed(run.date);
        const cityProfit = Math.round(replayCity(seed, cityMemos).score * 100) / 100;
        const before = await rest.count("contest_runs", cityDay);
        const depotBefore = await rest.count("runs", { shift_date: `eq.${run.date}` });
        const sent = { ...calls };
        const text = await answer(check, await post(toLocal, local.filingUrl, cityFiling), 200);
        // One write client, and on it only run_gate_v3 and file_run_v3.
        check.equal("database clients opened and requests sent by the filing", {
          writeDb: calls.writeDb - sent.writeDb, readDb: calls.readDb - sent.readDb, requests: calls.requests - sent.requests,
        }, { writeDb: 1, readDb: 0, requests: 2 });
        if (check.status !== 200) return;
        const receipt = JSON.parse(text) as Record<string, unknown>;
        check.equal("contest", [receipt.world, receipt.date, receipt.scenario, receipt.simVersion], ["clean-city", run.date, "daily", CITY_SIM_VERSION]);
        check.equal("profit", receipt.profit, cityProfit);
        const receiptLeaks: [label: string, value: string][] = [...leaks, ["the decoy address", run.decoy]];
        for (const [label, value] of receiptLeaks) check.ok(`the receipt contains ${label}`, !text.includes(value));

        check.equal("rows in contest_runs for the City contest", await rest.count("contest_runs", cityDay), before + 1);
        const mine = await rest.rows("contest_runs", { ...cityDay, nickname: `eq.${run.nickname}` });
        check.equal("stored rows for the nickname", mine.length, 1);
        const row = mine[0];
        if (row) {
          check.equal("row player_hash", row.player_hash, run.playerHash);
          check.ok("row ip_hash is absent or not null", "ip_hash" in row && row.ip_hash === null);
          check.equal("row profit", Number(row.profit), cityProfit);
          check.equal("row seed", Number(row.seed), seed);
          const raw = JSON.stringify(row);
          check.ok("the stored row contains the client address", !raw.includes(run.ip));
          check.ok("the stored row contains the decoy address", !raw.includes(run.decoy));
        }
        check.equal("rows in runs for the date", await rest.count("runs", { shift_date: `eq.${run.date}` }), depotBefore);
      });
    } else {
      await refusedBeforeTheDatabase("denied-city", "contest_runs", { world_id: "eq.clean-city", shift_date: `eq.${run.date}` }, cityFiling, 403, CITY_BODY);
    }
    await refusedBeforeTheDatabase("version-refused", "runs", { shift_date: `eq.${run.date}` }, { ...depotFiling, simVersion: 2 }, 400, VERSION_BODY);
  } finally {
    await Promise.all([local.close(), guard.close()]);
  }
  return results;
}

/** `execFile` with an argv array and no shell. Output stays in memory; stderr is dropped. */
const command: Exec = (file, args) => new Promise(done => {
  const env = childEnv(process.env) as NodeJS.ProcessEnv;
  execFile(file, [...args], { env, encoding: "utf8", timeout: 60_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) => {
    const code = !error ? 0 : typeof error.code === "number" ? error.code : -1;
    done({ code, stdout: code === 0 ? stdout : "" });
  });
});

async function main(args: string[]): Promise<number> {
  if (args.length !== 2 || args[0] !== "--stack") {
    console.log("Usage: pnpm exec tsx --conditions=react-server tests/filing/g1-harness.ts --stack <absolute stack path>");
    return 2;
  }
  let keys: StackKeys;
  try {
    keys = await preflight({ env: process.env, exec: command, stack: args[1], repo: REPO });
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    console.log(`REFUSED ${error.message}`);
    return 2;
  }
  console.log(`preflight passed: ${PROJECT} at ${API_ORIGIN}, eight migrations, loopback bindings`);
  const results = await runCases({
    apiOrigin: API_ORIGIN, keys, production: await loadProductionHandlers(REPO), now: new Date(), print: line => console.log(line),
  });
  const failed = results.filter(result => result.failures.length > 0).length;
  console.log(`${results.length - failed}/${results.length} cases passed`);
  console.log(failed === 0 ? "RESULT PASS" : "RESULT FAIL");
  return failed === 0 ? 0 : 1;
}

if (basename(process.argv[1] ?? "") === "g1-harness.ts") {
  main(process.argv.slice(2)).then(
    code => { process.exitCode = code; },
    (error: unknown) => {
      // The message only: a stack trace or an error's fields could carry request details.
      console.log(`ERROR ${redact(error instanceof Error ? error.message : "unknown error", [])}`);
      process.exitCode = 1;
    },
  );
}
