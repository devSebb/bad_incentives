const SERVICE_PREFIXES = ["SUPABASE_", "NEXT_PUBLIC_SUPABASE_", "GD_ACCOUNT_", "VERCEL"];
const SERVICE_NAMES = ["RATE_LIMIT_SECRET"];

export function scrubServiceEnv(env: Record<string, string | undefined>): string[] {
  const removed = Object.keys(env)
    .filter(name => SERVICE_NAMES.includes(name) || SERVICE_PREFIXES.some(prefix => name.startsWith(prefix)))
    .sort();
  for (const name of removed) delete env[name];
  return removed;
}
