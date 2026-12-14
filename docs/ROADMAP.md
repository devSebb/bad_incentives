# Roadmap

Milestones are ordered, not dated. A milestone is done when its acceptance gates are met and verified. Dated production state lives in [BASELINE](BASELINE.md). Process rules live in [ENGINEERING_STANDARDS](ENGINEERING_STANDARDS.md). Product intent is in [VISION](VISION.md). Agent rules are in [AGENTS.md](../AGENTS.md); the project [README](../README.md) is separate.

| ID | Milestone | Status |
| --- | --- | --- |
| M0 | Documentation baseline | Complete, reviewed 2026-12-11 |
| M1 | Leaderboard safety and reliability | Local implementation reviewed; in guest-launch stage 1, GET checks passed (2026-12-14 UTC). No IP gate in the guest launch |
| M2 | Depot v3: conditions, forecast, appeals | Verified locally (`SIM_VERSION` 3); deployed in guest-launch stage 1 (2026-12-14 UTC) |
| M3 | World selector and routes | Stage 1 deployed. Depot at `/`; Clean City board at `/clean-city`; City filing closed by `CLEAN_CITY_FILING_OPEN` |
| M4 | Clean City | Read-only board deployed in stage 1; City filing closed until stage 2 |
| M5 | Progression | Proposed; deferred, not in this release |
| M6 | Accounts | Proposed; deferred, not in this release |
| M7 | Social | Proposed; deferred, not in this release |
| M8–M14 | Seven further worlds | Proposed; not in this release; see the table below |

## Rules for every milestone

- Any change that can alter a shift's outcome bumps `SIM_VERSION`.
- Migrations are additive first. Removals and lockdowns come only after the code that depends on them is deployed.
- Never send test writes to production or to an unverified database.
- Done means test, lint, typecheck and build have run and their results are reported.

## M0: Documentation baseline (complete)

Goal: one accurate set of product and process docs. Independent review approved the documentation, not a deployment.

Gates: these docs, [BASELINE](BASELINE.md), [ARCHITECTURE](ARCHITECTURE.md) and [ENGINEERING_STANDARDS](ENGINEERING_STANDARDS.md) exist, their links resolve, and they agree with each other. Every *Built* claim names a file that exists.

## M1: Leaderboard safety and reliability (local implementation reviewed)

**Release prerequisites.** The M1 filing path, as reviewed, calls `run_gate_v2` and `file_run_v2`, which were defined in migration `20261212000000_ip_rate_limit.sql` (applied on production in stage 1). The IP limit is not shipped on `main`. Superseded by M3: the current code calls `run_gate_v3` and `file_run_v3` (`20261212040211_contest_boards.sql`), not the v2 RPCs. The v2 functions remain defined in `20261212000000_ip_rate_limit.sql`. See M3 for the prerequisites that now apply. Superseded for the guest launch: there is no IP gate and no `RATE_LIMIT_SECRET`. The write guard (`VERCEL=1` and `VERCEL_ENV=production`) still applies.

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

## M2: Depot v3: conditions, forecast, appeals (deployed in guest-launch stage 1)

**Status.** Verified on local `dev`. Deployed in guest-launch stage 1 (`main` `56a3582`, 2026-12-14 UTC; see [RECOVERY](RECOVERY.md)). Independent review approved with a minor audio lifecycle caveat; security review found no ranked replay blockers. `pnpm test` passed 380 tests in 24 files. Lint, type checking and the production build passed.

What is built:

- **Daily conditions (v3).** Each UTC date has seeded conditions: payroll rate, power price, fragile share, hill share and premium, rush window and intensity, and rain or a dry day. They are the same for everyone on that date and come from their own stream (`lib/sim/conditions.ts`). Each day has a name (for example "Peak Tariff").
- **Fixed comparison hours.** The board still measures 10:00–11:00 and 12:00–13:00 (`components/hud/boardTarget.ts`). Those hours do not move with the day's rush.
- **Forecast.** Before the shift, the day's name and conditions are shown as facts. It never recommends levers or a policy.
- **Unranked post-shift appeal.** Replay a damaged-parcel decision with one incentive changed by one notch until the next memo or close. No additional memo, fee, score submission or casebook update.
- **Polish.** The town shows weather changes, incident marks and robot expressions. Sound is opt-in and game-only.
- **Old rules.** `V2_CONDITIONS` reproduces the fixed v2 rules for replays. Old v2 rows keep their version and are not re-scored. The board shows only `SIM_VERSION` 3 rows.

