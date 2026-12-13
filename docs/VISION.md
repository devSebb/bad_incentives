# Goal Diggers: Vision

Goal Diggers is a browser game about bad incentives. You don't control the robots. You set what they are rewarded for, then find out whether that is what you wanted.

Related: [ROADMAP](ROADMAP.md), [WORLDS](WORLDS.md), [BASELINE](BASELINE.md), [ARCHITECTURE](ARCHITECTURE.md), [ENGINEERING_STANDARDS](ENGINEERING_STANDARDS.md), [connected worlds](future/connected-worlds.md).

**Labels.** *Built* means it exists in the `dev` tree. Whether it is live in production is recorded in [BASELINE](BASELINE.md). *Proposed* means decided but not built. Anything unlabelled is Proposed.

## Core rules

- **Players never order robots.** They set incentives. Depot robots choose their own parcels and routes. *(Built, `lib/sim/decide.ts`.)*
- **Depot's competitive score is company profit.** Robots optimise credits. The separate Hall of Shame highlights high robot earnings at loss-making companies. *(Built, `components/hud/Leaderboard.tsx`.)*
- **The server decides the score.** A submission is a memo log. The server re-simulates it and ignores client totals. *(Built, `app/api/runs/route.ts`.)*
- **Replay is deterministic within a rules version.** The same seed and ordered memo log give the same result under the same rules (`lib/sim/index.ts`, `lib/sim/__tests__/sim.test.ts`). Version bumps keep stored boards separate. The server rejects a missing or mismatched `simVersion` before any replay or database call (`app/api/runs/route.ts`, mocked tests only).

## Modes

- **Ranked daily.** Everyone gets the same challenge per world and UTC date. Allow multiple filings within rate limits. Show the best result and the first filed result separately. Policies stay hidden on the public board until the date's submissions close. This is the only mode that writes to a public board. *(Local M1: `app/api/runs/route.ts`; first-filed behavior tested in `supabase/tests/integration/run.mjs`.)*
- **Classic.** Unranked replay of the same conditions on stable rules. Rules do not change, so it is the fair place to learn a policy.
- **Practice.** Unranked sandbox for experiments under any conditions. Never filed.

Built in the `dev` tree: the Depot's ranked daily flow (`components/GameStage.tsx`, `app/api/runs/route.ts`). Classic and Practice are Proposed.

## Conditions, forecast and appeals

Built in the local `dev` tree as Depot v3 (`SIM_VERSION` 3). Not released; see [ROADMAP](ROADMAP.md) M2.

- **Shared conditions.** Each UTC date has seeded conditions: payroll, power price, fragile share, hill share and premium, rush window and intensity, and rain or a dry day. Everyone on that date gets the same day. They are derived in `lib/sim/conditions.ts`; the rush and rain move with the day. The board's measured hours stay fixed at 10:00–11:00 and 12:00–13:00 (`components/hud/boardTarget.ts`). *(Built, local.)*
- **Forecast.** Shows the day's name and conditions as facts before the shift starts. It never recommends levers or predicts the best policy. *(Built, local.)*
- **Unranked appeal.** Replays a damaged-parcel incident from a finished shift with one rule changed. It is offered from the post-shift board, is not tied to a filing, and changes no board. *(Built, local.)*
- **Policy design.** Good play is a reliable opening plus an adaptation to each forecast. No single policy should win every condition. The rank-reversal tests show that one forecast field can flip which of two viable openings earns more. They do not establish the wider claim. *(Partly tested in M2.)*

## Identity and accounts

- **Guest.** A random id is stored in the browser (`components/hud/player.ts`, key `gd.player`). The server keeps only its hash. Ranked play needs no login. *(Built.)*
- **Limit.** Clearing storage can lose access to the nickname, local casebook and Garage records. It does not delete filed scores.
- **Accounts.** Optional email/password, email verification, password reset, cross-device history and account deletion. Require verified guest ownership before linking progress; never use a matching nickname alone. Google sign-in can follow later. *(Built and locally verified on the isolated M6 stack; not released, final acceptance pending. See [M6-ACCOUNTS](milestones/M6-ACCOUNTS.md#local-verification--13-december-2026) and [M6-LOCAL](milestones/M6-LOCAL.md).)*

## Progression

The [Robot Garage](milestones/M5-GARAGE.md) is an inspection bay, not a shop. Check each robot’s service record and fit a livery and optional accessory. Neither changes how robots work. *(Built locally, `components/garage/Garage.tsx`, `lib/garage/model.ts`.)*

- **Local progress.** Count distinct completed shifts across both worlds and distinct active UTC days. Two worlds on one day give two shifts but one day. Repeating the same timed memo log in the same contest adds nothing. No streak or penalty for skipped days.
- **Medals and liveries.** Factory and Signal blue are always available. **First shift** unlocks Founders Edition to mark the competition win, **Both worlds** unlocks After hours and **Five-day service** unlocks Service red.
- **Cases.** Two different cases in one world earn **Field investigator** and the Inspector pin. **Aligned incentives** (Depot) or **Verified bin run** (City) unlocks Laurel. Only finished shifts count, not demos, appeals or old casebook entries.
- **Ranked progress.** Count distinct filings and ranked UTC days separately. **On the record** requires a matching receipt from an accepted Depot filing, not a local finish or a board read. The browser record remains unverified and does not backfill an account.

## Worlds, routes and brand

- The **Depot** is the default world at `/`. *(Built, `app/page.tsx`, `components/HomeClient.tsx`.)*
- **Clean City** at `/clean-city` (`app/clean-city/page.tsx`) asks whether a cleaner ward means a cleaner city. On the decision bench, change the pay and see why Olive might push a cup into the next ward instead of taking it to a bin. In the shift, the city measures cleanliness, resident satisfaction and costs, not robot pay. Results stay local; filing is closed. *([M4B/C](milestones/M4-LIVING-CITY.md) passed the local user playtest; not released.)*
- Other worlds use slug routes: `/factory`, `/hotel`, `/garden`, `/moonbase`, `/mars`, `/robot-nation`, `/algorithm`. *(Proposed.)*
- The player chooses a world. One world is active at a time, and switching changes everything together. See [WORLDS](WORLDS.md).
- The cream editorial isometric Depot is the landing and default. Today the hero mounts the live 3D Depot and falls back to the printed SVG (`components/landing/Depot.tsx`). *(Built.)*
- Brand tokens are in `lib/design.ts`: paper and ink, one accent at a time, mono numbers, and "Fig." frames. Worlds share this interface and voice and differ in art.

## Non-goals

- Nothing bought or earned changes a score or a rank.
- No login is needed to play or to rank.
- No streak penalties.
- No direct control of individual robots.
