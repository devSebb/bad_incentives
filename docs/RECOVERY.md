# Recovery and rollback runbook (guest launch)

Guest-only release. It deploys to one Vercel project (`bad-incentives`, production `main`) and one hosted Supabase project. The ordered steps are in [RELEASE_CHECKLIST](RELEASE_CHECKLIST.md). This file holds the checks, stop rules and fallbacks. Hosted changes need explicit approval; read-only GET and grants checks run inside the change they check and need no separate approval. This file is not approval.

## Status

Last recorded state. Recheck production, migration history and grants immediately before each hosted change.

| Item | Last recorded state |
| --- | --- |
| Production | `main` at `56a3582`, stage 1 deployed (Vercel project `bad-incentives`, deployment `dpl_74rVhtWRqXKfTAFUYvKgRRKgMNBe`, alias `bad-incentives.vercel.app` Ready). Previous: `a327012`, per [BASELINE](BASELINE.md) (11 Dec 2026). |
| Hosted migrations | Seven applied on production, history through `20261212040211_contest_boards.sql`: the five through `20261211013907_lock_runs.sql`, then migration A and migration B, each applied on its own and verified. Retirement migration `20261214055147_retire_legacy_writers.sql` is in the repo. It is not applied and not approved. |
| Legacy writers | On production, `service_role` can still execute `run_gate`, `file_run`, `run_gate_v2` and `file_run_v2`. Retirement is not applied. |
| Stage 1 GET checks | Production, 2026-12-14 UTC: `GET /` and `GET /clean-city` loaded, each board returned the correct daily v3 contest with zero runs, and an unknown `world` returned 400. |
| Preview | Not used by this release. |
| Fallback build | `56a3582` is the stage 2 fallback. In a local Chrome rehearsal against the isolated eight-migration stack using test ports, Depot filed successfully, City rankings loaded and City filing stayed closed. No hosted rollback has been run. |
| Local rehearsal, 2026-12-14 UTC | Verified eight applied versions through `20261214055147` and the full post-retirement matrix on `gd-g1-isolated`, separately from G1's file checks. `service_role` lost the four legacy permissions and retained v3 and both board reads. Both closed and open builds passed 128/128 self-tests and 7/7 G1 HTTP cases. This is not evidence of hosted retirement. |

## Matrix

Check `to_regprocedure` first. It must return null only for signatures marked "must not exist". For each existing function, check `has_function_privilege('service_role', <signature>, 'EXECUTE')` against the matrix. The same check for `anon` and `authenticated` must return FALSE.

| Function | Baseline | After A | After B | After retirement |
| --- | --- | --- | --- | --- |
| `public.run_gate(text,text)` | TRUE | TRUE | TRUE | FALSE |
| `public.file_run(jsonb,int)` | TRUE | TRUE | TRUE | FALSE |
| `public.board_rows(date,int,text)` | TRUE | TRUE | TRUE | TRUE |
| `public.run_gate_v2(text,text,text)` | must not exist | TRUE | TRUE | FALSE |
| `public.file_run_v2(jsonb,int,int)` | must not exist | TRUE | TRUE | FALSE |
| `public.run_gate_v3(text,text,text)` | must not exist | must not exist | TRUE | TRUE |
| `public.file_run_v3(jsonb,int,int)` | must not exist | must not exist | TRUE | TRUE |
| `public.contest_board_rows(text,text,date,int,text)` | must not exist | must not exist | TRUE | TRUE |

- **Baseline:** check only the first three rows. The v2 and v3 functions must not exist, and neither may the Clean City tables or views.
- **After A:** check the first five rows. The v3 functions and the contest tables must not exist.
- **After B:** check all eight rows.
- **After retirement:** check all eight rows, every time. Run the full matrix even if the four legacy functions already show FALSE before the retirement migration. Do not skip it.

Recorded on production: the After A and After B checks passed when each migration was applied (2026-12-14 UTC). The After retirement column has not been run.

Any missing function, unexpected value, or extra function where one must not exist is a stop.

## Browser-role, table and view checks

Run at the same points as the matrix. Check the columns that apply at that point.

