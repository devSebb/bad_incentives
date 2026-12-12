# Roadmap

Milestones are ordered, not dated. A milestone is done when its acceptance gates are met and verified. Dated production state lives in [BASELINE](BASELINE.md). Process rules live in [ENGINEERING_STANDARDS](ENGINEERING_STANDARDS.md). Product intent is in [VISION](VISION.md). Agent rules are in [AGENTS.md](../AGENTS.md); the project [README](../README.md) is separate.

| ID | Milestone | Status |
| --- | --- | --- |
| M0 | Documentation baseline | Complete, reviewed 2026-12-11 |
| M1 | Leaderboard safety and reliability | Local implementation reviewed; hosted setup and post-deploy checks pending |
| M2 | Depot v3: conditions, forecast, appeals | Proposed |
| M3 | World selector and routes | Proposed |
| M4 | Clean City | Proposed |
| M5 | Progression | Proposed |
| M6 | Accounts | Proposed |
| M7 | Social | Proposed |
| M8–M14 | Seven further worlds | Proposed; see the table below |

## Rules for every milestone

- Any change that can alter a shift's outcome bumps `SIM_VERSION`.
- Migrations are additive first. Removals and lockdowns come only after the code that depends on them is deployed.
- Never send test writes to production or to an unverified database.
- Done means test, lint, typecheck and build have run and their results are reported.

## M0: Documentation baseline (complete)

Goal: one accurate set of product and process docs. Independent review approved the documentation, not a deployment.

Gates: these docs, [BASELINE](BASELINE.md), [ARCHITECTURE](ARCHITECTURE.md) and [ENGINEERING_STANDARDS](ENGINEERING_STANDARDS.md) exist, their links resolve, and they agree with each other. Every *Built* claim names a file that exists.

## M1: Leaderboard safety and reliability (local implementation reviewed)

**Release prerequisites.** The v2 filing path calls `run_gate_v2` and `file_run_v2`, which exist only in the pending migration `20261212000000_ip_rate_limit.sql`. The IP limit is not shipped on `main`. Provision a strong, random `RATE_LIMIT_SECRET` in Production only. Confirm Vercel provides the production markers and trusted client IP. Preview has a service-role configuration entry; its database is not verified as separate. Isolate or remove privileged Preview access before running untrusted branch code. An application guard cannot constrain a branch that changes the guard itself.

Required, in this order:

1. **Fail-closed write guard.** Allow submissions only on Vercel production (`VERCEL=1` and `VERCEL_ENV=production`). Local, preview and unknown environments must refuse writes before opening a database client or replaying a shift.
2. **No memos on the open board.** While submissions are open, the board returns no memo data at all. After close, it returns only the final memo. Scores, credits and loophole discoveries remain public.
3. **Submission validation.** Reject missing or incompatible `simVersion` before replay. Accept memo ticks only in `[0, SHIFT_TICKS)`. A closing-tick memo is never applied and must not be saved as the final policy.
4. **Labels.** "First filed" marks a player's first submission for a date and version. Percentile is taken over all filed runs for that board.
5. **SQL integration tests** against a disposable local Postgres for `run_gate_v2`, `file_run_v2`, grants and concurrent submits. Run separately from `pnpm test`, which mocks the database.
6. **Migration order.** Reconcile the target with [BASELINE](BASELINE.md). Never reapply recorded migrations. Verify environment readiness and review the pending migration before a separately approved release.
7. **Histogram accuracy.** Label the sample of up to 1,000 runs. Keep percentiles based on the full eligible run count, not the sample.

Also in M1:

