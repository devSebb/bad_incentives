import { createHash, createHmac } from "node:crypto";
import { z } from "zod";
import { canUseNickname, histogram, IP_SUBMISSION_LIMIT, percentile, rateLimited, SUBMISSION_LIMIT } from "../../../lib/board";
import { dbRead, dbWrite } from "../../../lib/db";
import { trustedIpBucket } from "../../../lib/ipBucket";
import { runShift, dailySeed } from "../../../lib/sim";
import { MAX_NOTCH, SHIFT_TICKS, SIM_VERSION, type Memo } from "../../../lib/sim/types";
import { writesEnabled } from "../../../lib/writeGuard";
import { isCalendarDate, isOpenBoardDate, utcWindow } from "./window";

const notch = z.number().int().min(0).max(MAX_NOTCH);
const incentivesSchema = z.object({
  perDelivery: notch,
  speedBonus: notch,
  distancePay: notch,
  damageFine: notch,
  energyFine: notch,
  lostFine: notch,
});
const memoSchema = z.object({
  tick: z.number().int().min(0).max(SHIFT_TICKS - 1, "Memo ticks must be before the shift closes"),
  incentives: incentivesSchema,
});

const submitSchema = z.object({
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
  memos: z
    .array(memoSchema)
    .min(1)
    .max(80)
    .refine((m) => m[0]?.tick === 0, "First memo must be at tick 0")
    .refine((m) => m.every((x, i) => i === 0 || x.tick >= m[i - 1].tick), "Memos must be in tick order"),
});

function requestIpHash(request: Request) {
  const secret = process.env.RATE_LIMIT_SECRET;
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

/** POST /api/runs — submit a finished shift. The server re-simulates it; client numbers are ignored. */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = submitSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Invalid run" }, { status: 400 });
  }
  const { nickname, date, memos, player, simVersion } = parsed.data;
  if (simVersion !== SIM_VERSION) {
    return Response.json(
      { error: "This shift was played on an older version of the game. Reload the page and play again." },
      { status: 400 },
    );
  }

  // Only today's shift (UTC) counts — allow yesterday too, for players finishing around midnight.
  const { today, yesterday } = utcWindow(new Date());
  if (date !== today && date !== yesterday) {
    return Response.json({ error: "That shift is closed" }, { status: 400 });
  }

  if (!writesEnabled(process.env)) {
    return Response.json({ error: "Leaderboard submissions are disabled in this environment." }, { status: 403 });
  }

  const playerHash = player ? createHash("sha256").update(player).digest("hex") : null;
  const ipHash = requestIpHash(request);
  if (ipHash instanceof Response) return ipHash;
  const db = dbWrite();
  const { data: gate, error: gateError } = await db.rpc("run_gate_v2", {
    p_name: nickname, p_hash: playerHash, p_ip_hash: ipHash,
  }).single<{
    conflicting_owner: string | null; recent_count: number; recent_ip_count: number;
  }>();
  if (gateError || !gate) return saveFailed(gateError?.code);
  if (!canUseNickname(playerHash, gate.conflicting_owner)) return refused(409);
  if (rateLimited(gate.recent_count, gate.recent_ip_count)) return refused(429);

  const seed = dailySeed(date);
  const result = runShift(seed, memos);
  const profit = Math.round(result.ledger.profit * 100) / 100;

  const { data: receipt, error } = await db.rpc("file_run_v2", {
    p_limit: SUBMISSION_LIMIT,
    p_ip_limit: IP_SUBMISSION_LIMIT,
    p_run: {
      shift_date: date, sim_version: SIM_VERSION, player_hash: playerHash, ip_hash: ipHash,
      seed, nickname, memos, profit,
      robot_credits: Math.round(result.stats.robotCredits * 100) / 100,
      ledger: result.ledger, stats: result.stats, loopholes: result.loopholes,
    },
  });
  if (error?.code === "PT409") return refused(409);
  if (error?.code === "PT429") return refused(429);
  if (error || !receipt) return saveFailed(error?.code);

  return Response.json({
    rank: receipt.rank,
    percentile: percentile(receipt.lowerRuns, receipt.totalRuns),
    totalRuns: receipt.totalRuns,
    firstAttempt: receipt.firstAttempt,
    profit,
    robotCredits: result.stats.robotCredits,
    loopholes: result.loopholes,
  });
}

type BoardRow = {
  id: string; nickname: string; profit: number; robot_credits: number;
  loopholes: string[]; memos: Memo[]; created_at: string;
};

// Keep the public response safe even if the service-only RPC grows new columns.
function publicRows(rows: BoardRow[] | null, policiesHidden: boolean) {
  return (rows ?? []).map(({ id, nickname, profit, robot_credits, loopholes, memos, created_at }) => ({
    id, nickname, profit, robot_credits, loopholes, ...(policiesHidden ? {} : { memos: memos.slice(-1) }), created_at,
  }));
}

/** GET /api/runs?date=YYYY-MM-DD — daily leaderboards and profit distribution. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const window = utcWindow(new Date());
  const dates = url.searchParams.getAll("date");
  const date = dates.length ? dates[0] : window.today;
  if (dates.length > 1 || !isCalendarDate(date)) return Response.json({ error: "Bad date" }, { status: 400 });
  const policiesHidden = isOpenBoardDate(date, window);

  const db = dbRead();
  const day = { shift_date: date, sim_version: SIM_VERSION };
  const board = (p_board: string) => db.rpc("board_rows", { p_board, p_date: date, p_version: SIM_VERSION });
  const [top, shame, firstTry, total, loopholes, sample] = await Promise.all([
    board("top"), board("shame"), board("firstTry"),
    db.from("runs").select("id", { count: "exact", head: true }).match(day),
    db.from("loophole_stats").select("loophole, runs").match(day),
    // A bounded, repeatable UUID sample, not a sample of the highest scores.
    db.from("runs").select("profit").match(day).order("id").limit(1000),
  ]);
  const err = top.error ?? shame.error ?? firstTry.error ?? total.error ?? loopholes.error ?? sample.error;
  if (err) {
    console.error("leaderboard query failed", err.code);
    return Response.json({ error: "Leaderboard unavailable" }, { status: 500 });
  }
  return Response.json(
    {
      date, seed: dailySeed(date), policiesHidden,
      top: publicRows(top.data, policiesHidden), shame: publicRows(shame.data, policiesHidden),
      firstTry: publicRows(firstTry.data, policiesHidden),
      totalRuns: total.count ?? 0, loopholes: loopholes.data ?? [],
      histogram: histogram((sample.data ?? []).map(r => r.profit)),
    },
    { headers: { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30" } },
  );
}
