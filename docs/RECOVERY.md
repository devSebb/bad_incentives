# Recovery and rollback runbook

Guest-only release. `release/depot-v3` and `release/clean-city` deploy to one Vercel project (`bad-incentives`, production `main`) and one hosted Supabase project. This file is identical in both checkouts. City steps apply only to a build that includes Clean City.

This runbook records snapshots and local evidence. Snapshots are not approval: each hosted action (migration, deploy, grants check, lockdown, flag change, rollback, cleanup job) needs its own explicit approval. Ordered steps: [RELEASE_CHECKLIST](RELEASE_CHECKLIST.md).

## Status

Operator-reported unless marked otherwise.

| Item | State |
| --- | --- |
| Production | `main` at `a327012fc03b`, deployment `dpl_FbeWzmmNq862mwELv8aZzPDEam1U`, verified 2026-12-14 UTC |
| Hosted migrations | History through `20261211013907_lock_runs.sql` (5 files). Migrations 1 and 2 not applied |
| Preview | Privileged key removed earlier. Database separation not verified |
| `RATE_LIMIT_SECRET` | Provisioned in Production earlier. Takes effect at the next deploy |
| Trusted client-IP ingress | Not verified on hosted |
| pg_cron | Available on hosted; not enabled at the last check |
| Hosted or Vercel rollback | Not done. No hosted candidate selected |
| IP-hash cleanup | Local scheduler evidence recorded (see the section at the end). Not run on hosted |

## Local compatibility rehearsal (2026-12-14 UTC, reported)

Local only: not Vercel, not production ingress, not hosted. Builds: git archives of `a327012` and `76a68db`. One Chrome origin with the server target swapped between them, against an isolated seven-migration Supabase (`gd-g1-isolated`) reached through G1 test-only ports.

| Step | Result |
| --- | --- |
| v3 tab sends `POST /api/runs/v3` to the old server | 404, reload guidance shown, no fallback, no row |
| Fresh v2 gameplay after reload, filed to the old server | `POST /api/runs` 200 (v2 row) |
| Old v2 tab sends legacy `POST /api/runs` to the v3 server | 400, no extra row |
| Replay after reloading the v3 tab, filed to the v3 server | `POST /api/runs/v3` 200 |

Also reported: the same guest id and nickname were kept; one v2 and one v3 row exist; only the v3 row carries an IP hash; the boards are separate. The final isolated PG17.12 SQL suite passed 118/118 in both releases, with 0 skipped, including P1–P7 and N14 (measured).

Migration staging, reported: new directories built from `76a68db`, each with `supabase/config.jsonc` and an exact migration prefix (first six, then all seven). Operator flags confirmed from CLI help: `--workdir`, `--dry-run`, `--skip-vault`, `--remote=<explicit project ref>`. Exact SQL tested on local PG17 with platform-like default grants. Effective grants passed after each of the 5-, 6- and 7-migration states, including RLS and browser-role column privileges. Nothing was pushed to hosted.

## Stop decisions

| Situation | Action |
| --- | --- |
| Migration history or dry-run does not show the expected single pending file, or a migration errors | Stop. Do not apply, push or deploy. Production keeps running. Reconcile with approval. Never reapply a recorded migration. |
| A grants check fails, or grants drift after a migration | Stop before the next migration or deploy. Change grants only with approval. |
| Deploy or GET checks fail before lockdown | Stop. Roll back to option 2. Option 1 only with separate approval. Otherwise hold the current build. |
| Failure after lockdown | No legacy writers and no option 1. Use option 3, or halt filing and fix forward. |
| Rollback needed after City is released | Never a build without City routes. |
| Cleanup requirements not met before the first v3 production filing deploy, cron target mismatch, unverifiable target, no log access, failed or missing scheduled tick, or inconsistent schedule | Stop. Do not deploy v3 filing. Do not edit scores, memos, nicknames or player hashes to compensate. Disable the exact job only with approval, after reviewing it. |
| Lockdown matrix missing, mixed or unexpected | Stop. Do not treat it as applied, and do not open City filing. |
| Secret or key names differ from the reviewed list | Stop. Record names and target only, never values. |