Gates and local evidence:

- **Rank reversal.** Tested in `lib/sim/__tests__/depot-v3.test.ts` with the 11 December seed and one forecast field changed at a time. Each pair is positive on both sides and swaps rank:
  - Rain (`331325` vs `330401`): dry $527.19 vs $372.40; rain 14:20–15:20 $280.30 vs $482.78.
  - Hill premium 1.0× → 1.4× (`040331` vs `350402`): $384.66 vs $134.25; then $103.16 vs $298.75.
  - Fragile share 35% → 50% (`200110` vs `300110`, one notch apart): $2,194.41 vs $1,944.72; then $1,825.59 vs $2,089.93. The base profits are above the $1,692 Aligned target, and the test also checks each side against its own day's target.
- **Reliable opening across seeds.** `200110` reaches Aligned on 28 of 30 December days under v3 at the unchanged 47%. It misses on 1 and 13 December. Under v2 it reaches Aligned on 29 of 30. This is a fixed-opening check, not a win rate.
- **No solutions in the forecast.** Forecast text and panel copy are checked against `HINT_WORDING` (`components/hud/ForecastModel.ts`, `ForecastEngine.test.ts`, `ForecastPanel.test.tsx`).
- **Appeals are isolated.** `lib/sim/__tests__/appeal.test.ts` and `components/hud/Appeal.test.tsx` check that the original shift is unchanged, that one rule changes, and that the component has no submit path.
- **v2 replay.** All 120 serialized results matched `bde10ca`: the 1–30 December seeds with openings `200110`, `350400`, `350402` and a fourth log (`300000` at tick 0, `100110` at 75, `210110` at 999).
- **Version bump.** Any outcome change bumps `SIM_VERSION` (2 → 3).

M2 adds no migration and no environment variable.

**Browser checks.** Chromium on a local production build: opening controls at 390×844, 600×400, 768×1024, 844×390, 1000×700, 1280×800 and 1440×900. In an accelerated shift on the 12 December seed, increasing the damage fine one notch in a keyboard-operated appeal changed Pip's parcel #14 decision from door to canal. The original $1,031 result stayed unchanged and no write was attempted. Also checked restart, rain, sound toggle and compact opening focus. Not a physical-phone performance test. The existing dev server on 3123 timed out; `/` and board GETs passed on the local production build.

Non-goals: no new worlds.

## M3: World selector and routes (stage 1 deployed)

**Status.** Built on `release/guest-launch` and deployed in stage 1 (`main` `56a3582`, 2026-12-14 UTC). `RELEASED_WORLDS` contains the Depot and Clean City (`lib/worlds/catalog.ts`). `/clean-city` serves the Clean City board. City filing is closed by `CLEAN_CITY_FILING_OPEN` (`lib/worlds/catalog.ts`), which is `false` in this build. While it is `false`, the server refuses City filings with 403.

What is built:

