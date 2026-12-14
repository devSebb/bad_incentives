# Release checklist: Clean City (`release/clean-city`)

Guest-only release. The Depot is at `/`. Clean City is at `/clean-city`. Its board can be read. City filing is closed until step 10 below. There are no accounts, sign-in, progression, Robot Garage, weekly event or private challenges. Players are identified by a per-browser guest id (`gd.player`). A nickname is a display name, not proof of identity. Clearing browser storage loses access to that guest's records.

This file lists steps. It does not record that any step has run. Every hosted step (Preview, environment, migrations, deploy, grants, lockdown, flag change, rollback) needs explicit approval.

Recovery, stop decisions, the local compatibility rehearsal and the IP-hash cleanup plan are in [RECOVERY](RECOVERY.md). Read it before any hosted step.

## Release notes

### Added

- Clean City at `/clean-city`: a board for each UTC date, with its own `SIM_VERSION` and board key. Its shifts are never shown on the Depot board, and the reverse holds.
- The Depot release's changes apply to this release too: daily conditions and forecast (`SIM_VERSION` 3 for the Depot), and the unranked appeal.

### Changed

- Filing for both worlds uses `POST /api/runs/v3`. The board is `GET /api/runs?world=&date=&scenario=&simVersion=`. Each board shows only its own world's rows.
- A City filing returns 403 ("Filing for this world is not open yet.") while `CLEAN_CITY_FILING_OPEN` is `false`.
- An unknown world returns 400 ("Unknown world").
- Filing limits: 10 per player or name and 40 per network bucket in 10 minutes, counted across both worlds and both stores.

### Removed

- `POST /api/runs`. It returns 400 with a reload message and files nothing for either world.

## Operator checklist (staged)

1. **Preview isolation.** The privileged Preview key was removed earlier (reported). Do not set it again. Preview's database is not verified as separate; verify that before any untrusted branch runs.
2. **Ingress and secret.** Confirm that Vercel production sets `VERCEL=1` and `VERCEL_ENV=production`, and that the trusted client-IP header is present (not verified yet). `RATE_LIMIT_SECRET` was provisioned in Production earlier (reported). Do not set it again. Verify the name only; never print values. It takes effect at the next deploy.
3. **Migrations 1 and 2 (verify only).** The Depot release applies both, so City normally finds both applied. Read-only check, against the complete seven-file history: the target's history must match all seven files exactly. Compare `20261212000000_ip_rate_limit.sql` and `20261212040211_contest_boards.sql` byte-for-byte with the approved `release/depot-v3` copies. Expect zero pending. Never compare a six-file prefix against a seven-file history. No push and no apply from City. Any mismatch or pending file: STOP and report.
4. **Cleanup schedule and lockdown status (read-only).** Verify the cleanup against the scheduled-tick evidence in RECOVERY: one active `gd-expire-ip-hashes` job, owner `postgres`, the most recent scheduled tick successful in `cron.job_run_details`, and the execution target verified. Check whether the shared lockdown (step 9) is already applied. If it is, verify the after-lockdown matrix in RECOVERY, read-only. Do not repeat the lockdown. Change nothing.
5. **Grants check (after each migration, before deploy).** `anon` and `authenticated` have no direct read of `runs` or `loophole_stats`, and no execute on `run_gate_v2`, `file_run_v2`, `board_rows`, `run_gate`, `file_run`. After migration 2, verify that only `service_role` among API roles can read and insert into `contest_runs`, read `contest_loophole_stats`, or execute `run_gate_v3`, `file_run_v3` and `contest_board_rows`. Check effective privileges on the target (`has_table_privilege`, `has_any_column_privilege`, and `has_function_privilege('service_role', …)` for the eight functions in the RECOVERY lockdown matrix), not just the local suite. Before lockdown, the four legacy functions must be TRUE; after lockdown, FALSE. The other four stay TRUE in both states. `anon` and `authenticated` are FALSE for all eight. A missing or mixed result: STOP. Before the v3 production filing deploy, cleanup requirements A, B and D and the scheduled-tick evidence in RECOVERY must be recorded.
6. **Deploy the release.** Filing for both worlds is `POST /api/runs/v3`. `POST /api/runs` must return 400, as covered by `app/api/runs/route.test.ts`; do not send a POST to production. `CLEAN_CITY_FILING_OPEN` stays `false` at this point. Record the deployment ID.
7. **GET verification, immediately after deploy and before any lockdown.** GET only, on production: `GET /`, `GET /clean-city`, and `GET /api/runs?date=YYYY-MM-DD` for the Depot and `GET /api/runs?world=clean-city&date=YYYY-MM-DD&scenario=daily&simVersion=<city version>`. Confirm each board returns only its own world's rows. Confirm an unknown world returns 400.
8. **Select and test a v3-compatible rollback, before lockdown.** Pick the candidate. Test the exact deployed source only against a verified local isolated database: it must file at `/api/runs/v3` and serve both boards. Never send a test POST to hosted or Preview. Record its deployment ID. The local rehearsal in RECOVERY does not replace this test. Do not use a build that only has `POST /api/runs`.
9. **Legacy writer retirement (one lockdown, shared by both releases).** Only after steps 7 and 8. Run it once, for whichever release reaches step 9 first; never repeat it for the other release. Remove `service_role` execute from `run_gate`, `file_run`, `run_gate_v2` and `file_run_v2`. Drop them in a later step, only after no deployed revision calls them. `board_rows` and the Depot read path stay. Re-run step 5 with the after-lockdown matrix. Afterwards, rollback is v3 only.
10. **Open City filing.** Only after step 9, a verified after-lockdown matrix (RECOVERY), and a fresh GET check. Change the constant `CLEAN_CITY_FILING_OPEN` in `lib/worlds/catalog.ts` to `true` in a separate, approved release. It is a code constant, not an environment variable. After that deploy, run production GET checks only. Do not file a test shift.