## Rollback options

1. **Emergency fallback: `a327012` (old `main`), separately approved. Allowed only if both conditions hold: City is not yet released, and lockdown has not happened.** It serves the Depot only and runs v1 writers with v2 gameplay. It keeps existing scores. Only `POST /api/runs/v3` returns 404; a fresh v2 client still files through `POST /api/runs` as v2 rows. Open v3 tabs reload and replay. Nothing from a v3 shift is saved as v2. It does not show v3 rows. After any such rollback, verify the v2 Depot board by GET only (`GET /api/runs?date=YYYY-MM-DD`): v2 rows, no v3 rows.
2. **Tested v3-compatible build, before lockdown.** It must file at `POST /api/runs/v3` and serve the released worlds' boards: the Depot only before City is released; the Depot and Clean City once City is released, even with filing closed. Record its deployment ID. Test the exact deployed source only against a verified local isolated database. Never send a test POST to hosted or Preview. A build with only `POST /api/runs` is not a candidate.
3. **After lockdown: v3 only.** A verified build that calls `run_gate_v3` and `file_run_v3`, reads the Depot board through `board_rows`, and reads any other world's board through `contest_board_rows`. Never `a327012`, nor any build that calls `run_gate`, `file_run`, `run_gate_v2` or `file_run_v2`. Otherwise halt filing and fix forward.
4. **Clean City.** `CLEAN_CITY_FILING_OPEN` is a constant in `lib/worlds/catalog.ts`, not an environment variable. Closing filing means a new approved build with the constant `false`, which takes a deploy and is not instant. Once City is released, no fallback is a build without City.

## Database steps (each separately approved)

Source: `release/depot-v3`. It applies both migrations. The City release only verifies them and never pushes or applies from City.

Stage each migration step:
1. New empty directory outside both checkouts, containing `supabase/config.jsonc` and `supabase/migrations/` with an exact prefix. Migration 1: the first six files, ending `20261212000000_ip_rate_limit.sql`. Migration 2: all seven files. Never one push with both pending files.
2. Dry-run first with `--dry-run --skip-vault --remote=<explicit project ref>` (flags confirmed from CLI help). `--workdir` points to the reviewed scratch prefix from step 1, never to a checkout. It must list exactly one pending file: `20261212000000_ip_rate_limit.sql` for migration 1, `20261212040211_contest_boards.sql` for migration 2. Any other count or name: stop.
3. Apply only after the dry-run matches and approval is recorded. One operator session at a time.

Sequence (each step needs its own approval):
1. History matches the baseline through `20261211013907` (5 files).
2. Migration 1. Check history. Run the grants check.
3. Migration 2, only after step 2 passes. Check history. Run the grants check and the lockdown matrix (below).
4. Cleanup approvals A, B and D and the scheduled-tick evidence (below) recorded before the first v3 production filing deploy.
5. Deploy. Run GET checks.
6. Legacy lockdown: once, shared by both releases, only after option 2's build is deployed, its deployment ID is recorded, and GET checks pass. Remove `service_role` execute from `run_gate`, `file_run`, `run_gate_v2` and `file_run_v2`, then verify the after-lockdown matrix. City filing does not open until it is verified. Never repeat the lockdown for City. Afterwards, rollback is v3 only.

**Grants and lockdown matrix (read-only, on the target).** For each function below, check `has_function_privilege('service_role', <signature>, 'EXECUTE')`. Check `anon` and `authenticated` on all eight. Table and column checks stay in RELEASE_CHECKLIST step 5 (`has_table_privilege`, `has_any_column_privilege`). A passing check does not prove the whole API surface.

