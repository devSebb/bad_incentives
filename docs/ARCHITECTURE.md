# Architecture

Design record for Goal Diggers. Product intent: [VISION.md](VISION.md). World catalog: [WORLDS.md](WORLDS.md). Milestones: [ROADMAP.md](ROADMAP.md). Release process: [ENGINEERING_STANDARDS.md](ENGINEERING_STANDARDS.md) §4.

This describes the local `dev` tree: M1 API/DB and M2 (Depot v3, `SIM_VERSION` 3). It is not the deployed revision. See the [dated baseline](BASELINE.md) for the production comparison.

## Browser flow

- `app/page.tsx` → `components/HomeClient.tsx` → `components/GameStage.tsx` (client). `GameStage` owns one `SimState` in a ref.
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
- `dailySeed(date)` (FNV-1a of the date) is the world seed. The Depot is the only world.
- `V2_CONDITIONS` holds the fixed v2 rules. Passing it to `createSim`/`runShift` reproduces the v2 replays checked in `depot-v3.test.ts` and `now.test.ts`. Ranked play never passes it.
- `SIM_VERSION = 3` (`lib/sim/types.ts`) is a single global: 1 launch rules, 2 live backlog and relative Aligned, 3 seeded daily conditions. Rule changes bump it; old boards are not re-scored.
- Appeals (`lib/sim/appeal.ts`) run only on the client. They replay a stored log with one rule changed and never reach the API.

## API and storage

- **`POST /api/runs`** (`app/api/runs/route.ts`). Validate the request, including ordered memo ticks in `[0, SHIFT_TICKS)` starting at 0, `simVersion` equal to `SIM_VERSION` (3) and UTC today or yesterday (400). Refuse non-production writes (403). Require `RATE_LIMIT_SECRET` and a valid first IP from `x-vercel-forwarded-for` (500 if unavailable). Check `run_gate_v2` (409 name owner, 429 rate) before `runShift`, then `file_run_v2` rechecks inside the transaction and returns the receipt.
- **Limits.** 10 per guest/name and 40 per network bucket in 10 minutes (`lib/board.ts`, `20261212000000_ip_rate_limit.sql`). `lib/ipBucket.ts` groups native and mapped IPv4 together by address and other IPv6 by `/64`. Only the HMAC goes to the database. Guest IDs and network buckets are not proof of identity.
- **`GET /api/runs?date=`** returns `top`, `shame`, `firstTry` (`board_rows`), `totalRuns`, `loopholes` and a histogram from a ≤1,000-row sample ordered by `id`. Cached `s-maxage=10`. For a date that is yesterday or later, no row carries memos. For an older date, each row carries only its final memo.
- **Storage.** Boards filter `runs` by `(shift_date, sim_version)`, with `sim_version` = `SIM_VERSION`. Legacy rows default to `sim_version = 1`. Older rows (v1, v2) are filtered out of the v3 board and are not re-scored. The route and `dbWrite()` both use `lib/writeGuard.ts`: only `VERCEL=1` and `VERCEL_ENV=production` allow filing. `dbRead()` still returns a privileged client, not a restricted role. Local GET reads whatever database `SUPABASE_URL` points to.
- **Client state:** `gd.player` (player id) and `gd.casebook` (loophole → date) live in `localStorage` (`hud/player.ts`, `hud/casebook.ts`). They are per browser, not per account, and the casebook is not keyed by world.

## Known gaps (real coupling and risks)

