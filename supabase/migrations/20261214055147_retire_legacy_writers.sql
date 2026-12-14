-- Lockdown step of the guest-launch rollout (docs/ROADMAP.md M4 step 5, docs/RECOVERY.md).
-- Do not apply until the release carrying POST /api/runs/v3 (run_gate_v3 and file_run_v3 only)
-- is deployed and its GET checks pass. Applying earlier breaks filing for any client still
-- calling a legacy writer.
-- After this migration the legacy writers are not a rollback target. Do not roll back to any
-- build that calls them. The fallback must call run_gate_v3 and file_run_v3 and pass the
-- post-retirement matrix (docs/RECOVERY.md Fallback rules).
-- The functions are not dropped. Dropping them is a later step, after no deployed revision calls them.
-- The REVOKE fails if any listed signature is missing. That is intended (fail closed, no silent no-op).
revoke execute on function public.run_gate(text,text), public.file_run(jsonb,integer), public.run_gate_v2(text,text,text), public.file_run_v2(jsonb,integer,integer) from service_role;
