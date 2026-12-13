-- Rehearsal fixture, not a migration. Never copy into supabase/migrations and never apply to a hosted database.
-- Applied only by run.mjs on the disposable cluster, after every other check.

revoke execute on function
  public.run_gate(text, text),
  public.file_run(jsonb, int),
  public.run_gate_v2(text, text, text),
  public.file_run_v2(jsonb, int, int)
from service_role;