| Function | Before lockdown | After lockdown |
| --- | --- | --- |
| `public.run_gate(text,text)` | TRUE | FALSE |
| `public.file_run(jsonb,int)` | TRUE | FALSE |
| `public.run_gate_v2(text,text,text)` | TRUE | FALSE |
| `public.file_run_v2(jsonb,int,int)` | TRUE | FALSE |
| `public.board_rows(date,int,text)` | TRUE | TRUE |
| `public.run_gate_v3(text,text,text)` | TRUE | TRUE |
| `public.file_run_v3(jsonb,int,int)` | TRUE | TRUE |
| `public.contest_board_rows(text,text,date,int,text)` | TRUE | TRUE |

The three v3 functions and `board_rows` are TRUE from migration 2 onward. `anon` and `authenticated` are FALSE for all eight, before and after. Any function missing, any mixed value, or any unexpected result: STOP, and do not treat it as already applied. City filing does not open until the after-lockdown column is verified, including when the lockdown happened earlier.

## IP-hash cleanup

Confirmed by the operator: files `supabase/ops/ip_hash_cleanup.sql` and `supabase/ops/schedule_ip_hash_cleanup.sql`; function `gd_maintenance.expire_ip_hashes()` returning `depot_cleared` and `city_cleared`; up to 5,000 rows per store per call; locked rows skipped; job `gd-expire-ip-hashes` at `0 * * * *`. The operator SQL goes through separate review. Nothing here has been run on hosted.

**Policy:** clear `ip_hash` on `runs` and `contest_runs` rows older than one hour. Typical active retention is 1–2 hours. That is a target, not a deadline. The migrations alone do not expire hashes. The 10-minute rate-limit window is unaffected.

**Never:** delete scores, nicknames, player hashes or memos. No guarantee covers logs, backups or the backlog.

Approvals, each separate:
- **A.** Enable pg_cron on hosted.
- **B.** Install the operator function on hosted. Confirm with effective privileges that only `postgres` can execute it.
- **C.** A manual hosted run of the function. Not required. Use only if needed, with separate approval, and never as verification. It changes production rows.
- **D.** Schedule `gd-expire-ip-hashes`. The schedule runs automatically, so it needs its own approval.

Before the first v3 production filing deploy, A, B and D are required. C is not.

Timing: none of A, B or D before migration 2, since both `ip_hash` columns must exist. None before its own approval.

**Scheduled-tick evidence (required on this target, after D):**
- exactly one `cron.job` row named `gd-expire-ip-hashes`: active, owner `postgres`, database the current database, command `select gd_maintenance.expire_ip_hashes();`, schedule `0 * * * *`. Record its `jobid`;
- execution target: check `cron.use_background_workers` directly. `on` runs in this cluster; `off` connects to a verified loopback address or local server socket. In **both** modes require `nodename` = `cron.host` and `nodeport` = the server port. Populated fields alone do not identify the mode;
- the most recent scheduled tick for that `jobid`, after D, succeeded in `cron.job_run_details`, with no failure. A manual select or an old result does not count.

Stop on an unverified or mismatched target, no log access, a failed run, or an inconsistent schedule. No hosted manual invocation or test write is used as verification.

**Operator handoff (procedure only; not automated).** Before D, record a named release operator who owns these checks, with an explicit handoff to the next operator. The operator checks the first successful scheduled tick, then the next two hourly ticks, then daily. Investigate immediately any missed or failed run, an oldest eligible row older than two hours sustained, or growing lag.

**If a check fails after launch:** halt further rollout and escalate. Seek approval for C only if needed to drain bounded passes. Before concluding anything, check the eligible age and count: zero rows returned can mean the rows were locked. Get approval before fixing the job or re-enabling it. Any change to the job is made on its verified `jobid`, with its `active` flag only, through `cron.alter_job`; no command is given here. If retention cannot be maintained, pause filing through an approved build. Re-running the installer does not re-enable a disabled job.

