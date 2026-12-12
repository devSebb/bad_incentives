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
- **Limit.** Clearing storage can lose access to the nickname and local casebook. It does not delete filed scores.
- **Accounts.** Optional email/password, email verification, password reset, cross-device history and account deletion. Require verified guest ownership before linking progress; never use a matching nickname alone. Google sign-in can follow later. *(Proposed, M6.)*

## Progression

- Progress counts two things: **qualifying shifts** (valid ranked filings) and **distinct active UTC days**.
- There is no streak and no penalty. Five active days in one week count five. A skipped day costs nothing.
- Medals reward skill and casebook discoveries or resolutions. The Garage displays robot service records and earned cosmetic finishes, including a possible Founders Edition commemorating the competition win. Keep robot silhouettes readable and scores unchanged.
- Repeat filings with the same conditions and policy on one day add nothing. *(Proposed, M5.)*

## Worlds, routes and brand

- The **Depot** is the default world at `/`. *(Built, `app/page.tsx`, `components/HomeClient.tsx`.)*
- Other worlds use slug routes: `/clean-city`, `/factory`, `/hotel`, `/garden`, `/moonbase`, `/mars`, `/robot-nation`, `/algorithm`. *(Proposed.)*
- The player chooses a world. One world is active at a time, and switching changes everything together. See [WORLDS](WORLDS.md).
- The cream editorial isometric Depot is the landing and default. Today the hero mounts the live 3D Depot and falls back to the printed SVG (`components/landing/Depot.tsx`). *(Built.)*
- Brand tokens are in `lib/design.ts`: paper and ink, one accent at a time, mono numbers, and "Fig." frames. Worlds share this interface and voice and differ in art.

## Non-goals

- Nothing bought or earned changes a score or a rank.
- No login is needed to play or to rank.
- No streak penalties.
- No direct control of individual robots.
