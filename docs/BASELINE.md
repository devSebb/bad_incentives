# Depot baseline · 11 December 2026

Snapshot before Milestone 1, **not a release authorization**. Recheck the linked projects, branch heads, environment scopes and migration history immediately before any release.

## What is running

| Check | Observed |
| --- | --- |
| `git ls-remote --heads origin` and local refs | `main` and remote `main` at `a327012`. No remote `dev`. Local `dev` at `30e5cd9`, one commit ahead, no divergence. |
| Vercel project inspection and project metadata (GET) | Linked project `bad-incentives`, GitHub production branch `main`, production target `READY` at `a327012f`. Git provider `createDeployments` reported `disabled`. Do not assume a push deploys or that it is safe. |
| `supabase migration list --remote` | Linked `bad-incentives` production history matches the first five files through `20261211013907_lock_runs.sql`. **Pending:** [20261212000000_ip_rate_limit.sql](../supabase/migrations/20261212000000_ip_rate_limit.sql). History is not a live grants or schema audit. |
| Vercel environment names (Production and Preview) | Both list `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Neither listed `RATE_LIMIT_SECRET`. No values inspected. The preview database is not verified as separate. |

**Do not deploy this `dev` revision as-is.** Its POST handler requires the new `run_gate_v2` and `file_run_v2` functions and a production `RATE_LIMIT_SECRET`. These are not prerequisites for the older `main` handler. A successful leaderboard GET does not exercise either requirement.

1. Before publishing `dev`, prevent non-production writes to the shared database on the server. Verify refusal with mocks and exercise filing on an isolated database. Inspect branch deployment settings again.
2. Before a production release, check pending migration order and privileges, provision the secret through approved setup, and review the change. The additive migration must precede the code that uses it. Retire old RPCs only in a later release.
3. Follow the [release checklist](ENGINEERING_STANDARDS.md). No hosted changes or test submissions were made for this baseline.

## Reproduction

Local macOS, Node 26.8.1, pnpm 12.3.4, Next 16.5.1. `pnpm test` passed **116 tests in 10 files**. `pnpm lint`, `pnpm exec tsc --noEmit --incremental false` and `pnpm build` passed. The build includes `/dev/hud`, `/dev/hud/board` and `/dev/world`; the route prefix does not restrict access.

**Timing sensitivity:** during a repeat with lint and type checking running concurrently, the coach test in `lib/sim/__tests__/now.test.ts:117` took 201.67 ms against a 150 ms limit (115/116 passed). `pnpm test` alone passed 116/116 again without changes. Run timing checks in isolation and track this in M1; a passing retry is not a guarantee of frame responsiveness.

The local development homepage rendered. In the local production build a full browser shift at 3× matched the headless `350400` result below (UI rounded to a $381 loss). The local `/api/runs` GET returned 200 with three filed shifts at the time of testing. No POST was sent. Database-backed filing, concurrent writes and physical phone performance remain unverified.

### Replay to preserve

Use `runShift(dailySeed("2026-12-11"), memos)` on `dev` v2 with one tick-zero memo. Digits follow `LEVERS`: delivery, speed, distance, damage, energy, loss.

| Opening | Intact | Damaged at delivery | Lost | Profit |
| --- | ---: | ---: | ---: | ---: |
| `350400` | 79 | 0 | 9 | −$380.55 |
| `350402` | 82 | 5 | 0 | +$201.59 |

For a separate one-decision experiment, step `350400` to tick 44. At tick 45 (09:12), Nib chooses the canal for parcel 15; at 09:18 it is lost. Issue a memo changing only the loss fine to **1** at tick 44 instead: Nib delivers the crushed parcel at 09:20, and the customer gets a refund. This is a candidate unranked appeal, not a feature in the app.

### Balance and cost

- `pnpm balance --days 7`: 2,000 sampled policies plus three anchors per day, 1–7 December 2026. Across 14,021 shifts the script reported three different winning codes. Ties can hide equivalent policies. Aligned rates among the random sample ranged from 0.50% to 1.50%; these are **not** player win rates.
- In a separate fixed-opening comparison over 1–30 December seeds, `200110` reached Aligned on 29/30 days on v2 and 27/30 on experimental `engine-v3-wip` (`cb55b06`). Thresholds differ (47% vs 42% of manifest). Do not merge the experiment or treat this as a difficulty comparison. Look for forecast-dependent reversals between otherwise viable policies.
- Local Node timing for `222222`, 11 December seed, one opening memo, 10 warm-ups then 100 timed calls per function using `performance.now()`: `runShift` p50/p95 **2.87/3.96 ms**; `neighbours` **33.87/68.82 ms**. These exclude rendering and network time. Repeat on target devices before setting budgets.
