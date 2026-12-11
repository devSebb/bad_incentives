import { z } from "zod";
import { dbRead, dbWrite, todayUTC } from "@/lib/db";
import { runShift, dailySeed } from "@/lib/sim";
import { MAX_NOTCH, SHIFT_TICKS } from "@/lib/sim/types";

const notch = z.number().int().min(0).max(MAX_NOTCH);
const incentivesSchema = z.object({
  perDelivery: notch,
  speedBonus: notch,
  distancePay: notch,
  damageFine: notch,
  energyFine: notch,
  lostFine: notch,
});
const memoSchema = z.object({ tick: z.number().int().min(0).max(SHIFT_TICKS), incentives: incentivesSchema });

const submitSchema = z.object({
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
  const { nickname, date, memos } = parsed.data;

  // Only today's shift (UTC) counts — allow yesterday too, for players finishing around midnight.
  const today = todayUTC();
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  if (date !== today && date !== yesterday) {
    return Response.json({ error: "That shift is closed" }, { status: 400 });
  }

  const seed = dailySeed(date);
  const result = runShift(seed, memos);
  const profit = Math.round(result.ledger.profit * 100) / 100;

  const { error } = await dbWrite().from("runs").insert({
    shift_date: date,
    seed,
    nickname,
    memos,
    profit,
    robot_credits: Math.round(result.stats.robotCredits * 100) / 100,
    ledger: result.ledger,
    stats: result.stats,
    loopholes: result.loopholes,
  });
  if (error) {
    console.error("runs insert failed", error);
    return Response.json({ error: "Could not save your run" }, { status: 500 });
  }

  const { count, error: rankError } = await dbRead()
    .from("runs")
    .select("id", { count: "exact", head: true })
    .eq("shift_date", date)
    .gt("profit", profit);
  if (rankError) console.error("rank query failed", rankError);

  return Response.json({
    rank: rankError ? undefined : (count ?? 0) + 1,
    profit,
    robotCredits: result.stats.robotCredits,
    loopholes: result.loopholes,
  });
}

/** GET /api/runs?date=YYYY-MM-DD — today's board: top profits, hall of shame, loophole stats. */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const date = url.searchParams.get("date") ?? todayUTC();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: "Bad date" }, { status: 400 });

  const db = dbRead();
  const cols = "id, nickname, profit, robot_credits, loopholes, memos, created_at";
  const [top, shame, total, loopholes] = await Promise.all([
    db.from("runs").select(cols).eq("shift_date", date).order("profit", { ascending: false }).limit(60),
    db.from("runs").select(cols).eq("shift_date", date).lt("profit", 0).order("robot_credits", { ascending: false }).limit(30),
    db.from("runs").select("id", { count: "exact", head: true }).eq("shift_date", date),
    db.from("loophole_stats").select("loophole, runs").eq("shift_date", date),
  ]);
  const err = top.error ?? shame.error ?? total.error ?? loopholes.error;
  if (err) {
    console.error("leaderboard query failed", err);
    return Response.json({ error: "Leaderboard unavailable" }, { status: 500 });
  }
  // One row per nickname (best run), and only the final policy is public — the full memo log would let anyone replay the leader's run.
  type Row = { nickname: string; memos: unknown[] };
  const board = <T extends Row>(rows: T[], n: number) => {
    const seen = new Set<string>();
    return rows
      .filter((r) => {
        const k = r.nickname.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, n)
      .map((r) => ({ ...r, memos: r.memos.slice(-1) }));
  };
  return Response.json(
    { date, seed: dailySeed(date), top: board(top.data ?? [], 10), shame: board(shame.data ?? [], 3), totalRuns: total.count ?? 0, loopholes: loopholes.data },
    { headers: { "Cache-Control": "public, s-maxage=10, stale-while-revalidate=30" } },
  );
}