- **Catalog.** `lib/worlds/catalog.ts` holds one typed definition per world (id, slug, scenario, `simVersion`, labels). `contestFor` freezes a flat `{ world, date, scenario, simVersion }` contest. `contestKey` and `boardUrl` derive from that same object.
- **Selection by route.** `components/HomeClient.tsx` supplies `DepotExperience` to `components/worlds/WorldRoot.tsx` for `/`. The Depot owns its landing, `GameStage` and HUD. The landing renders immediately; the 3D scene loads lazily. The selector shows a label until a second route ships.
- **Server adapters.** `lib/worlds/server.ts` maps each released world to one adapter (`parseMemos`, `seedFor`, `replay`). The registry is statically imported. A request runs only the selected world's adapter. The Depot adapter (`lib/worlds/depot/server.ts`) keeps `dailySeed(date)` and stores in `runs` (`storage: "depot-legacy"`). Any other contest uses `storage: "contest"`.
- **Route.** Filing is `POST /api/runs/v3` (`app/api/runs/v3/route.ts`), the same route as the Depot. `POST /api/runs` is retired: it returns 400 with a reload message and does not read the body. `GET /api/runs` (`app/api/runs/route.ts`) serves the board. Both pass `RELEASED_SERVER_REGISTRY` through `app/api/runs/handler.ts` to `app/api/runs/filing-core.ts`. The filing route requires `simVersion` as a number equal to the world's version. `GET` accepts `simVersion` optionally, and if present it must equal the world's version. `world` and `scenario` are optional on both. `world` defaults to the Depot. A given `scenario` must match the world's scenario.
- **Identity and limits.** A nickname is one identity across worlds. The same player hash may reuse its tag in any world. Other players are refused (409) in every world. Player limits (nickname when there is no player id) count `runs` and `contest_runs` together, across worlds (`run_gate_v3`, `file_run_v3`). There is no IP limit.
- **Board identity.** `lib/worlds/board.ts` (`parseBoard`) accepts a response only when its `world`, `date`, `scenario` and `simVersion` equal the requested contest. `createBoardLoader` aborts the previous request, and `visibleBoard` hides any snapshot whose key differs from the current contest.
- **Casebook.** `lib/worlds/casebook.ts` writes new Depot discoveries to `gd.casebook.depot`. Pre-M3 `gd.casebook` data is read through and never written (`components/hud/casebook.ts`).
- **Storage.** Migration `20261212040211_contest_boards.sql` adds `public.contest_runs`, `contest_loophole_stats` and `run_gate_v3`, `file_run_v3`, `contest_board_rows`. Depot daily stays in `runs`. See [ARCHITECTURE](ARCHITECTURE.md#api-and-storage).

**Release prerequisites (in addition to M1's).** `20261212040211_contest_boards.sql` is additive and depends on `20261212000000_ip_rate_limit.sql`, which adds `runs.ip_hash`. `run_gate_v3` reads that column, so both migrations must be applied, in order, before the filing path can run. Both are applied on production (stage 1, see [RECOVERY](RECOVERY.md)). The repo has eight migration files. The eighth, `20261214055147_retire_legacy_writers.sql`, is not applied and not approved. The M1 readiness check (2026-12-11) found history through `20261211013907`; that is historical.

Gates:

- `/` remains the Depot. Only released worlds get public slug routes and selector buttons.
- One selection drives the miniature, rules, interactive examples, levers, case files, forecast, board and play. Never show a previous world's score or rules during loading.
- Preserve the Depot's date-derived seed and existing casebook. Partition competitions by world, UTC date, scenario and rules version. Namespace case files by world.
- Only the selected world loads and simulates.

Verify with a second test fixture, including rapid switching and stale board responses. The first public switch to `/clean-city` comes in M4.

**Verification status.** Stage 1 GET checks passed on production (2026-12-14 UTC). The local results below were recorded before deployment.

- Recorded earlier on `dev`: SQL suite `supabase/tests/integration/run.mjs`, checks N1–N11 including concurrency (N10a–e): 98/98 passed on PostgreSQL 17.12, local run by the lead.
- `pnpm test`: 798/798 in 37 files. Lint, TypeScript and production build passed. The exhaustive incident replay test exceeded 5 seconds twice; its timeout is now 30 seconds with unchanged assertions. Independent review approved the fixes; security review found no blockers.
- Chromium: the mounted two-world fixture passed with four requests and four matched mount/unmount pairs. Late loaders and responses did not replace the selected rules or scores. On the local production build, a mocked UTC date switch A → B → A kept the newest board. The Depot title and instructions remained visible with scripts disabled at 320, 390, 768 and 1280 px. With scripts enabled, the board loaded and the forecast opened at 09:00.
- The existing development server on 3123 timed out and held the dev lock. Local checks used `pnpm start` on 3199: `/` and board GETs succeeded, `/clean-city` returned 404 and its board request returned 400, both on `dev` before the Clean City route existed. No shared database writes, hosted checks or deployments.

Non-goals: no content for a second world.

## M4: Clean City

Prototype [Clean City](WORLDS.md#clean-city) with two wards, two sweepers, one cup and one bin. Players should spot the handoff and change its incentive without orders. Ship only when the complete landing, compact phone view, simulation and independent rankings work without changing Depot results.

Stage 1 deployed: Clean City is listed in `RELEASED_WORLDS` and its read-only board is served at `/clean-city`. City filing is closed by `CLEAN_CITY_FILING_OPEN` (`lib/worlds/catalog.ts`), which is `false` until stage 2 is approved and deployed. Before City filing opens, complete the rollout sequence and checklist below. Each hosted step needs explicit approval. The operator steps are in [RELEASE_CHECKLIST](RELEASE_CHECKLIST.md).

Status (2026-12-14 UTC): steps 1–3 and the GET checks passed in production. For step 4, the stage 1 fallback passed a local browser rehearsal against the isolated post-retirement stack; no hosted rollback was performed. All 120 disposable SQL tests passed, including N14 (upgrade) and N15 (fresh install). Steps 5 and 6 are not approved.

Rollout order:

1. Confirm the migration history and grants on the target. The guest launch has no Preview step and no IP or secret prerequisites.
2. Apply the two additive migrations in order, verifying effective grants after each: `20261212000000_ip_rate_limit.sql`, then `20261212040211_contest_boards.sql`.
3. Deploy the release that carries the shared filing route `POST /api/runs/v3`, with `POST /api/runs` retired. Run GET checks immediately after deploy.
4. Select and test a v3-compatible rollback, before any lockdown.
5. In a separate, later lockdown, remove `service_role` execute from the legacy writers `run_gate`, `file_run`, `run_gate_v2` and `file_run_v2`. Drop them only in a later step, after no deployed revision calls them. `board_rows`, `loophole_stats` and the Depot read path stay.
6. Only then set `CLEAN_CITY_FILING_OPEN` to `true`. Run production GET checks only.

Checklist:

- [ ] **Retire every legacy writer path** (step 5). N7 and N14 check the before and after states on disposable Postgres only. N14 applies the real retirement migration there, never to a hosted database. Verify effective grants on the target after lockdown.
- [ ] **Keep global identity and limits.** Names are one identity across worlds (N6), and player limits count both stores (N10c). N10e covers the dormant IP limit and is not a guest-launch gate. N12–N13 already use Clean City fixtures; keep them when the scope changes.
- [ ] **Confirm service-role grants.** `contest_runs` and `contest_loophole_stats` grant only to `service_role`. Check effective privileges on the target database, not only in the disposable suite.
- [ ] **Add a per-world `SIM_VERSION` and board fixture.** Clean City's rules get their own version. Old and new readers are tested together, and a Clean City row never appears on the Depot board or the reverse.
- [ ] **Run the SQL suite and the API tests** (`app/api/runs/handler.test.ts`) against the Clean City fixture, then the integrated checks in ENGINEERING_STANDARDS §2–3 on the merged branch.

## M5: Progression and Robot Garage (deferred, not in this release)

Gates: qualifying shifts and distinct active UTC days are both counted. There is no streak and no penalty for a skipped day. Rewards are cosmetic or medals. Identical repeat filings on one day add nothing.

Example: five active days in a week unlock a finish in the Garage. A skipped day costs nothing. Replaying the same shift with or without the finish gives identical results.

## M6: Accounts (deferred, not in this release)

Accounts are deferred. This release has no sign-in. Guest ownership rules that apply before any account work are in [ARCHITECTURE](ARCHITECTURE.md#guest-ownership).

Gates:

- Email/password sign-up, email verification, password reset, synced history and account deletion work.
- Require verified guest ownership before transferring progress. A matching nickname never transfers history.
- Play and ranked filing work without an account.
- Google sign-in comes after these gates. It is not scheduled.

## M7: Social (deferred, not in this release)

Envisioned:

- **Async private challenges.** A player invites others to the same conditions on a date. Results compare later, privately. Challenges never write to a public board.
- **Weekly competition.** A recurring ranked event, scope to be written.

Gate: the scope is written and reviewed before the milestone starts.

## M8–M14: Further worlds (proposed, not in this release)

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
