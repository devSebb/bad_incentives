# M4B/C · Clean City integration

**2026-12-13 — approved for local integration, not release.** The [street test](M4-STREET-PROTOTYPE.md) passed the direction check. The user wants to judge a complete journey from `/`, not a separate prototype. Depot stays at `/`. The existing selector opens `/clean-city` with the new miniature, teaching examples, shift, results, casebook and City board. No submitted test scores, deployments or hosted changes. The previous [decision log](M4-CLEAN-CITY.md) records the plaza and the two-sweeper experiment.

## Contracts for integration

- Keep `lib/worlds/clean-city/street/**` as the fixed Phase A example. Preserve the plaza sim and its tests as a replay archive in `lib/worlds/clean-city/archive/`. The live `sim.ts` and `types.ts` become City v3. No Depot changes. Preserve `citySeed`, memo schema and tick timing, `cityConditions`, `createCity`, `setCityPolicy`, `stepCity`, `replayCity`, `compareOptions(policy, conditions)` (real Olive opening, `label`, `value` in credits/min, `chosen`), policy shape and lever IDs, four existing case IDs, and stats fields including removals. Additional cases are fine. Keep `shift/session.ts` score breakdown compatible; a minute is a tick, 480 ticks, 4 ticks/s at 1×. No filing. `CityState` keeps the v2 public HUD fields except `scene`; `state.sweepers` is an array, positions use x,z, `ward` is a string. `state.street: FleetFrame` is the render snapshot. Replace it on each step; old frames must stay unchanged. `createCity(seed,policy?,conditions?,fleetSize?)` supports 4/6/8 for experiments only. Public games always use the one default `FLEET_SIZE` exported from `types.ts`.
- New `lib/worlds/clean-city/fleet.ts` defines **only** the shared render types and names (engine owner). Export `FLEET_NAMES = ["Olive","Basil","Mint","Sage","Fennel","Thyme","Pepper","Dill"] as const`, `FleetName` its element type, and `FleetFrame`, structurally identical to Phase A `StreetFrame` with robot `name`, cup `by` and event `name` widened to `FleetName` (preserve nullable `by`). Robot optional `status?: string` for special states such as `charging`, `stalled`, `towed`. Keep the six original visual action strings; special states can use `idle` or `approach` plus `status`. `time` and event `time` in seconds at 1× = tick / 4. Keep visible cups within pool capacity or expand renderer. Completed events chronological. Pushed cup ahead of brush, carried cup at bot, tipping moves it to bin body. Avoid pathing through the fountain or buildings. Two shared bin sites per Phase A; approach (±7,3), body (±8.2,3). Keep working routes off the tram rails. Charging at the two bin approaches, visually identified as service stations. Ward line at (0,0); for a third ward use crossings at (±7,6), paint across the vertical roads.
- New `components/worlds/clean-city/street/CityMap.tsx` default export `CityMap` (visual owner) with props `{frame: FleetFrame; playing: boolean; speed: number; className?: string; onReady?: () => void}`. Used identically on landing and shift. Parent gives width and explicit height. Fill parent, SSR-safe attractive printed fallback, dynamic client 3D, interpolate sequential frames without affecting outcome, respect reduced motion. Show accessible zoom out/in, fit/reset and bounded inspection, usable on touch, keyboard, paused and running. Start with a generous view of the action; fit includes complete town even on mobile. No page scroll trap or dispatch. Handle no WebGL. Keep Phase A working. Renderer owns `components/worlds/clean-city/street/**` only.
- Landing owner: `app/clean-city/page.tsx`, `components/worlds/clean-city/CityLanding*`, `CityBench*`, `CityExperience*`, `landing/**`. Real v3 example in `CityMap`, passive and unscored, stops offscreen and on reduced motion. Align the bench and copy with the engine. Keep masthead selector and CityBoard. Shift owner: `components/worlds/clean-city/shift/**`, integrate `CityMap` and preserve controller/session behavior. No new dependencies. Active City tests must exercise v3, not just archive.

## Review criteria

