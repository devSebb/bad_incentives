# Roadmap

Milestones are ordered, not dated. A milestone is done when its acceptance gates are met and verified. Dated production state lives in [BASELINE](BASELINE.md). Process rules live in [ENGINEERING_STANDARDS](ENGINEERING_STANDARDS.md). Product intent is in [VISION](VISION.md). Agent rules are in [AGENTS.md](../AGENTS.md); the project [README](../README.md) is separate.

"Local" means the `dev` tree. "Hosted" is production as last recorded in the milestone sections and [BASELINE](BASELINE.md). Hosted state was not rechecked or changed for this update. Recheck before any release. Next gates are summaries; the milestone sections hold the full gates.

| ID | Milestone | Local (`dev`) | Hosted | Next gate |
| --- | --- | --- | --- | --- |
| M0 | Documentation baseline | Complete, reviewed 2026-12-11 | n/a (docs) | None |
| M1 | Leaderboard safety and reliability | Implementation reviewed | Not released. At the 2026-12-11 check, `RATE_LIMIT_SECRET` and migration `20261212000000` were absent | Release prerequisites and gates 1–7, then GET-only post-deploy checks ([M1](#m1-leaderboard-safety-and-reliability-local-implementation-reviewed)) |
| M2 | Depot v3: conditions, forecast, appeals | Verified (`SIM_VERSION` 3) | Not released. Adds no migration | Ship with the M1 prerequisites ([M2](#m2-depot-v3-conditions-forecast-appeals-local-implementation-not-released)) |
| M3 | World selector and routes | Built | Not released. Migrations `20261212000000` and `20261212040211` not applied at the last check (2026-12-11) | Apply both additive migrations in order and deploy the v3-RPC code, each with separate approval ([M3](#m3-world-selector-and-routes-built-not-released)) |
| M4 | Clean City | [M4B/C City v3](milestones/M4-LIVING-CITY.md) passed user playtest on 2026-12-13 | Not released. Filing closed | Separate release approval and hosted prerequisites |
| M5 | Progression and Robot Garage | [Locally verified](milestones/M5-GARAGE.md#local-verification) ahead of M4 release | None | Cleared to proceed with M6 locally; release separate |
| M6 | Accounts | [Isolated local checks passed](milestones/M6-ACCOUNTS.md#local-verification--13-december-2026) ([setup](milestones/M6-LOCAL.md)) | None | User playtest; hosted ownership and release gates remain |
| M7 | Social | Proposed | None | Scope written and reviewed |
| M8 | Factory | Proposed | None | Each part counts once; repeat scans add nothing ([table](#m8m14-further-worlds)) |
| M9 | Hotel | Proposed | None | Satisfaction measured across all arrivals ([table](#m8m14-further-worlds)) |
| M10 | Garden | Proposed | None | Soil and harvest measured across seasons ([table](#m8m14-further-worlds)) |
| M11 | Moonbase | Proposed | None | Essential supplies scored before storage ([table](#m8m14-further-worlds)) |
| M12 | Mars | Proposed | None | Food and oxygen limits; wellbeing measured ([table](#m8m14-further-worlds)) |
| M13 | Robot Nation | Proposed | None | Public-service outcomes count ([table](#m8m14-further-worlds)) |
| M14 | Algorithm | Proposed | None | Community health measured next to engagement ([table](#m8m14-further-worlds)) |

## Rules for every milestone

- Any change that can alter a shift's outcome bumps `SIM_VERSION`.
- Migrations are additive first. Removals and lockdowns come only after the code that depends on them is deployed.
- Never send test writes to production or to an unverified database.
- Done means test, lint, typecheck and build have run and their results are reported.

## M0: Documentation baseline (complete)

Goal: one accurate set of product and process docs. Independent review approved the documentation, not a deployment.

Gates: these docs, [BASELINE](BASELINE.md), [ARCHITECTURE](ARCHITECTURE.md) and [ENGINEERING_STANDARDS](ENGINEERING_STANDARDS.md) exist, their links resolve, and they agree with each other. Every *Built* claim names a file that exists.

## M1: Leaderboard safety and reliability (local implementation reviewed)

**Release prerequisites.** The M1 filing path, as reviewed, calls `run_gate_v2` and `file_run_v2`, which exist only in the pending migration `20261212000000_ip_rate_limit.sql`. The IP limit is not shipped on `main`. Superseded by M3: the current code calls `run_gate_v3` and `file_run_v3` (`20261212040211_contest_boards.sql`), not the v2 RPCs. The v2 functions remain defined in `20261212000000_ip_rate_limit.sql`. See M3 for the prerequisites that now apply. Provision a strong, random `RATE_LIMIT_SECRET` in Production only. Confirm Vercel provides the production markers and trusted client IP. Preview has a service-role configuration entry; its database is not verified as separate. Isolate or remove privileged Preview access before running untrusted branch code. An application guard cannot constrain a branch that changes the guard itself.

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

## M2: Depot v3: conditions, forecast, appeals (local implementation, not released)

**Status.** Verified on local `dev`, not deployed or merged. Independent review approved with a minor audio lifecycle caveat; security review found no ranked replay blockers. `pnpm test` passed 380 tests in 24 files. Lint, type checking and the production build passed.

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

M1's release prerequisites still apply. M2 adds no migration, and it does not clear the pending migration or the `RATE_LIMIT_SECRET` requirement in M1.

**Browser checks.** Chromium on a local production build: opening controls at 390×844, 600×400, 768×1024, 844×390, 1000×700, 1280×800 and 1440×900. In an accelerated shift on the 12 December seed, increasing the damage fine one notch in a keyboard-operated appeal changed Pip's parcel #14 decision from door to canal. The original $1,031 result stayed unchanged and no write was attempted. Also checked restart, rain, sound toggle and compact opening focus. Not a physical-phone performance test. The existing dev server on 3123 timed out; `/` and board GETs passed on the local production build.

Non-goals: no new worlds.

## M3: World selector and routes (built, not released)

**Status.** Built on `dev`; not deployed. At the M3 build, `RELEASED_WORLDS` contained only the Depot (`lib/worlds/catalog.ts`) and no `/clean-city` route existed. Since the M4 local work (2026-12-11), `RELEASED_WORLDS` also lists Clean City, and `app/clean-city/page.tsx` serves it. See M4.

What is built:

- **Catalog.** `lib/worlds/catalog.ts` holds one typed definition per world (id, slug, scenario, `simVersion`, labels). `contestFor` freezes a flat `{ world, date, scenario, simVersion }` contest. `contestKey` and `boardUrl` derive from that same object.
- **Selection by route.** `components/HomeClient.tsx` supplies `DepotExperience` to `components/worlds/WorldRoot.tsx` for `/`. The Depot owns its landing, `GameStage` and HUD. The landing renders immediately; the 3D scene loads lazily. The selector shows a label until a second route ships (the M4 local build links Clean City; see M4).
- **Server adapters.** `lib/worlds/server.ts` maps each released world to one adapter (`parseMemos`, `seedFor`, `replay`). The registry is statically imported. A request runs only the selected world's adapter. The Depot adapter (`lib/worlds/depot/server.ts`) keeps `dailySeed(date)` and stores in `runs` (`storage: "depot-legacy"`). Any other contest uses `storage: "contest"`.
- **Route.** `app/api/runs/route.ts` exports `GET` and `POST` and passes `RELEASED_SERVER_REGISTRY` to `app/api/runs/handler.ts`, which holds the logic. `POST` requires `simVersion` as a number equal to the world's version. `GET` accepts `simVersion` optionally, and if present it must equal the world's version. `world` and `scenario` are optional on both. `world` defaults to the Depot. A given `scenario` must match the world's scenario.
- **Identity and limits.** A nickname is one identity across worlds. The same player hash may reuse its tag in any world. Other players are refused (409) in every world. Player, anonymous and IP limits count `runs` and `contest_runs` together, across worlds (`run_gate_v3`, `file_run_v3`).
- **Board identity.** `lib/worlds/board.ts` (`parseBoard`) accepts a response only when its `world`, `date`, `scenario` and `simVersion` equal the requested contest. `createBoardLoader` aborts the previous request, and `visibleBoard` hides any snapshot whose key differs from the current contest.
- **Casebook.** `lib/worlds/casebook.ts` writes new Depot discoveries to `gd.casebook.depot`. Pre-M3 `gd.casebook` data is read through and never written (`components/hud/casebook.ts`).
- **Storage.** Migration `20261212040211_contest_boards.sql` adds `public.contest_runs`, `contest_loophole_stats` and `run_gate_v3`, `file_run_v3`, `contest_board_rows`. Depot daily stays in `runs`. See [ARCHITECTURE](ARCHITECTURE.md#api-and-storage).

**Release prerequisites (in addition to M1's).** `20261212040211_contest_boards.sql` is additive and depends on `20261212000000_ip_rate_limit.sql`, which adds `runs.ip_hash`. `run_gate_v3` reads that column, so both migrations must be applied, in order, before the filing path can run. The repo has seven migrations. The M1 readiness check (2026-12-11) found history through `20261211013907`; that check was not repeated for M3. Applying either migration needs separate approval.

Gates:

- `/` remains the Depot. Only released worlds get public slug routes and selector buttons.
- One selection drives the miniature, rules, interactive examples, levers, case files, forecast, board and play. Never show a previous world's score or rules during loading.
- Preserve the Depot's date-derived seed and existing casebook. Partition competitions by world, UTC date, scenario and rules version. Namespace case files by world.
- Only the selected world loads and simulates.

Verify with a second test fixture, including rapid switching and stale board responses. The first public switch to `/clean-city` comes in M4.

**Verification status.** Built; not released.

- Recorded: SQL suite `supabase/tests/integration/run.mjs`, checks N1–N11 including concurrency (N10a–e): 98/98 passed on PostgreSQL 17.12, local run by the lead.
- `pnpm test`: 798/798 in 37 files. Lint, TypeScript and production build passed. The exhaustive incident replay test exceeded 5 seconds twice; its timeout is now 30 seconds with unchanged assertions. Independent review approved the fixes; security review found no blockers.
- Chromium: the mounted two-world fixture passed with four requests and four matched mount/unmount pairs. Late loaders and responses did not replace the selected rules or scores. On the local production build, a mocked UTC date switch A → B → A kept the newest board. The Depot title and instructions remained visible with scripts disabled at 320, 390, 768 and 1280 px. With scripts enabled, the board loaded and the forecast opened at 09:00.
- The existing development server on 3123 timed out and held the dev lock. Local checks used `pnpm start` on 3199: `/` and board GETs succeeded, `/clean-city` returned 404 and its board request returned 400. No shared database writes, hosted checks or deployments.

Non-goals: no content for a second world.

## M4: Clean City (built locally on `dev`, not released)

**M4B/C (2026-12-13).** [Clean City v3](WORLDS.md#clean-city) is playable locally from the selector at `/` → `/clean-city`. The landing example, Olive’s decision bench and the 480-tick shift use the street simulation. Six sweepers work three wards. Players can inspect the map, not dispatch robots. Results, case files and the daily best stay in the browser. Public rankings are opt-in, GET only, and depend on the pending hosted contest store. See [ARCHITECTURE](ARCHITECTURE.md#clean-city-v3) for implementation details.

**Local evidence (2026-12-13).** The mounted world-switch fixture passed. Isolated PostgreSQL 17.12 passed 104/104, including N12–N14 with City v3 and Depot v3. These checks do not establish hosted readiness or final app test totals.

**Local integration accepted (2026-12-13).** [Evidence and follow-ups](milestones/M4-LIVING-CITY.md): 1,624 app tests, 639 browser checks, 1,023 fleet comparison replays. Six sweepers retained. User playtest passed; hosted release remains a separate decision.

### Earlier local evidence (not v3 sign-off)

**Phase A (2026-12-13).** The [street test](milestones/M4-STREET-PROTOTYPE.md#local-review) passed the direction check. Its opt-in `/dev/clean-city` route remains a fixed 22-second, two-sweeper comparison, not a scored shift. On that opening, bonus 0 produced two handoffs and two disposals; +3 through +5 put all four cups in bins.

**Plaza v2 (2026-12-12).** M4 [reopened](milestones/M4-CLEAN-CITY.md) after the local build passed engineering review but did not receive user sign-off on art and gameplay. No hosted database or deployment was checked or changed. The never-filed City v1/v2 engine and fixtures now live in `lib/worlds/clean-city/archive/`.

The v2 plaza had two wards, two sweepers and one bin. Olive’s opening cup at (46, 50) was the only litter before the first café wave (tick 36 at the earliest). The v2 battery fix stopped a sweeper mid-stride rather than crediting an unfunded delivery or dock. It held its cup through a 30-tick stall before a $60 tow.

Frozen examples, 11 December 2026, rules v2 (`lib/worlds/clean-city/archive/sim.test.ts`). Neither shift stalled:

- Default policy 2/0/0/1: score 720, case Curb Ping-Pong, 84 handoffs, 0 disposed.
- Corrected policy 1121 (clearance 1, disposal 1, handoff fine 2, energy fine 1): score 1598, case Verified Bin Run, 0 handoffs, 12 disposed.

**Integrated evidence (local `dev`, 2026-12-12, v2).** 1,209 tests in 51 files passed, plus lint, TypeScript, production build and diff checks. Reviewer and security auditor cleared the local changes. Both routes prerendered. The mounted world-switch fixture passed (four requests, four matching mounts and unmounts). Isolated PostgreSQL 17 passed 104/104, zero skipped, including N12–N14 for City v2 against Depot v3. No Depot simulation code changed.

The v2 wire check used a mocked database. A 10 December shift with a tick-35 policy change matched the hand-stepped result. Read back on 12 December, the board showed only the final memo. Other dates and version 1 stayed empty or were refused.

In Chromium, the City landing rendered without scripts at 320, 390, 768 and 1280px. The scene, clock and all levers fit together at 390×844, 768×1024, 1000×700 and 1280×800. At 320×640 and 844×390 some controls required vertical scrolling. In a December 12 shift, changing 2001 to 1121 at 09:35 yielded 1,304 points, 5 handoffs and 13 verified disposals, matching replay. Verified pause/resume, result focus, restart, exit and case dates. Depot GET worked; City showed its offline state on the expected 503. These checks used `next start` because an existing process held the dev lock. Physical-phone performance, screen-reader output and isolated HTTP filing were unverified.

### Release gates

**Filing is closed.** `RELEASED_SERVER_REGISTRY` opens filing for the Depot only. A valid Clean City `POST` returns 403 ("Filing for this world is not open yet.") before the write guard, so Vercel production refuses it too.

**Release order** (none done on a hosted database; each hosted step needs separate approval). Complete these in order before any non-Depot filing is enabled:

1. M1's prerequisites: `RATE_LIMIT_SECRET` set in production, and Vercel's production markers and trusted client IP confirmed.
2. Apply the additive migrations to the target, in order: `20261212000000_ip_rate_limit.sql`, then `20261212040211_contest_boards.sql`.
3. Deploy code that calls the v3 RPCs (already on `dev`).
4. In a separate later lockdown, remove `service_role` execute from the legacy writers `run_gate`, `file_run`, `run_gate_v2` and `file_run_v2`. Drop them only in a still later step, after no deployed revision calls them. `board_rows`, `loophole_stats` and the Depot read path stay. Then confirm the effective service-role grants on the target.
5. Open filing for `clean-city` in the registry. This is a code change, and it comes after steps 1–4.

Checklist:

- [ ] **Retire every legacy writer path** (order step 4). Hosted: not done. `run_gate`, `file_run`, `run_gate_v2` and `file_run_v2` write and check only `runs`, and are still granted to `service_role`. N7 still characterizes the legacy gap, so it passes against the pre-lockdown state. N14 rehearses the revoke after it on a disposable cluster only, using `supabase/tests/integration/fixtures/retire_legacy_writers.sql`, which is a rehearsal fixture and not a migration.
- [x] **Keep global identity and limits** (local SQL). Names are one identity across worlds (N6), and player and IP limits count both stores (N10c, N10e). N6 and N13 include Clean City fixtures.
- [ ] **Confirm service-role grants on the target.** The disposable suite checks that `contest_runs` allows `INSERT, SELECT` and `contest_loophole_stats` allows `SELECT` for `service_role`. The hosted target has not been checked.
- [x] **Per-world `SIM_VERSION` and board fixture** (local SQL). N12 checks that City and Depot boards, first filings and receipts stay separate even for the same UTC date, scenario and version (3). Neither world’s v1/v2 rows appear on its v3 board.
- [x] **Final integrated app checks.** 1,624/1,624 passed, including `app/api/runs/handler.clean-city.test.ts` and `lib/worlds/clean-city/wire.test.ts` (mocked database), separate from 104 isolated SQL checks.

## M5: Progression and Robot Garage

**2026-12-13.** User approved [local development](milestones/M5-GARAGE.md) ahead of M4 release. Local completions earn cosmetics but do not count as ranked filings. M4 hosted gates are unchanged.

Gates: qualifying shifts and distinct active UTC days are both counted. There is no streak and no penalty for a skipped day. Rewards are cosmetic or medals. Identical repeat filings on one day add nothing.

**Local review passed.** [Verification](milestones/M5-GARAGE.md#local-verification): 1,691 tests, 124 identical replays, both worlds through results → Garage → equip → return → replay. Five active UTC days unlock Service red, even across different weeks. User approved continuing to M6. Ranked confirmations exercised with mocks only.

## M6: Accounts

**Local status (2026-12-13).** Ready for user playtest, not release. [Verification](milestones/M6-ACCOUNTS.md#local-verification--13-december-2026): 2,126 application tests, 146 isolated SQL checks, two-device Chrome QA and independent engineering and security reviews. Setup and hosted gates: [M6-LOCAL](milestones/M6-LOCAL.md).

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
