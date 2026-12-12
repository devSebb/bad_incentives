import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { writesEnabled } from "./writeGuard";

/**
 * Runs and their raw memo logs are private. The route handlers use the same
 * service-role client for reads and writes; no key is needed by the browser.
 */
function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}

let client: SupabaseClient | null = null;

export function dbRead(): SupabaseClient {
  client ??= createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false },
  });
  return client;
}

export function dbWrite(): SupabaseClient {
  if (!writesEnabled(process.env)) throw new Error("Leaderboard writes are refused outside Vercel production");
  return dbRead();
}
