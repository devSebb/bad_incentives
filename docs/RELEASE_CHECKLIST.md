# Release checklist: Clean City (`release/clean-city`)

Guest-only release. The Depot is at `/`. Clean City is at `/clean-city`. Its board can be read. City filing is closed until step 10 below. There are no accounts, sign-in, progression, Robot Garage, weekly event or private challenges. Players are identified by a per-browser guest id (`gd.player`). A nickname is a display name, not proof of identity. Clearing browser storage loses access to that guest's records.

This file lists steps. It does not record that any step has run. Every hosted step (Preview, environment, migrations, deploy, grants, lockdown, flag change, rollback) needs explicit approval.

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

1. **Preview isolation.** Preview has a service-role configuration entry, and its database is not verified as separate. Isolate or remove privileged Preview access before any untrusted branch runs.
2. **Ingress and secret.** Confirm that Vercel production sets `VERCEL=1` and `VERCEL_ENV=production`, and that the trusted client-IP header is present. Set `RATE_LIMIT_SECRET` in Production only. Confirm names only; never print values.
3. **Migration 1 of 2.** Reconcile the target's migration history, then apply `20261212000000_ip_rate_limit.sql`. Do not reapply recorded migrations. Then verify effective grants on the target (step 5) before continuing.
4. **Migration 2 of 2.** Apply `20261212040211_contest_boards.sql`. Verify effective grants again before deploy.
5. **Grants check (after each migration, before deploy).** `anon` and `authenticated` have no direct read of `runs` or `loophole_stats`, and no execute on `run_gate_v2`, `file_run_v2`, `board_rows`, `run_gate`, `file_run`. After migration 2, verify that only `service_role` among API roles can read and insert into `contest_runs`, read `contest_loophole_stats`, or execute `run_gate_v3`, `file_run_v3` and `contest_board_rows`. Check effective privileges on the target, not just the local suite.
6. **Deploy the release.** Filing for both worlds is `POST /api/runs/v3`. `POST /api/runs` must return 400. `CLEAN_CITY_FILING_OPEN` stays `false` at this point.
7. **GET verification, immediately after deploy and before any lockdown.** GET only, on production: `GET /`, `GET /clean-city`, and `GET /api/runs?date=YYYY-MM-DD` for the Depot and `GET /api/runs?world=clean-city&date=YYYY-MM-DD&scenario=daily&simVersion=<city version>`. Confirm each board returns only its own world's rows. Confirm an unknown world returns 400.
8. **Select and test a v3-compatible rollback, before lockdown.** Pick the rollback build and test that it files at `/api/runs/v3` and serves both boards. Do not use a build that only has `POST /api/runs`.
9. **Legacy writer retirement (a separate, later lockdown).** Only after steps 7 and 8. Remove `service_role` execute from `run_gate`, `file_run`, `run_gate_v2` and `file_run_v2`. Drop them in a later step, only after no deployed revision calls them. `board_rows` and the Depot read path stay. Re-run the grants check (step 5).
10. **Open City filing.** Only after step 9 and a fresh GET check. Set `CLEAN_CITY_FILING_OPEN` to `true` in a separate, approved release. Then run production GET checks only. Filing is the only write that changes; GET checks confirm the City board.

## Rollback

- Before step 9, a rollback to a build without `/api/runs/v3` returns 404 for filing. Nothing is filed under the old rules, and no v3 shift is saved as v2. Use only the build tested in step 8 for v3 shifts.
- After step 9, roll back only to a build that calls the v3 RPCs and has `/api/runs/v3`. A build that calls `run_gate_v2`, `file_run_v2`, `run_gate` or `file_run` fails once their `service_role` execute is removed.
- To close City filing, redeploy the approved build with `CLEAN_CITY_FILING_OPEN` set to `false`. This does not reopen the legacy writers.

## Verification

Run these by hand. No result is recorded in this file.

- `pnpm install --frozen-lockfile`, then `pnpm exec next typegen` on a fresh tree, before `tsc`.
- `pnpm test`, `pnpm lint`, `pnpm exec tsc --noEmit --incremental false`, `pnpm build`.
- SQL suite: `PG_BIN_DIR=<absolute bin dir> node --test supabase/tests/integration/run.mjs` (see [README](../README.md#verify-a-change)). N12–N14 cover Clean City fixtures and the retired legacy writers.
- API tests for the City route: `app/api/runs/handler.clean-city.test.ts` and `app/api/runs/v3/route.test.ts`.
- G1 self-test, no database: `pnpm exec tsx --conditions=react-server tests/filing/g1-selftest.ts`.
- G1 live harness: lead only, on an isolated local stack outside the repository. Never use a shared or hosted database.

## Not checked by this file

Hosted database state and grants, Vercel ingress, Preview isolation, production environment names, the deployed revision, and the live value of `CLEAN_CITY_FILING_OPEN`. Passing checks do not prove those.
