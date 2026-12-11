// Server-only module: imported exclusively from route handlers (app/api/**).
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase is only ever used on the server (route handlers). No keys reach the browser.
 * - read():  anon key, subject to RLS (public select on runs)
 * - write(): service role, used only after the server has re-simulated a run
 */
function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}

let readClient: SupabaseClient | null = null;
let writeClient: SupabaseClient | null = null;

export function dbRead(): SupabaseClient {
  readClient ??= createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
    auth: { persistSession: false },
  });
  return readClient;
}

export function dbWrite(): SupabaseClient {
  writeClient ??= createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false },
  });
  return writeClient;
}

/** The daily shift is keyed by UTC date so everyone worldwide plays the same world on the same day. */
export function todayUTC(): string {
  return new Date().toISOString().slice(0, 10);
}
