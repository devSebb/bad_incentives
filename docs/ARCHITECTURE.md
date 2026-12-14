# Architecture

Design record for Goal Diggers. Product intent: [VISION.md](VISION.md). World catalog: [WORLDS.md](WORLDS.md). Milestones: [ROADMAP.md](ROADMAP.md). Release process: [ENGINEERING_STANDARDS.md](ENGINEERING_STANDARDS.md) §4.

This describes the `release/guest-launch` branch: M1 API/DB, M2 (Depot v3, `SIM_VERSION` 3), the M3 world seam and the Clean City sim (`lib/worlds/clean-city/`). `RELEASED_WORLDS` lists the Depot at `/` and Clean City at `/clean-city`. City filing is closed while `CLEAN_CITY_FILING_OPEN` (`lib/worlds/catalog.ts`) is `false`. Production `main` is `56a3582` after guest-launch stage 1; City filing is still closed. The stage record is in [RECOVERY](RECOVERY.md) Status, and the [dated baseline](BASELINE.md) keeps the older production snapshot.

## Browser flow

- `app/page.tsx` → `components/HomeClient.tsx` → `components/worlds/WorldRoot.tsx` (selector and catalog lookup) → `components/worlds/depot/DepotExperience.tsx` → `components/GameStage.tsx` (client). `GameStage` owns one `SimState` in a ref. The page imports its own experience directly so the instructions are visible before hydration.
- **Attract.** `World` (`components/world/World.tsx`, dynamic, no SSR) renders the live attract sim behind `Hero` and `Sections`. `GameStage` observes the stage outside `WorldBoundary`. If WebGL fails, the static `components/landing/Depot.tsx` replaces the live demo and the demo clock stops. A failed renderer does not stop a scored shift.
- **Loop.** `GameStage.tsx` uses `components/stepClock.ts` to step the sim at 5 ticks/s × speed. Speed 2× is the default for a shift. In attract mode only, viewport intersection and document visibility gate both the clock and WebGL rendering. Resuming starts a fresh clock without catching up or replacing the canvas.
- **Results.** `components/hud/Coach.tsx` computes policy variants only when asked. The results, filing and restart controls do not wait for analysis.
- **Framing.** `components/world/framing.ts` and `components/hud/hud.module.css` share a 999px breakpoint. From 600–999px, either tab opens a scrollable left column. The opening view keeps the depot clear; following a robot centers it and pins its ID card on the right. Narrower phones use full-width panels.
- **Read path.** `World` reads `getState()` each frame. `Hud` (`components/hud/Hud.tsx`) checks for changes every **100 ms** and copies a snapshot if needed. Neither view mutates the live state directly: `step` and `issueMemo` do.
- **Begin.** `startShift` freezes the UTC date, calls `createSim(dailySeed(date), "running")` and shows that day's forecast (`dayConditions(seed)`, `forecast(seed)`). The shift starts paused at 09:00. Memo at tick 0 is free; later memos cost $25.
- **Sound.** Optional, off until the player clicks it (`components/world/SoundToggle.tsx`, `sound.ts`, `cues.ts`). It runs only in the interactive World during a scored shift, never in attract mode or the hero.
- **Clock.** `SHIFT_TICKS = 1800` (`lib/sim/types.ts`). Excluding pauses, 1× takes six minutes, 2× three and 3× two. Use `GameStage.tsx` for the actual playback multiplier.

## Sim lifecycle (`lib/sim/index.ts`)

- `createSim(seed, phase)` → `attract` (looping demo) or `running` (scored). For a scored run, `step()` advances until `tick >= SHIFT_TICKS`, then `finish()` sets `ended`.
- `lib/sim/core.ts` splits order generation (`orderRng`) from layout and robot randomness (`rngState`). This keeps the manifest independent of player actions. Drawing an extra random number for decoration would change replay; keep visuals outside both streams.
- `dayConditions(seed)` (`lib/sim/conditions.ts`) draws the day's conditions from a third stream, seeded from the day's seed, with its own state. It makes ten draws in a fixed order, used or not. Changing the order or count changes every day's conditions and needs a `SIM_VERSION` bump. Engine streams are not touched.
- `issueMemo` applies a memo; `runShift(seed, memos, conditions = dayConditions(seed))` replays headlessly and must match the client.
- `dailySeed(date)` (FNV-1a of the date) is the Depot's seed. Clean City derives its own seed (`citySeed` in `lib/worlds/clean-city/sim.ts`).
- `V2_CONDITIONS` holds the fixed v2 rules. Passing it to `createSim`/`runShift` reproduces the v2 replays checked in `depot-v3.test.ts` and `now.test.ts`. Ranked play never passes it.
- `SIM_VERSION = 3` (`lib/sim/types.ts`) is a single global: 1 launch rules, 2 live backlog and relative Aligned, 3 seeded daily conditions. Rule changes bump it; old boards are not re-scored.
- Appeals (`lib/sim/appeal.ts`) run only on the client. They replay a stored log with one rule changed and never reach the API.

