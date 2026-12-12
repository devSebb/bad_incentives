import type { Filing } from "../../hud/player";
import type { Contest } from "../../../lib/worlds/catalog";

export function filingBody(contest: Contest, nickname: string, memos: unknown, player: string | undefined) {
  const { world, date, scenario, simVersion } = contest;
  return { nickname, world, date, scenario, simVersion, memos, player };
}

export function receiptMatches(contest: Contest, receipt: unknown): boolean {
  if (typeof receipt !== "object" || receipt === null) return false;
  const echo = receipt as Record<string, unknown>;
  return echo.world === contest.world && echo.date === contest.date
    && echo.scenario === contest.scenario && echo.simVersion === contest.simVersion;
}

export async function submitFiling(
  contest: Contest, nickname: string, memos: unknown, player: string | undefined,
  isCurrentShift: () => boolean, send: typeof fetch = fetch,
): Promise<Filing> {
  try {
    const res = await send("/api/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(filingBody(contest, nickname, memos, player)),
    });
    const data = (await res.json()) as Filing | null;
    if (!isCurrentShift()) return { error: "That shift is no longer open." };
    if (!res.ok) return { error: data?.error ?? "Could not file your shift." };
    if (!receiptMatches(contest, data)) return { error: "Filing could not be confirmed for this shift." };
    return data as Filing;
  } catch {
    return { error: "Network error. Try again." };
  }
}
