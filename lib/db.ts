import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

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

export const dbWrite = dbRead;

/** The daily shift is keyed by UTC date so everyone worldwide plays the same world on the same day. */
export function todayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}
