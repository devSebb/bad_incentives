import { createHash, createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { canUseNickname, histogram, IP_SUBMISSION_LIMIT, percentile, rateLimited, SUBMISSION_LIMIT } from "../../../lib/board";
import { trustedIpBucket } from "../../../lib/ipBucket";
import { DEPOT, type Contest } from "../../../lib/worlds/catalog";
import { resolveContest, resolveWorld, type ContestError, type ServerRegistry, type ServerStorage } from "../../../lib/worlds/server";
import { isCalendarDate, isOpenBoardDate, utcWindow } from "../../../lib/worlds/utc";

/** Every side effect of filing and board reads. Each is read at its point of use, never at module load. */
export type FilingPorts = {
  writesAllowed: () => boolean;
  writeDb: () => SupabaseClient;
  readDb: () => SupabaseClient;
  rateLimitSecret: () => string | undefined;
};

// Memos are checked by the selected world's adapter, after the fields every world shares.
const submitSchema = z.object({
  world: z.unknown().optional(),
  scenario: z.unknown().optional(),
  simVersion: z.unknown().optional(),
  player: z.string().min(16).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
  nickname: z
    .string()
    .trim()
    .transform((v) => v.normalize("NFKC"))
    .pipe(
      z
        .string()
        .min(1)
        .max(20)
        .regex(/^[\p{L}\p{N} _.\-!?'’]+$/u, "Letters, numbers and simple punctuation only")
        .refine((v) => !/[\u115F\u1160\u3164\uFFA0]/.test(v) && /[\p{L}\p{N}]/u.test(v), "Pick a visible name"),
    ),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  memos: z.unknown().optional(),
});

const MISSING_OBJECT_CODES: readonly string[] = ["PGRST202", "PGRST205", "42883", "42P01"];

const round2 = (value: number) => Math.round(value * 100) / 100;

function invalid(error: string) {
  return Response.json({ error }, { status: 400 });
}

function unresolved({ status, error }: ContestError) {
  return Response.json({ error }, { status });
}

function requestIpHash(request: Request, ports: FilingPorts) {
  const secret = ports.rateLimitSecret();
  if (!secret) return saveFailed("Missing RATE_LIMIT_SECRET in production");
  // Vercel sets this header at ingress from the peer IP, not the client's forwarding headers.
  const forwarded = request.headers.get("x-vercel-forwarded-for");
  if (!forwarded?.split(",", 1)[0].trim()) return saveFailed("Missing x-vercel-forwarded-for in production");
  const bucket = trustedIpBucket(forwarded);
  if (!bucket) return saveFailed("Malformed x-vercel-forwarded-for in production");
  return createHmac("sha256", secret).update(bucket).digest("hex");
}

function refused(status: 409 | 429) {
  const error = status === 409 ? "That name belongs to another manager" : "Too many submissions. Try again later.";
  return Response.json({ error }, { status });
}

function saveFailed(code?: string) {
  console.error("runs submission failed", code);
  return Response.json({ error: "Could not save your run" }, { status: 500 });
}

/** POST /api/runs/v3 — submit a finished shift. The server re-simulates it; client numbers are ignored. */
export async function filePost(request: Request, registry: ServerRegistry, ports: FilingPorts): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalid("Invalid JSON");
  }
  const parsed = submitSchema.safeParse(body);
  if (!parsed.success) return invalid(parsed.error.issues[0]?.message ?? "Invalid run");
  const { nickname, date, player, world, scenario, simVersion } = parsed.data;
  const selected = resolveWorld(registry, { world, scenario });
  if ("error" in selected) return unresolved(selected);
  if (selected.adapter.world.id !== DEPOT.id && (world === undefined || scenario === undefined)) {
    return invalid("A filing in this world must name its world and scenario");
  }
  const memos = selected.adapter.parseMemos(parsed.data.memos);
  if (!memos.ok) return invalid(memos.error);
  const resolved = resolveContest(registry, "POST", { world, scenario, simVersion, date });
  if ("error" in resolved) return unresolved(resolved);
  const { adapter, contest } = resolved;

  // Only today's shift (UTC) counts — allow yesterday too, for players finishing around midnight.
  const { today, yesterday } = utcWindow(new Date());
  if (date !== today && date !== yesterday) return invalid("That shift is closed");

  if (!registry.acceptsFilings(contest.world)) {
    return Response.json({ error: "Filing for this world is not open yet." }, { status: 403 });
  }
  if (!ports.writesAllowed()) {
    return Response.json({ error: "Leaderboard submissions are disabled in this environment." }, { status: 403 });
  }

  const playerHash = player ? createHash("sha256").update(player).digest("hex") : null;
  const ipHash = requestIpHash(request, ports);
  if (ipHash instanceof Response) return ipHash;
  const db = ports.writeDb();
  const { data: gate, error: gateError } = await db.rpc("run_gate_v3", {
    p_name: nickname, p_hash: playerHash, p_ip_hash: ipHash,
  }).single<{
    conflicting_owner: string | null; recent_count: number; recent_ip_count: number;
  }>();
  if (gateError || !gate) return saveFailed(gateError?.code);
  if (!canUseNickname(playerHash, gate.conflicting_owner)) return refused(409);
  if (rateLimited(gate.recent_count, gate.recent_ip_count)) return refused(429);

  const seed = adapter.seedFor(date);
  const result = adapter.replay(seed, memos.memos);
  const profit = round2(result.score);

  const { data: receipt, error } = await db.rpc("file_run_v3", {
    p_limit: SUBMISSION_LIMIT,
    p_ip_limit: IP_SUBMISSION_LIMIT,
    p_run: {
      world_id: contest.world, scenario: contest.scenario,
      shift_date: date, sim_version: contest.simVersion, player_hash: playerHash, ip_hash: ipHash,
      seed, nickname, memos: memos.memos, profit,
      robot_credits: round2(result.robotMetric),
      ledger: result.ledger, stats: result.stats, loopholes: result.loopholes,
    },
  });
  if (error?.code === "PT409") return refused(409);
  if (error?.code === "PT429") return refused(429);
  if (error || !receipt) return saveFailed(error?.code);

  return Response.json({
    ...contest,
    rank: receipt.rank,
    percentile: percentile(receipt.lowerRuns, receipt.totalRuns),
    totalRuns: receipt.totalRuns,
    firstAttempt: receipt.firstAttempt,
    profit,
    robotCredits: result.robotMetric,
    loopholes: result.loopholes,
  });
}

type BoardRow = {
  id: string; nickname: string; profit: number; robot_credits: number;
  loopholes: string[]; memos: unknown[]; created_at: string;
};

// Keep the public response safe even if the service-only RPC grows new columns.
function publicRows(rows: BoardRow[] | null, policiesHidden: boolean) {
  return (rows ?? []).map(({ id, nickname, profit, robot_credits, loopholes, memos, created_at }) => ({
    id, nickname, profit, robot_credits, loopholes, ...(policiesHidden ? {} : { memos: memos.slice(-1) }), created_at,
  }));
}

/** The one store a contest's board reads from, with the arguments and row key that select only that contest. */
function boardStore(storage: ServerStorage, { world, date, scenario, simVersion }: Contest) {
  if (storage === "depot-legacy") {
    return {
      rows: "board_rows", runs: "runs", loopholes: "loophole_stats",
      args: { p_date: date, p_version: simVersion },
      key: { shift_date: date, sim_version: simVersion },
    };
  }
  return {
    rows: "contest_board_rows", runs: "contest_runs", loopholes: "contest_loophole_stats",
    args: { p_world: world, p_scenario: scenario, p_date: date, p_version: simVersion },
    key: { world_id: world, scenario, shift_date: date, sim_version: simVersion },
  };
}

/** GET /api/runs?world=&date=YYYY-MM-DD&scenario=&simVersion= — one contest's leaderboards and profit distribution. */
export async function readBoard(request: Request, registry: ServerRegistry, ports: FilingPorts): Promise<Response> {
  const params = new URL(request.url).searchParams;
  // A repeated parameter becomes an array, which no field accepts.
  const field = (name: string) => {
    const values = params.getAll(name);
    return values.length > 1 ? values : values[0];
  };
  const window = utcWindow(new Date());
  const date = field("date") ?? window.today;
  if (typeof date !== "string" || !isCalendarDate(date)) return invalid("Bad date");
  const resolved = resolveContest(registry, "GET", {
    world: field("world"), scenario: field("scenario"), simVersion: field("simVersion"), date,
  });
  if ("error" in resolved) return unresolved(resolved);
  const { adapter, contest } = resolved;
  const policiesHidden = isOpenBoardDate(date, window);

  const db = ports.readDb();
  const store = boardStore(adapter.storage, contest);
  const board = (p_board: string) => db.rpc(store.rows, { p_board, ...store.args });
  const [top, shame, firstTry, total, loopholes, sample] = await Promise.all([
    board("top"), board("shame"), board("firstTry"),
    db.from(store.runs).select("id", { count: "exact", head: true }).match(store.key),
    db.from(store.loopholes).select("loophole, runs").match(store.key),
    // A bounded, repeatable UUID sample, not a sample of the highest scores.
    db.from(store.runs).select("profit").match(store.key).order("id").limit(1000),
  ]);
  const errors = [top, shame, firstTry, total, loopholes, sample].flatMap(({ error }) => error ? [error] : []);
  if (errors.length > 0) {
    const pending = adapter.storage === "contest" ? errors.find(({ code }) => MISSING_OBJECT_CODES.includes(code)) : undefined;
    console.error("leaderboard query failed", (pending ?? errors[0]).code);
    if (!pending) return Response.json({ error: "Leaderboard unavailable" }, { status: 500 });
    return Response.json(
      { error: "Rankings for this world are not ready yet. Try again later." },
      { status: 503, headers: { "Retry-After": "60", "Cache-Control": "no-store" } },
    );
  }
  return Response.json(
    {
      ...contest, seed: adapter.seedFor(date), policiesHidden,
      top: publicRows(top.data, policiesHidden), shame: publicRows(shame.data, policiesHidden),
      firstTry: publicRows(firstTry.data, policiesHidden),
      totalRuns: total.count ?? 0, loopholes: loopholes.data ?? [],
      histogram: histogram((sample.data ?? []).map(r => r.profit)),
    },
    { headers: { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30" } },
  );
}