- **Responsive framing** at 768×1024 and 844×390, checking HUD panels do not hide the depot or selected robot.
- **Suspend off-screen attract mode.** Stop both demo stepping and rendering when not visible, without changing ranked play.
- **Defer the coach.** Show results and filing controls before computing optional analysis. Separate deterministic assertions from the load-sensitive timing check documented in [the baseline](BASELINE.md).
- **Guest continuity.** Follow the [ownership decision](ARCHITECTURE.md#guest-ownership) for M6; a public tag and locally edited statistics are not evidence.

Gates: all items above, existing tests passing, and the GET-only post-deploy checks in ENGINEERING_STANDARDS.

**Local checks (2026-12-11).** In Chromium against a local production build, both 768×1024 and 844×390 kept the tracked robot and close button reachable with either tab open. On the landing page, scrolling the miniature out of view stopped animation-frame requests and WebGL draw calls. Scrolling back resumed rendering on the same canvas. With WebGL disabled, the fallback used no demo frames and the scored clock still advanced. These checks do not establish performance on physical phones.

**Readiness check (2026-12-11, read-only).** Production was still at `a327012` and a board GET succeeded. Supabase history matched through `20261211013907`. On `runs`, RLS was enabled with no policies; `loophole_stats` used invoker permissions. Neither `anon` nor `authenticated` could read either object or execute the three existing board RPCs. The service role retained broad privileges. The new IP column and both v2 RPCs were absent, as was the production rate-limit secret. Preview had general Supabase entries with no `dev` override. The Git provider flag alone does not establish that a push skips Preview. Recheck deployment triggers and target isolation before publishing.

Example: a submission with `simVersion` 1 is refused and files nothing. A board for a date with open submissions returns no memo field for any row.

Non-goals: no rule changes and no accounts.

## M2: Depot v3: conditions, forecast, appeals

- Named daily conditions for the Depot, shared by everyone on a UTC date.
- A forecast of the day's conditions, shown before the shift, with no lever recommendations.
- Unranked appeals, as described in [VISION](VISION.md).
- Polish the existing town: make weather legible, highlight physical evidence of incidents and improve robot expressions, lighting and sound without changing scored state.

Gates:

- **Rank reversal.** Hold the seed, candidate policies and all other inputs fixed. Vary only one forecast condition. Show that A earns strictly more profit than B in one run and strictly less in the other. Report both pairs of profits. Ties or different dates alone do not count. Separately check whether a reliable opening remains viable across a range of seeds.
- **No solutions in the forecast.** A test confirms the forecast output has no lever suggestions.
- **Appeals are isolated.** An appeal replays a stored incident, changes exactly one rule and writes to no board.
- Any outcome change bumps `SIM_VERSION`.

Example: rain favours policy X and the rush favours policy Y. Both stay viable, and neither wins every day.

Non-goals: no new worlds.

## M3: World selector and routes

Gates:

- `/` remains the Depot. Only released worlds get public slug routes and selector buttons.
- One selection drives the miniature, rules, interactive examples, levers, case files, forecast, board and play. Never show a previous world's score or rules during loading.
- Preserve the Depot's date-derived seed and existing casebook. Partition competitions by world, UTC date, scenario and rules version. Namespace case files by world.
- Only the selected world loads and simulates.

Verify with a second test fixture, including rapid switching and stale board responses. The first public switch to `/clean-city` comes in M4.

Non-goals: no content for a second world.

## M4: Clean City

Prototype [Clean City](WORLDS.md#clean-city) with two wards, two sweepers, one cup and one bin. Players should spot the handoff and change its incentive without orders. Ship only when the complete landing, compact phone view, simulation and independent rankings work without changing Depot results.

## M5: Progression and Robot Garage

Gates: qualifying shifts and distinct active UTC days are both counted. There is no streak and no penalty for a skipped day. Rewards are cosmetic or medals. Identical repeat filings on one day add nothing.

Example: five active days in a week unlock a finish in the Garage. A skipped day costs nothing. Replaying the same shift with or without the finish gives identical results.

## M6: Accounts

Gates:

- Email/password sign-up, email verification, password reset, synced history and account deletion work.
- Require verified guest ownership before transferring progress. A matching nickname never transfers history.
- Play and ranked filing work without an account.
- Google sign-in comes after these gates. It is not scheduled.

## M7: Social

Envisioned:

- **Async private challenges.** A player invites others to the same conditions on a date. Results compare later, privately. Challenges never write to a public board.
- **Weekly competition.** A recurring ranked event, scope to be written.

Gate: the scope is written and reviewed before the milestone starts.

## M8–M14: Further worlds

Each world ships as its own release, on the M3 seam, with its own `SIM_VERSION` and board. No world waits for another. Worlds are described in [WORLDS](WORLDS.md).

| Milestone | World | Gate, beyond the shared rules |
| --- | --- | --- |
| M8 | Factory | Each part counts once. Repeat scans add nothing. |
| M9 | Hotel | Satisfaction is measured across all arrivals. Rejected guests are counted. |
| M10 | Garden | Harvest and soil health are measured across seasons. Monoculture shows up in the measure. |
| M11 | Moonbase | Essential supplies are scored before storage. Storage capacity binds. |
| M12 | Mars | The settlement stays within food and oxygen limits. Wellbeing is measured. Company profit is not the objective. |
| M13 | Robot Nation | Public-service outcomes count. Contracts between organisations do not. |
| M14 | Algorithm | Community health is measured next to engagement. |