## API and storage

- **Entry points.** Filing is `app/api/runs/v3/route.ts` (`POST`), shared by the Depot and Clean City. `app/api/runs/route.ts` exports `GET` (the board) and a `POST` that always returns 400 with a reload message, without reading the body. Filing and board logic is in `app/api/runs/filing-core.ts` (`filePost`, `readBoard`); `app/api/runs/handler.ts` supplies its production ports. Both routes pass `RELEASED_SERVER_REGISTRY` (`lib/worlds/server.ts`). The registry statically imports each released adapter (the Depot, and `lib/worlds/clean-city/server.ts`), and a request runs only the selected world's adapter. Only released worlds are in the registry, and each needs exactly one adapter.
- **`POST /api/runs/v3`** (`filing-core.ts` `filePost`, through `handler.ts`). The old `POST /api/runs` path is retired and returns 400 on purpose, so a server without the v3 rules cannot score a v3 shift. `world` (default `depot`) and `scenario` are optional. `simVersion` is required and must be a number equal to the world's version (400 otherwise). The world's adapter validates memos (ordered, in `[0, SHIFT_TICKS)`, starting at tick 0 for the Depot), and the date must be UTC today or yesterday (400). Refuse non-production writes (403). The guest launch reads no IP header and no `RATE_LIMIT_SECRET`; `ip_hash` is null. Call `run_gate_v3` (409 name owner, 429 rate) before the adapter's `replay`, then `file_run_v3` rechecks inside the transaction and returns the receipt. The response echoes the contest fields.
- **Superseded: the M1 v2 path.** `run_gate_v2` and `file_run_v2` (`20261212000000_ip_rate_limit.sql`) were the M1 filing RPCs. Current code calls only the v3 RPCs. The v2 functions remain defined in that migration and are not called by current code. Do not describe the v2 path as the current one.
- **Limits.** 10 filings per player in 10 minutes. With no player id, the nickname is the key. The v3 gate counts both `runs` and `contest_runs` across all worlds. There is no IP limit in the guest launch (null `ip_hash` skips it in SQL). `lib/ipBucket.ts` is retained; only its own test imports it. Guest IDs are not proof of identity.
- **`GET /api/runs?date=`** (optional `world`, `scenario`, `simVersion`; `simVersion`, if given, must equal the world's version). The response has `top`, `shame`, `firstTry`, `totalRuns`, `loopholes`, a histogram from a ≤1,000-row sample ordered by `id`, and the echoed `world`, `date`, `scenario`, `simVersion` and `seed`. Cached `s-maxage=10`. A `simVersion` that does not match the world is refused. For a date that is yesterday or later, no row carries memos. For an older date, each row carries only its final memo.
- **Storage.** The Depot daily board reads the legacy `runs` store through `board_rows` and `loophole_stats`, filtered by `(shift_date, sim_version)`. Every other contest reads `contest_runs` through `contest_board_rows` and `contest_loophole_stats`, filtered by `(world_id, scenario, shift_date, sim_version)`. Legacy `runs` rows default to `sim_version = 1`. Older rows are filtered out of the v3 board and are not re-scored. `contest_runs` has RLS enabled with no policies, and table privileges go to `service_role` only. The handler and `dbWrite()` both use `lib/writeGuard.ts`: only `VERCEL=1` and `VERCEL_ENV=production` allow filing. `dbRead()` still returns a privileged client, not a restricted role. Local GET reads whatever database `SUPABASE_URL` points to.
- **Client boards.** `lib/worlds/board.ts` accepts a board body only if its `world`, `date`, `scenario` and `simVersion` equal the requested contest. Each load aborts the previous request. A response is shown only while its request is current, and the view hides any snapshot whose key differs from the current contest (`components/worlds-board/useWorldBoard.ts`).
- **Client state:** `gd.player` (player id) lives in `localStorage` (`hud/player.ts`) and is per browser, not per account. Case files are world-namespaced: new Depot discoveries go to `gd.casebook.depot`, and pre-M3 `gd.casebook` data is read through, never written (`lib/worlds/casebook.ts`, `components/hud/casebook.ts`).

## Known gaps (real coupling and risks)

- **Schema is Depot-only.** The server's `incentivesSchema` (`lib/worlds/depot/server.ts`) requires the six Depot levers. Extra keys are stripped; missing required levers fail validation. Each world's memo schema belongs to its own adapter.
- **Legacy writer paths still exist.** `run_gate` and `file_run` (v1, `20261211013906_harden_runs.sql`) and `run_gate_v2` and `file_run_v2` (`20261212000000_ip_rate_limit.sql`) read and write only `runs`, and grant execute to `service_role`. Current code does not call them, but a `service_role` caller could, and they cannot see `contest_runs` names or filings. The SQL suite characterizes this (N7): after a legacy v2 filing double-claims a name, `file_run_v3` refuses both owners (PT409). They are retired in a separate lockdown, after the additive migration and deploy, and before any non-Depot filing (ROADMAP M4). The drafted retirement migration (`20261214055147_retire_legacy_writers.sql`) revokes their `service_role` execute; it is not applied.
- **Identity and limits are intended to be global.** `run_gate_v3` and `file_run_v3` check nicknames and limits across `runs` and `contest_runs` together. The same player may reuse its tag in any world; other players cannot claim it in any world. Player limits apply across worlds (SQL N6, N10c). The IP limit is dormant (N10e) and not used by the guest launch.
- **Board storage is split.** Depot daily stays in `runs`, keyed by date and version. Other contests use `contest_runs`, keyed by world, scenario, date and version. Any new Depot-only query must use the Depot store, not `contest_runs`.
- **Board windows are fixed on purpose.** `components/hud/boardTarget.ts` (`BOARD_WINDOWS`) measures 225–450 and 675–900 ticks whatever the day's rush. The rush and rain are read from `dayConditions`, not from the HUD.
- **Some Depot constants remain in the engine.** `lib/sim/index.ts` `detect()` uses fixed thresholds (for example Goodhart's Gold after tick 600 when robot credits × payroll rate exceed 1,750, and the cherry-picking wait of 300 ticks). These do not vary with the day.
- **Topology is hardcoded.** `lib/sim/world.ts` builds one 24×24 city with fixed docks, park, houses and chargers. `components/landing/decision/model.ts` mirrors house 6 and row 14 by hand.
- **Date is global.** The handler derives its window from one clock reading (`utcWindow` in `lib/worlds/utc.ts`). `GameStage.tsx` freezes the browser's UTC date at shift start. For the Depot, `dailySeed(date)` *is* the world's seed. The win card uses `alignedTarget(seed)` (`hud/Aligned.tsx`), which uses that day's conditions by default.
- **Depot board keys have no world.** `board_rows`, `first_attempt` (`runs_first_attempt_idx`) and the Depot loophole view key on date + version only. This is correct for the Depot's single world. `contest_runs` keys include `world_id` and `scenario`.
- **Scores are Depot fields.** `profit`, `robot_credits`, `ledger`, `stats`, `loopholes`, `LOOPHOLES` and `ALIGNED_SHARE` (`lib/sim/types.ts`). The server contract for other worlds (`ServerReplay`) asks only for a `score`, a `robotMetric`, a ledger, stats and loophole ids.
- **SQL tests are separate.** `pnpm test` covers the API with mocks only. The SQL suite (`supabase/tests/integration/run.mjs`) runs on a disposable local cluster outside `pnpm test`, and the repo has no CI workflow that runs it.

## Guest ownership

**M1 design decision, not an account implementation.** Keep play and ranked filing available with a public tag. A tag is a display name, not proof of identity. The current `gd.player` ID is a browser-held bearer value; never put it in a URL, public profile, log or receipt. Clearing storage can permanently lose access to a guest's records.

Before enabling M6 account upgrades:

1. Establish a server-issued guest session using an opaque, high-entropy credential in a Secure, HttpOnly, SameSite cookie. Store only a verifier server-side. For legacy browsers, check possession of the original private value against its stored hash in a one-time exchange. A missing, already claimed or unverifiable identity cannot import history. Never recover by nickname or IP.
2. Require a verified signed-in account **and** a valid guest session, explicit confirmation, and a same-origin, CSRF-protected transfer. In one transaction, claim the guest once, retain the original contest identities and first filings, and revoke the guest credential. Retrying the same transfer is safe; concurrent claims by different accounts cannot both succeed.
3. Derive synced rankings and earned progress from server-verified records. Keep unverified local casebook entries separate. Test blocked storage, loss of the original browser, replay of a consumed claim, conflicting accounts and interrupted transfers. Guest play must still work throughout.

## Decision: player-selected worlds [M3, stage 1 deployed]

- **Player picks the world.** Each world has a URL: `/` is the Depot, `/clean-city` and so on. Only released worlds have a route or a selector entry. Released now: `/` (the Depot) and `/clean-city` (the Clean City board, with filing closed by `CLEAN_CITY_FILING_OPEN`). The date sets conditions within the selected world.
- **One typed catalog, shared client and server.** `lib/worlds/catalog.ts` holds one definition per world (id, slug, scenario, `simVersion`, labels). The Depot is `slug ""`, route `/`. The client selector, the board URL and the server registry all read these entries. The shared catalog is identity only. It does not carry levers, copy or simulation code.
- **Route-specific experience, separate server adapter.** Each route supplies its own experience to `WorldRoot`. Do not import all worlds into the shared shell. The 3D scene loads lazily. The server registry (`lib/worlds/server.ts`) imports adapters statically and executes only the selected adapter. Worlds own their scenes, copy, levers and simulation; they need not share the Depot ledger.
- **Load one scene.** Only the active world's scene is imported. Switching cancels in-flight fetches and drops responses that no longer match the selected contest (`lib/worlds/board.ts`).
- **Contest key** = `(world, UTC date, scenario, rules version)`, frozen at shift start as a flat object (`contestFor`). The server validates the selection, derives the seed and rules, and rejects a mismatched `simVersion` before replay. The Depot seed stays `dailySeed(date)` so old runs keep their meaning.
- **Strict identity.** A board is accepted only if its flat `world`, `date`, `scenario` and `simVersion` match the request. A filing must send `simVersion` as a number.
- **Additive rollout.** The Depot's existing rows stay in `runs` and are read as the Depot contest. Other worlds write `contest_runs`. Ranking, first filing, receipt, aggregate and cache keys are scoped to the contest. Old and new readers are tested before a second world's writes are enabled. Existing browser case files are kept as Depot discoveries (`gd.casebook` read-through).
- **Boundaries.** Cosmetics (medals, skins) stay outside `lib/sim`. Clean City's objective is ward tidiness, not parcels, so the shared contract is only identity, levers schema, score fields and a robot metric, not `Ledger`.
- **Identity and limits.** A nickname is one identity across worlds, and player limits are shared across worlds (see Known gaps). Clean City's own board and version are separate (ROADMAP M4).

## Staged ownership lanes

Each lane owns disjoint files. One owner writes the contract first (ENGINEERING_STANDARDS §5).

| Stage | Lane | Owns | Depot changes? |
| --- | --- | --- | --- |
| 0 (M0) | Docs | `docs/*.md` | None |
| 1 (M1) | API/DB | `app/api/runs/route.ts` and `handler.ts`, `lib/db.ts`, additive migration; reject bad `simVersion`; schema tests | Behaviour fixes only, no score change |
| 2 (M3) | Contract + shell | `lib/worlds/catalog.ts`, `lib/worlds/server.ts`, `lib/worlds/board.ts`, `app/page.tsx`, `components/HomeClient.tsx`, `components/worlds/*`, world-namespaced casebook | Same output, new seam. The Depot keeps its own experience (`DepotExperience.tsx` wraps `GameStage`) |
| 3 (M4) | Clean City sim | `lib/worlds/clean-city/*`, its own `SIM_VERSION` and board key | None |
| parallel | Art/copy | `landing/*`, world palettes | None |
