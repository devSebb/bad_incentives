/** Fail closed: only a Vercel production deployment may write to the leaderboard. */
export function writesEnabled(env: NodeJS.ProcessEnv): boolean {
  return env.VERCEL === "1" && env.VERCEL_ENV === "production";
}