Run rules: each operator SQL script runs as `postgres` in one transaction, stopping on the first error (for example `psql -X -1 -v ON_ERROR_STOP=1`, with credentials from `PGPASSFILE` where applicable). A run counts only with a successful exit status, not merely a final SELECT. Never put a password or database URL on a command line. The reviewer or owner re-verifies the target before any run. One operator session at a time, and never alongside a migration.

**Before any disable:** review the `cron.job` row (`jobid`, `jobname`, `database`, `username`, `nodename`, `nodeport`, `command`, `schedule`, `active`) and the execution target, as above. If any differs, or the target cannot be verified, stop. Disable only that `jobid`, with approval. Do not drop pg_cron or touch other jobs.

**Monitoring (read-only, after D).** Measure lag, not only the returned counts:
- per store, the age of the oldest row older than one hour with a non-null `ip_hash`, and the count of such rows;
- run status and timing for this job from `cron.job_run_details`.

Monitoring output carries counts, ages and job status only. Never print command output, IP hashes or player data. Do not assume a missed run, or a restored row, will be cleared on the next tick.

**After a backup restore:** a restore needs its own approval. Afterwards, re-review the job row and the function's grants before relying on cleanup.

## Local scheduler verification

Local only: a network-disabled PostgreSQL 17.12 with pg_cron 1.6.4, measured at the tick of 2026-12-14 05:00:00 UTC. Not hosted, not Vercel.

- Job `gd-expire-ip-hashes`, schedule `0 * * * *`, owner and database `postgres`: the run succeeded.
- One old `ip_hash` cleared in each store; zero overdue rows remained.
- Of 8 rows, all non-`ip_hash` fields were unchanged.
- Two eligible recent network filings were present before and after the run.
- `anon`, `authenticated` and `service_role` had no function execute and no schema usage on `gd_maintenance`.
- A rerun kept one job. The job review refused a disabled job and a differently named job.
- Additional local transaction on verified `gd-g1-isolated`, as role `postgres` (non-superuser, BYPASSRLS): 17 Depot and 1 City `ip_hash` values cleared; a retry cleared 0 and 0; all other data unchanged; both scripts reran; one job; rollback verified.
- The 05:00 tick preceded installer hardening; its function and job matched the final versions. The final scripts passed the G1 transaction above, rejected wrong hosts and ports in both modes, and ran successfully five times on an isolated Unix socket at an accelerated five-second interval before the hourly schedule was restored. Tested SHA-256: `ip_hash_cleanup.sql` `7f7775d9543a103501133fcee88bae7cba6496a085fef2809510b2d69e92f007`; `schedule_ip_hash_cleanup.sql` `6307aa6a800de0ceb0f7facff7f4e969e604ed6f91cf9ac96e40417f89cbc6e8`.

## Verification

GET only, on production:

- `GET /`: the Depot page loads.
- `GET /api/runs?date=YYYY-MM-DD`: the v3 board returns after deploy.
- After City is released: `GET /clean-city`, and `GET /api/runs?world=clean-city&date=YYYY-MM-DD&scenario=daily&simVersion=<City version in lib/worlds/catalog.ts>`. An unknown `world` returns 400.
- After an emergency rollback: `GET /api/runs?date=YYYY-MM-DD` on the old build shows v2 rows only.

No POST to production or Preview. The legacy `POST /api/runs` 400 is covered by `app/api/runs/route.test.ts`. Passing GET checks do not prove grants, ingress or the secret.

## Gates by stage

Record key names and the target only, never values. Stop on any drift.

| Check | Gate |
| --- | --- |
| Migration history and the single expected pending file | Before each migration |
| Effective grants | After each migration, and after lockdown |
| Trusted client-IP ingress; `RATE_LIMIT_SECRET` name present in Production | Before deploy |
| Preview privileged key absent; database separation | Before any Preview use |
| Rollback candidate: deployment ID, local isolated test | Before lockdown |
| Approvals A, B and D; cron target review; scheduled-tick evidence | Before the first v3 production filing deploy |
| Lockdown matrix, after-lockdown column | After lockdown, and before City filing opens |
| Local scheduler verification (above) | Before D |