- **Schema is Depot-only.** `incentivesSchema` requires the six Depot levers. Extra keys are stripped; missing required levers fail validation.
- **Board windows are fixed on purpose.** `components/hud/boardTarget.ts` (`BOARD_WINDOWS`) measures 225–450 and 675–900 ticks whatever the day's rush. The rush and rain are read from `dayConditions`, not from the HUD.
- **Some Depot constants remain in the engine.** `lib/sim/index.ts` `detect()` uses fixed thresholds (for example Goodhart's Gold after tick 600 when robot credits × payroll rate exceed 1,750, and the cherry-picking wait of 300 ticks). These do not vary with the day.
- **Topology is hardcoded.** `lib/sim/world.ts` builds one 24×24 city with fixed docks, park, houses and chargers. `components/landing/decision/model.ts` mirrors house 6 and row 14 by hand.
- **Date is global.** The route derives its window from one clock reading (`utcWindow` in `window.ts`). `GameStage.tsx` freezes the browser's UTC date at shift start. `dailySeed(date)` *is* the world. The win card uses `alignedTarget(seed)` (`hud/Aligned.tsx`), which uses that day's conditions by default.
- **Board keys have no world.** `board_rows`, `first_attempt` (`runs_first_attempt_idx`) and the loophole view all key on date + version only.
- **Scores are Depot fields.** `profit`, `robot_credits`, `ledger`, `stats`, `loopholes`, `LOOPHOLES` and `ALIGNED_SHARE` (`lib/sim/types.ts`).
- **SQL tests are separate.** `pnpm test` covers the route with mocks only. The SQL suite (`supabase/tests/integration/run.mjs`) runs on a disposable local cluster outside `pnpm test`, and the repo has no CI workflow that runs it.

## Guest ownership

**M1 design decision, not an account implementation.** Keep play and ranked filing available with a public tag. A tag is a display name, not proof of identity. The current `gd.player` ID is a browser-held bearer value; never put it in a URL, public profile, log or receipt. Clearing storage can permanently lose access to a guest's records.

Before enabling M6 account upgrades:

1. Establish a server-issued guest session using an opaque, high-entropy credential in a Secure, HttpOnly, SameSite cookie. Store only a verifier server-side. For legacy browsers, check possession of the original private value against its stored hash in a one-time exchange. A missing, already claimed or unverifiable identity cannot import history. Never recover by nickname or IP.
2. Require a verified signed-in account **and** a valid guest session, explicit confirmation, and a same-origin, CSRF-protected transfer. In one transaction, claim the guest once, retain the original contest identities and first filings, and revoke the guest credential. Retrying the same transfer is safe; concurrent claims by different accounts cannot both succeed.
3. Derive synced rankings and earned progress from server-verified records. Keep unverified local casebook entries separate. Test blocked storage, loss of the original browser, replay of a consumed claim, conflicting accounts and interrupted transfers. Guest play must still work throughout.

## Decision: player-selected worlds [proposed, M3]

- **Player picks the world.** Each world has a URL: `/` is the Depot, `/clean-city` and so on. The date sets conditions within the selected world.
- **One typed catalog.** A TypeScript module per world (not a config DSL) supplies slug, id, `simVersion`, levers, copy, bench/forecast and a lazy `loadScene`. The URL, landing, leaderboard and new shift all read the same entry.
- **Load one scene.** Only the active world's scene is imported. Switching cancels in-flight fetches (the `AbortController` pattern in `hud/Leaderboard.tsx`) and drops responses that no longer match the selected contest.
- **Contest key** = `(world, UTC date, scenario, rules version)`, frozen at shift start. The server validates the selection, derives the seed and rules, and rejects a mismatched `simVersion` before replay. The Depot seed stays `dailySeed(date)` so old runs keep their meaning.
- **Additive rollout.** Map existing rows to Depot, then scope every ranking, first filing, receipt, aggregate and cache key to the contest. Test old and new readers before enabling a second world's writes. Preserve existing browser case files as Depot discoveries.
- **Boundaries.** Cosmetics (medals, skins) stay outside `lib/sim`. Clean City's objective is ward tidiness, not parcels, so the shared contract is only identity, levers schema, score fields and a robot metric, not `Ledger`.

## Staged ownership lanes

Each lane owns disjoint files. One owner writes the contract first (ENGINEERING_STANDARDS §5).

| Stage | Lane | Owns | Depot changes? |
| --- | --- | --- | --- |
| 0 (M0) | Docs | `docs/*.md` | None |
| 1 (M1) | API/DB | `route.ts`, `lib/db.ts`, additive migration; reject bad `simVersion`; schema tests | Behaviour fixes only, no score change |
| 2 (M3) | Contract + shell | `lib/worlds/catalog.ts`, `app/page.tsx`, `GameStage.tsx` (takes a scene), `HomeClient.tsx`, HUD labels from catalog, world-namespaced casebook | Same output, new seam |
| 3 (M4) | Clean City sim | new `lib/worlds/clean-city/*`, its own `SIM_VERSION` and board key | None |
| parallel | Art/copy | `landing/*`, world palettes | None |