## Rollback

- The emergency fallback (Option 1 in RECOVERY, `a327012`) is allowed only if both conditions hold: City is not yet released, and step 9 has not run. It serves the Depot only and does not show v3 rows. Only `POST /api/runs/v3` returns 404; a fresh v2 client still files through `POST /api/runs`. It needs separate approval. After any such rollback, verify the v2 Depot board by GET only (`GET /api/runs?date=YYYY-MM-DD`): v2 rows, no v3 rows.
- After City is released, even with filing closed, a rollback must serve both boards (Depot through `board_rows`, City through `contest_board_rows`). A Depot-only build is not enough.
- Before step 9, the only build for v3 shifts is the one tested in step 8. After step 9, roll back only to a v3 build that calls `run_gate_v3` and `file_run_v3`. Never `a327012`, and never a build that calls `run_gate`, `file_run`, `run_gate_v2` or `file_run_v2`.
- To close City filing, redeploy an approved build with the constant `CLEAN_CITY_FILING_OPEN` set to `false`. This does not reopen the legacy writers. Once City is open, never roll back to a build without City routes.

## Verification

Run these by hand. No result is recorded in this file.

- `pnpm install --frozen-lockfile`, then `pnpm exec next typegen` on a fresh tree, before `tsc`.
- `pnpm test`, `pnpm lint`, `pnpm exec tsc --noEmit --incremental false`, `pnpm build`.
- SQL suite: `PG_BIN_DIR=<absolute bin dir> node --test supabase/tests/integration/run.mjs` (see [README](../README.md#verify-a-change)). N12–N14 cover Clean City fixtures and the retired legacy writers.
- API tests for the City route: `app/api/runs/handler.clean-city.test.ts` and `app/api/runs/v3/route.test.ts`.
- G1 self-test, no database: `pnpm exec tsx --conditions=react-server tests/filing/g1-selftest.ts`.
- G1 live harness: lead only, on an isolated local stack outside the repository. Never use a shared or hosted database.

## Not checked by this file

Hosted database state and grants, Vercel ingress, Preview isolation, production environment names, the deployed revision, and the live value of `CLEAN_CITY_FILING_OPEN`. Vercel rollback and production ingress are not covered by the local compatibility rehearsal in RECOVERY. Passing checks do not prove those.
