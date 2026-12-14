-- Rehearsal fixture, not a migration. Never copy into supabase/migrations and never apply to a hosted database.
-- Historical. No longer applied by run.mjs: N14 applies the real migration 20261214055147_retire_legacy_writers.sql on the disposable cluster.

revoke execute on function
  public.run_gate(text, text),
  public.file_run(jsonb, int),
  public.run_gate_v2(text, text, text),
  public.file_run_v2(jsonb, int, int)
from service_role;
