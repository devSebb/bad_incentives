# Release checklist: guest launch (`release/guest-launch`)

Guest-only release. The Depot is at `/` with its nickname board. Clean City is at `/clean-city`: it is playable, with its own readable board and local best. In stage 1, only Depot shifts can be filed, and filing is optional for players. City filing stays closed (403) until stage 2. There are no accounts, sign-in, progression, Robot Garage, weekly event or private challenges. Players are identified by a per-browser guest id (`gd.player`). A nickname is a display name, not proof of identity. Clearing browser storage loses access to that guest's records.

The game does not read or store player IP addresses. Filing sends null IP fields. Hosting provider logs are separate.

This file lists steps. Stage 1 is recorded as done below and in [RECOVERY](RECOVERY.md) Status. No stage 2 step has run. Rollback rules, the matrix and stop decisions are in [RECOVERY](RECOVERY.md).

## Approvals

- **Needs approval before it runs:** every hosted change. That means applying a migration, deploying, changing a flag, a lockdown, a rollback deploy, and any git commit, push, merge or deploy.
- **No separate approval:** read-only checks (GET requests and grants reads). Run them as part of the change they check, in the same step.
- **Never:** test POSTs or test shifts against production, Preview or a shared database.

## Before stage 1

- **Source.** Deploy only from `release/guest-launch`. Not `dev`, not a PR branch. Release directly to `main` after approval. No Preview step is part of this release.
- **Environment.** No environment variable changes.
- **Local checks.** Run the verification list at the end of this file on the exact commit being released.

## Stage 1: Depot v3 and read-only Clean City

**Status: done on production, 2026-12-14 UTC.** Migration A and migration B were each applied and verified on their own. The release was deployed from `main` at `56a3582` (deployment `dpl_74rVhtWRqXKfTAFUYvKgRRKgMNBe`), and the step 5 GET checks passed. Details are in [RECOVERY](RECOVERY.md) Status.

Run each migration as its own step. Do not apply both at once.

1. **Baseline (read-only, part of step 2).** Migration history must match the five files through `20261211013907_lock_runs.sql`. Run the baseline column of the matrix in RECOVERY. Stop on any drift.
2. **Migration A: `20261212000000_ip_rate_limit.sql`.**
   - Stage it, dry-run it, and confirm exactly one pending file. Approve, then apply.
   - Run the after-A column of the matrix and the browser-role checks in RECOVERY.
   - If any check fails, stop. The migration has been applied, so say so. Do not describe it as not applied. Reconcile with approval.
3. **Migration B: `20261212040211_contest_boards.sql`.** Only after migration A's checks pass. Stage, dry-run (exactly one pending file), approve, apply. Run the after-B column of the matrix, plus the table, RLS and view checks in RECOVERY. If any check fails, stop as in step 2.
4. **Deploy the stage 1 build.** Approve, then deploy. Record the deployment ID.
5. **GET checks, production, immediately after deploy:** `GET /`, `GET /clean-city`, `GET /api/runs?date=YYYY-MM-DD` (Depot board) and `GET /api/runs?world=clean-city&date=YYYY-MM-DD&scenario=daily&simVersion=<City version>` (City board). Each board returns only its own world's rows. An unknown `world` returns 400. If a check fails, stop and follow RECOVERY's stop rules.

Stage 1 ends with City filing still closed. The verified stage 1 build is the fallback for stage 2.

## Stage 2: retire the legacy writers, then open City filing

**Status: not approved. No stage 2 step has run.**

6. **Retirement migration (drafted, not applied, not approved).** `supabase/migrations/20261214055147_retire_legacy_writers.sql` revokes `service_role` execute from `run_gate`, `file_run`, `run_gate_v2` and `file_run_v2`. The disposable suite applies this same file in N14. The historical fixture `supabase/tests/integration/fixtures/retire_legacy_writers.sql` is no longer applied and must not be used for any hosted change. Drop the four functions only in a later change, after no deployed build calls them.
   - Immediately before retirement, verify the seven applied migrations through B, the **After B** matrix and the browser-role, table and view checks in RECOVERY. A staged dry run must list only the retirement migration. Earlier results do not count.
   - Apply only after explicit approval of this specific change. Stop on any failed or unexpected result, as RECOVERY's stop rules say.
   - Run the **full post-retirement matrix**, all eight functions, the browser-role checks and the table checks in RECOVERY. Run it even if the four legacy functions already show FALSE, because the check is the gate.
   - If any check fails, stop. Do not open City filing.
7. **Open City filing.** Only after step 6 passes. In a separate, approved change, set `CLEAN_CITY_FILING_OPEN` to `true` in `lib/worlds/catalog.ts` and deploy. It is a code constant, not an environment variable. Repeat the production GET checks from step 5. Verify `/clean-city` shows “Finish a shift to post your score with a nickname” instead of “Scores are local for now”. Do not file a test shift.

## Rollback

Rollback targets and the fallback rules are in RECOVERY. In short:

- Before step 6: the verified stage 1 build is the fallback.
- After step 6: fall back only to a build that calls the v3 functions and no legacy writer, and passes the post-retirement matrix. The stage 1 build qualifies.
- If no viable fallback exists, stop and fix forward. Never revert to a legacy writer.
- `a327012` (the production build before stage 1) is not a fallback once stage 1 is deployed, because it cannot serve the Clean City board.

## Verification

Run these by hand and report the results. No result is recorded in this file.

- `pnpm install --frozen-lockfile`, then `pnpm exec next typegen` on a fresh tree, before `tsc`.
- `pnpm test`, `pnpm lint`, `pnpm exec tsc --noEmit --incremental false`, `pnpm build`.
- SQL suite, isolated local cluster only: `PG_BIN_DIR=<absolute bin dir> node --test supabase/tests/integration/run.mjs`. See [README](../README.md#verify-a-change).
- API tests: `app/api/runs/handler.clean-city.test.ts`, `app/api/runs/handler.test.ts` and `app/api/runs/v3/route.test.ts`.
- G1 self-test, no database: `pnpm exec tsx --conditions=react-server tests/filing/g1-selftest.ts`.
- G1 live harness: isolated local stack only, never a shared or hosted database. Require exactly eight guest migrations, including `20261214055147_retire_legacy_writers.sql`. Test both the closed fallback and the open candidate.

## Not checked by this file

Hosted database state and grants, production ingress, the deployed revision, and the live value of `CLEAN_CITY_FILING_OPEN`. Passing local checks do not prove these.