- **Browser roles (`anon`, `authenticated`):** no table or column privilege (`has_table_privilege`, `has_any_column_privilege`) on `public.runs`, `public.loophole_stats`, and, after B, `public.contest_runs` and `public.contest_loophole_stats`. No execute on the functions in the matrix.
- **RLS:** enabled on `public.runs` and, after B, on `public.contest_runs`.
- **Views:** `public.loophole_stats` and, after B, `public.contest_loophole_stats` have `security_invoker = true`.
- **`service_role`, existing store:** compare effective grants with the pre-migration snapshot. `20261211010502_explicit_grants.sql` adds select, insert and delete on `public.runs` and select on `public.loophole_stats`; it does not revoke broader platform defaults. Production has all table privileges on both. Neither migration changes them.
- **`service_role`, new store (after B):** `public.contest_runs` has select and insert only. It has no update, delete or truncate. `public.contest_loophole_stats` has select only.
- **After A:** `runs.ip_hash` exists. It did not exist at baseline.

A passing check does not prove the whole API surface.

## Migration staging

Stage each migration the same way:

1. Create an empty directory outside the checkout. Put `supabase/config.jsonc` and `supabase/migrations/` in it, containing exactly the expected prefix. Check that the staged files match the reviewed copies byte for byte.
2. Dry-run with `--dry-run --skip-vault --remote=<explicit project ref>`. The flags come from the CLI help. `--workdir` points to the staged prefix, never to a checkout. It must list exactly one pending file. Any other count or name is a stop.
3. Apply only after the dry-run matches and the change is approved. One operator session at a time.
4. Run that migration's checks from the matrix before starting the next migration.

## Stop decisions

| Situation | Action |
| --- | --- |
| Dry-run does not list the expected single pending file, or a migration errors | Stop. Do not apply the next migration or deploy. Never reapply a recorded migration. |
| A matrix, browser-role, RLS or view check fails after a migration | Stop before the next migration or deploy. The migration is applied; say so. Do not describe it as not applied. Reconcile with approval. Do not roll the migration back. |
| Drift: the state differs from the expected column, in either direction | Stop. Do not treat the state as applied. Report the differing rows. |
| GET checks fail after the stage 1 deploy | Stop. Follow the fallback rules below. |
| Post-retirement matrix or checks fail | Stop. Do not open City filing. Follow the fallback rules below. |
| A City row appears on the Depot board, or a Depot row on the City board | Stop. Halt filing for the affected world and report. |

## Fallback rules

- **Before the retirement migration (stage 1 build, now deployed):** if the stage 1 build fails, roll back to the previous build only if that build files at `POST /api/runs/v3` and serves both boards. The previous build, `a327012`, cannot serve the Clean City board, so it is not a fallback once stage 1 is deployed. If no build qualifies, hold the current deployment and fix forward.
- **After the retirement migration:** fall back only to a build that calls `run_gate_v3` and `file_run_v3`, calls no legacy writer, and passes the full post-retirement matrix. The verified stage 1 build qualifies, provided it still passes that matrix.
- **No viable fallback:** stop and fix forward. Never revert to `run_gate`, `file_run`, `run_gate_v2` or `file_run_v2`, and never to `a327012`.
- **Closing City filing:** deploy an approved build with `CLEAN_CITY_FILING_OPEN = false`. This is a deploy, not an instant switch. It does not reopen the legacy writers.
- **City released:** no fallback may be a build without City routes.

## Verification

GET only, on production:

- `GET /`: the Depot loads.
- `GET /api/runs?date=YYYY-MM-DD`: the Depot board returns v3 rows.
- `GET /clean-city`: the Clean City page loads.
- `GET /api/runs?world=clean-city&date=YYYY-MM-DD&scenario=daily&simVersion=<City version in lib/worlds/catalog.ts>`: the City board returns only City rows.
- `GET /api/runs?world=unknown&date=YYYY-MM-DD`: returns 400.

No POST to production or Preview. Passing GET checks do not prove grants, ingress or the filing path.

## Archived: prior evidence and deferred retention

Not part of this launch. Kept for reference only. Do not treat any item here as a prerequisite or as evidence for this release.

- **Local rehearsal, 2026-12-14 UTC.** It compared `a327012` with `76a68db` against an isolated seven-migration stack, while the IP gate was still in place. Result: a v3 tab got 404 from the old server and no row was written; a fresh v2 client filed through `POST /api/runs`; an old v2 tab got 400 from the v3 server; the v3 tab replayed and filed through `POST /api/runs/v3`.
- **IP-hash retention (deferred, not needed for the guest launch).** `supabase/ops/ip_hash_cleanup.sql` and `supabase/ops/schedule_ip_hash_cleanup.sql` define `gd_maintenance.expire_ip_hashes()` and the job `gd-expire-ip-hashes` (`0 * * * *`). Nothing has run on hosted. Activating them would need pg_cron, the operator function, a schedule, their own approvals, and a new review. The migrations alone do not expire hashes. Never delete scores, nicknames, player hashes or memos as part of any cleanup.