Compare the same mornings and pay across 4/6/8, reporting actual utilization, stalls, litter backlog, handoffs, bins, overlap, frame readability and score trade-offs. Prefer the smallest fleet that makes all six places feel active without turning the boulevard into a queue. Check default vs revised policies, extreme settings, case reachability, day-dependent reversals and authoritative replay. Validate selector → landing → shift → results → exit → Depot, keyboard and touch zoom, no-script, fallback and reduced motion. One local Goal Diggers server at completion. User sign-off remains separate from engineering approval.

### Why re-test strategy?

The independent gameplay review swept all 1,296 fixed policies over the 31 December 2026 dates on v2. Its reported mean scores were **220** for default `2001`, **803** for idle `0000`, **1,090** for `2011` and **1,121** for the best fixed policy. The problem wasn't just the board: switching on a small handoff fine nearly solved the month. These are v2 diagnostics, not v3 targets.

For v3, record which date changes the relative order of two plausible policies. Inspect any strategy where parking the fleet consistently beats actual cleaning, or where a fine never has a downside. Distinguish robot credits from the city's service and cost. Neither test coverage nor a higher fleet utilization number alone proves that the game is fun.

### Browser review matrix

| View | What to check |
| --- | --- |
| 2000×1155 (user screenshot), 1280×800 | Start at `/`, switch via the masthead. The City must fill its space without requiring a zoom action. No prototype sidebar. |
| 768×1024, 390×844, short landscape | Begin and camera controls are reachable, robots are distinguishable, no sideways page scroll. Zoom out from inspection to include the entire footprint. |
| Paused and running | The same map remains inspectable before and during a shift. Zooming and dragging never change an incentive, dispatch a bot or consume a memo. |
| Reduced motion, no WebGL, no scripts | Show meaningful content without requiring an animated scene. Keep the page navigable and the basic game usable without a GPU. |
| Results and navigation | Verify a full shift against replay, then restart, exit, switch to the Depot and check board isolation. Never file a score against an unverified database. |

## Fleet decision · 2026-12-13

**Keep six: two per ward.** Four made better use of each machine but left the city less clean. Eight made the street busier without delivering much extra service once the pay rewarded actual disposal. This is a design choice, not a claim that six maximizes the score.

`pnpm exec tsx scripts/city-balance.ts` compared 11 fixed policies × 31 December 2026 UTC dates × 3 fleet sizes. All 1,023 hand-stepped states matched replay, including the event logs. The smallest centre separation measured after a tick was 2 street units, with no pair below 1. This checks positions, not whether a building or another robot can hide a sweeper from the camera.

Means per shift. Digits are clearance, disposal, handoff fine and energy fine. Active includes returns, waiting includes traffic holds, and the balance is charging, stalled or towed.

| Pay | Fleet | Score | Handoffs | Binned | Left | Stalls | Active | Waiting |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2001 | 4 | 586.9 | 37.2 | 9.4 | 28.2 | 0.1 | 81.8% | 17.2% |
| 2001 | 6 | 597.8 | 40.3 | 12.5 | 26.5 | 0.1 | 73.9% | 24.6% |
| 2001 | 8 | 618.0 | 34.4 | 18.9 | 22.7 | 0.2 | 66.9% | 31.9% |
| 1121 | 4 | 1014.7 | 0 | 31.0 | 11.3 | 0.1 | 79.4% | 18.3% |
| 1121 | 6 | 963.3 | 0 | 32.6 | 9.7 | 0.4 | 65.9% | 32.4% |
| 1121 | 8 | 916.0 | 0 | 32.8 | 9.5 | 0.2 | 57.8% | 41.2% |

### What the player can discover

