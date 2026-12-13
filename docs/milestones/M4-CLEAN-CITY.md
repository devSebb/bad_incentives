# M4 Clean City: reopened plan

Decision and verification log. The milestone's historical record (the v2 build, its checks and its hosted gates) stays in [ROADMAP](../ROADMAP.md#m4-clean-city-built-locally-on-dev-not-released). Product intent is in [VISION](../VISION.md), the world design in [WORLDS](../WORLDS.md#clean-city).

## Status

**Update, 2026-12-13:** The user accepted the visual direction and approved [full local integration and validation](M4-LIVING-CITY.md), including v3 scoring and the 4/6/8 fleet comparison. The original plan below records the earlier gates, not current restrictions on local work. User approval of the finished game and all release steps are still pending.

- **M4 is reopened (2026-12-12).** The v2 build (rules `SIM_VERSION` 2) passed engineering review as a local baseline. It fails the user's art and gameplay sign-off.
- **Keep both existing routes.** `/` stays Depot v3. `/clean-city` stays Clean City v2 with filing closed.
- **Phase A built locally (2026-12-13).** [Run the street test](M4-STREET-PROTOTYPE.md#local-review). It is not scored, filed or released. User visual sign-off is pending.
- **Gated:** Phase B needs the user's visual sign-off on Phase A. Phase C needs Phase B and the checks in this document.
- **M5 is on hold** until M4 is released.
- **No hosted change** is made or planned by this document. The hosted release steps in ROADMAP M4 still apply in full.

## Decision log

| # | Date | Decision | Source |
| --- | --- | --- | --- |
| D1 | 2026-12-12 | Clean City should feel like a living city, not a chessboard. Real roads, districts, turns and street life. | User |
| D2 | 2026-12-12 | v2 is reopened. It is not released and fails the art and gameplay sign-off. Its historical checks stay as recorded. | User; ROADMAP M4 |
| D3 | 2026-12-12 | Keep the cream editorial look and the Mediterranean charm. Make the mechanics readable: clear brush and hopper, versus a cup pushed along the curb. | Art and gameplay review (lead-reported; reports not in this repo) |
| D4 | 2026-12-12 | Players set incentives and never order bots. Visual life stays out of the score: no rendering, cosmetics or wall-clock time in a scored decision. | VISION core rules; WORLDS shared contract |
| D5 | 2026-12-12 | Phase A is approved: a local prototype, not scored or filed. Its scope is set out below. | User |
| D6 | 2026-12-12 | Phase B proposes six bots and six neighbourhoods in three wards, with timed sources and shared bins. Overflow trucks and similar ideas are hypotheses, not commitments. | User; lead proposal |
| D7 | 2026-12-12 | Phase C covers balance, cases, landing copy and replay v3 fixtures, with v2 archived. It needs validation and independent review before any release. | Lead proposal |
| D8 | 2026-12-12 | M5 waits for M4's release. | ROADMAP (M5 gates unchanged) |

**Measured v2 baseline.** Replayed all 31 UTC dates from 2026-12-01 through 2026-12-31 with `createCity(citySeed(date))`, default pay `2001`, no further memos, 480 calls to `stepCity` per day:

- Every measured shift ended with zero disposals.
- 2,307 handoffs in total, 55–88 per shift (mean 74.4).
- In all 31 openings both sweepers stayed on `y = 50` for the first 35 ticks with one cup and four handoffs. The landing sample uses a separate fixed seed and loops just those first 35 ticks.

The goal is not a particular handoff count. A player should see two different outcomes **under the same pay**, and understand which street changed when they replay with a different bonus.

## Phase A: local prototype (built)

Goal: show the bin-versus-push choice on a living, readable city, before any scored rule changes. See the [street map and prototype contract](M4-STREET-PROTOTYPE.md).

Scope:

- Route `/dev/clean-city`, local only. It is not linked from the release routes.
- Full six-neighbourhood footprint: Café Row, Market Square, Old Town, Central Station, Fountain Gardens and Municipal Yard. Phase A's live area is two adjoining neighbourhoods, **Café Row** and **Market Square**.
- Two autonomous bots, the same pay each.
- One bonus slider. Its comparison replays the same opening (same cup, same start), so only the slider changes the result.
- Bin versus shove on the same cup: one opening cup can be carried to a bin or pushed along the curb. Show both paths on that cup.
- Costs and durations come from route length, not fixed per task.
- Visible life: walkers, a fountain, off-peak trams and similar background movement. None of it is scored.
- Phone and desktop layouts.

Not in Phase A: scoring, filing, the casebook, the board, any `/api/runs` call, new dependencies, migrations, and any change to v2 scored rules or the `/clean-city` route.

Acceptance (all required before the user's visual gate):

- [x] `/dev/clean-city` renders from an opt-in local production build with no console errors.
- [x] Layout checked at 390×844, 768×1024, 1280×800 and 844×390. The rail scrolls in short landscape.
- [x] Six neighbourhoods are drawn; only Café Row and Market Square generate jobs.
- [x] Two autonomous bots, equal pay, no orders. All six bonus settings replay the same fixed morning without random inputs.
- [x] Short and long routes have different time costs. Cup #1 starts at the same spot and can be pushed or binned.
- [x] Life on/off produces identical events, remaining cups and tallies at bonus 0 and +3 (`actors/StreetLife.test.tsx`).
- [x] No POST, `/api/runs` call or casebook write from the prototype (request guard and recursive source test).
- [x] City v2 frozen results pass: December 11 default 720, corrected 1121 policy 1598. Existing routes still serve Depot and the plaza.
- [x] Local engineering checks and independent review (below).

## Gate: user visual sign-off (before Phase B)

Phase B does not start until the user has seen Phase A on the local build and approved it in writing. The user decides the criteria; the planned review (art and gameplay, UX, reviewer) gives input, not sign-off.

## Phase B: proposed, not approved

Proposal only. Requires the Phase A gate and a fresh decision from the user.

- Six bots, one per neighbourhood, grouped into three wards.
- Six neighbourhoods active: Café Row, Market Square, Old Town, Central Station, Fountain Gardens, Municipal Yard.
- Multiple timed cup sources, including café waves.
- Shared bins between neighbourhoods.

Hypotheses to test, not commitments: an overflow truck, bin capacity limits, and a handoff fine that depends on ward. Each needs a rules decision before it counts.

Acceptance (proposed): the user's visual gate on Phase B, plus route-based cost and duration checks as in Phase A.

## Phase C: balance, release readiness (planned)

Scope:

- Balance: default-policy behaviour is no longer dominated by zero disposals and repeated handoffs. Targets are an open decision (O5).
- Cases: revisit the four case files so each matches a visible pattern.
- Landing: update copy and examples to the living city.
- Replay v3 fixtures: new frozen replays under Clean City `SIM_VERSION` 3. The v2 archive stays as-is, so archived v2 results still reproduce (`ENGINEERING_STANDARDS` §1, §3).
- Validation: the full check list, including the SQL suite where it applies.
- Independent review before release.

Hosted release, unchanged and still gated. Complete ROADMAP M4 release order steps 1 to 5 in order, each with separate approval:

1. M1 prerequisites: `RATE_LIMIT_SECRET` set in production; Vercel production markers and trusted client IP confirmed.
2. Additive migrations in order: `20261212000000_ip_rate_limit.sql`, then `20261212040211_contest_boards.sql`.
3. Deploy code that calls the v3 RPCs.
4. Later lockdown: remove legacy writer grants (`run_gate`, `file_run`, `run_gate_v2`, `file_run_v2`); drop them only after no deployed revision calls them. Confirm effective grants on the target.
5. Open filing for `clean-city` in the registry (`lib/worlds/server.ts`), as a code change after steps 1 to 4.

Phase C acceptance (planned): all Phase A checks still pass, the v3 fixtures reproduce, the v2 archive reproduces, balance is reviewed against the agreed targets, and an independent review approves. Then M5 may start.

## Open decisions

| # | Question | Recommendation |
| --- | --- | --- |
| O1 | Decided: how to isolate `/dev/clean-city`? | Opt-in local build with `CITY_STREET_PREVIEW=1`; refuse Vercel environments. Verify the default build returns 404. |
| O2 | Decided: engine boundary | Separate unranked module. Leave v2 scored rules untouched. |
| O3 | Which `SIM_VERSION` does Clean City move to, and when? | Bump to 3 in Phase C only, when v3 fixtures land. Phase A is unscored and does not bump. |
| O4 | Decided: live neighbourhood names | Café Row and Market Square. |
| O5 | Balance targets for Phase C (for example, a minimum share of default shifts with disposals). | User sets numbers. Until then, Phase C has no pass line. |
| O6 | Ward grouping of the six neighbourhoods. | Propose with the Phase B gate. |
| O7 | Does `/clean-city` show a "reopened" notice while v2 stays live locally? | Optional. Not required by any gate. |
| O8 | Who signs the visual gate, and against what criteria? | User. [Try the visual checks](M4-STREET-PROTOTYPE.md#local-review) before deciding. |

## Acceptance checklist (milestone level)

- [x] Phase A built, checked and reviewed (above).
- [ ] User visual sign-off recorded (gate above).
- [ ] Phase B approved by the user and built, checked and reviewed.
- [ ] Phase C balance targets set by the user (O5).
- [ ] Phase C v3 fixtures and v2 archive both reproduce.
- [ ] Independent review of the integrated change approved.
- [ ] Hosted release steps 1 to 5 completed, each separately approved.
- [ ] M5 may then start.

## Phase A evidence · 2026-12-13

- **66/66 browser smoke checks passed** on the final opt-in build (Chrome 159 on Apple M4, temporary Playwright harness). In-app Chromium at 1000×700: 120 animation-frame intervals averaged 60 callbacks/s with a 17.2 ms p95 interval in isolation, versus 30 callbacks/s in an earlier sample with parallel browser testing. These are short callback samples, not GPU frame benchmarks.
- `pnpm test`: **66 files, 1,377 passed**. An earlier concurrent run timed out in a Depot appeal test; subsequent standalone runs passed without changing that test or its timeout. `pnpm lint`, `pnpm exec tsc --noEmit --incremental false` and `git diff --check` exited 0.
- `pnpm build`: compiled and prerendered 10/10 pages. The ordinary local build returned HTTP 404 for the prototype. With `CITY_STREET_PREVIEW=1` at build time it returned 200 on localhost. Only the latter build was used for play checks; never deploy that output.
- Chrome, local production build: Street/City switch, pause/resume, replay and keyboard bonus change worked. Bonus 0 ended at **2 handoffs / 2 binned**, +3 at **0 / 4**. Reduced motion started paused. The no-WebGL plan showed its explanation and kept playing. Four viewport screenshots were inspected locally, not committed. Mounted world-switch regression: PASS, four requests and four matching mount/unmount pairs.
- Independent review requested a visible hopper marker in the no-WebGL plan. Fixed and regression-tested at pickup, carry, tip and bin acceptance. Re-review approved the local demo. Added the suggested tests for the real camera and street life. The security review found no local isolation blocker.
- Not verified: physical phone performance, screen reader output, user approval, or any hosted state. Browser viewport checks are not device benchmarks. The 3D stack logs a `THREE.Clock` deprecation warning. No scored rules, database or release changes are part of this prototype.

Still to produce: Phase B review, Phase C v3 fixtures, v2 archive results and balance evidence.

Existing evidence for v2 is kept in [ROADMAP](../ROADMAP.md#m4-clean-city-built-locally-on-dev-not-released) and is not repeated here.

## Non-goals

- No scoring, filing or board for any Phase A or B change.
- No accounts, progression or social features in this milestone.
- No hosted database, deployment, migration or production configuration change.
- No new dependencies.