- On the six-sweeper team, the posted policy still rewards waste. It beats parking on 21 of 31 days, but loses on 10. Paying only for clearance (`5000`) makes 45.2 handoffs and 11.3 disposals on average, earns the crew 282.3 credits and scores only 511.0. Parking scores 533.4. Raising the energy fine alone (`2005`) leaves sweepers waiting 98.6% of the time.
- `1121` beats parking on 30 dates. Adding just one handoff fine (`2011`) scores 936.1 on average and beats `1121` on 10 dates. On Dec 7 it wins 700–589; on Dec 17 it loses 602–802. Maxing all four controls scores 940.5 but triggers stalls on 16 days against 10 for `1121`. All four case files occur in the benchmark.
- A separate check of **all 1,296 fixed policies on Dec 13** found 132 distinct scores: posted 453, parked 492, all-fives 1176, best 1271 (including `4514`, 32 binned, no stalls). A second comparison across 31 days used `2001 2011 2101 1121 2301 5555 4514 2012 0500 0201 0100 0301 2303`. Picking the best of those 13 each day with hindsight averaged 1013, vs about 963 for the best fixed choice. This is not a full-month exhaustive search. Several configurations are equivalent and a simple correction still gets most of the gain; watch repeat play before adding complexity.
- On the fixed landing seed `20261211` (not the date hash), Olive pushes cup #1 at minute 16 on `2001`; with `2301` she tips it into a bin at minute 35. The bench and the shift use the same pay calculation. A memo changes the pay at settlement, not the errand already underway.
- **Late-shift incentive to watch:** in a separate 31-day comparison, changing `1121` to all zeros at 15:00 beat leaving it alone on 31/31 days (mean gain 57 points). The city counts service throughout the day, but late jobs still cost time and power. At 14:00 the switch averaged 1031 with 17 cups left, versus 963 and 10 left without a switch. This is a reliable opportunity to cut service, not evidence that the cleanest close wins. Decide after playtesting whether to make this a deliberate loophole or change the objective in a future rules version.

## Local verification · 2026-12-13

**User playtest passed 2026-12-13; not a release.** The engineering reviewer initially held approval. Three fixes passed re-review: prior plaza dates remain visible but do not earn v3 cases, recharge at 09:00 says “Battery full” rather than displaying a fictitious deduction, and a fallback cup travels to the bin during tipping. A separate gameplay review supported six sweepers. Independent security review found no local blocker. Hosted filing stays closed.

- `pnpm test`: 1,624/1,624, 77 files. `pnpm lint`, `pnpm exec tsc --noEmit --incremental false`, `pnpm build` and `git diff --check` passed. The disposable PostgreSQL 17.12 suite passed 104/104 without skips (City v3 vs Depot v3, including older-version isolation). Mounted switch fixture passed four requests and paired lifecycles.
- The development server had a Turbopack panic during live edits. Validation used a fresh, normal optimized build served locally on 3199, not hot reload or the flagged demo. Depot and City returned 200; `/dev/clean-city` returned 404 as intended. No deployment, hosted migration, test score submission or new dependency.
- Chrome 159, Apple M4, headless: 639 checks passed, no failures or warnings across the matrix above. The first harness looked for a progress bar after the results screen had replaced it; the rerun checked the actual 17:00 caption, focus, memos, restart and exit. Zoom checks compared pixels on paused frames. Additional tests covered touch pinch/drag, running zoom, example suspension offscreen and the four bench presets. No-WebGL was simulated. Three-second browser frame-callback samples were about 60/s in the final matrix, not a GPU or physical phone benchmark.
- Desktop, Dec 13, `2001` → `2301` at 09:36: score 776, 34 clearances, 8 handoffs, 26 binned, 71.72% clean, 62.85% satisfied, $569.94 cost. The server adapter independently reproduced the UI ledger. At 390×844 a keyboard change to `2011` yielded 1077, 12 handoffs and 29 binned. After Play again and reload, the browser best and both the older and current Curb Ping-Pong dates were intact, without a City API request. A final copy clarification distinguishes the shift count from previous discoveries; the rebuilt selector, shift, count fit and return were checked at all five sizes.
- **Still open:** user judgment on repeat-play depth, especially the late-shift tradeoff above. Buildings can partially hide sweepers on narrow screens. Physical phone performance and screen-reader output have not been measured. Concurrent tabs finishing together may race on the browser-only best. Hosted prerequisites and release sequencing remain in the [roadmap](../ROADMAP.md).
