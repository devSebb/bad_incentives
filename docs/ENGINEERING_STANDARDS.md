# Engineering Standards

Process and quality rules for Goal Diggers work. See the [dated baseline](BASELINE.md) for verified project state.

Legend: **[shipped]** = true in the repo today. **[required]** = process rule, not automated. **[proposed]** = check to add; not implemented.

## 1. Shipped test baseline

- **[shipped]** `pnpm test` = `vitest run` (`package.json`). It runs every `*.test.ts(x)` file under `lib/`, `components/` and `app/`. The M0 baseline recorded 10 files and 116 tests (see [BASELINE](BASELINE.md)); later M1 work adds files, so take counts from the run output.
- **[shipped]** The API tests, `app/api/runs/route.test.ts`, `app/api/runs/handler.test.ts` and `app/api/runs/handler.clean-city.test.ts`, mock `lib/db`. The Clean City file also covers its 503 for a missing contest store and the 403 for an unopened world. Coverage includes the write guard (403 outside Vercel production), `simVersion` and memo-tick rules, 400 body and date errors, 409 and 429, the missing-secret and missing-IP 500s (both before any DB call), board visibility before and after close, and the UTC window.
- **[shipped, separate]** `node --test supabase/tests/integration/run.mjs` uses a disposable Postgres cluster ([setup](../README.md#verify-a-change)). It checks migrations, RLS, grants and RPCs with plain and simulated platform defaults, not hosted grants or PostgREST. It applies all eight migrations in filename order, including `20261212000000_ip_rate_limit.sql`, `20261212040211_contest_boards.sql` and `20261213200355_account_history.sql` (M6; `accounts.mjs` check A1 asserts the count of eight). When adding a migration, update the suite's migration expectations.
  - `N1`–`N14` cover the contest store, grants, Depot parity, global identity and limits, rejected filings, concurrency (`N10a`–`N10e`) and loophole stats. `N7` characterizes the legacy v2 writer gap. `N12`–`N13` check City v3 against Depot v3: separate boards, first filings and receipts despite the same version number, but shared identity and limits. `N14` runs last and rehearses the legacy writer revoke from `fixtures/retire_legacy_writers.sql` on the disposable cluster only; the fixture is not a migration.
  - Local results: 98/98 for `N1`–`N11` at M3 (PostgreSQL 17.12); 104/104 for `N1`–`N14` on 2026-12-11; 104/104 with zero skipped on 2026-12-12 (City v2 vs Depot v3, PostgreSQL 17); 104/104 on 2026-12-13 (City v3 vs Depot v3, isolated PostgreSQL 17.12). On 2026-12-13 the full suite ran 146/146 on disposable PostgreSQL 17.12, none skipped: the 104 prior checks plus 42 M6 checks (`accounts.mjs`, 21 checks in `plain` and `platform-defaults` modes). See [M6-ACCOUNTS, Local verification](milestones/M6-ACCOUNTS.md#local-verification--13-december-2026).
- **[shipped]** `pnpm lint` = `eslint` (`eslint.config.mjs`). Type check: `pnpm exec tsc --noEmit --incremental false` (`tsconfig.json`).
- **[shipped]** `pnpm build` = `next build`; `pnpm dev` = `next dev`.
- **[shipped]** [Offline tuning commands](../README.md#verify-a-change) are not release gates. `pnpm balance` is for the Depot. `scripts/city-balance.ts` compares 4/6/8 sweepers, checks stepped shifts against replay and reports workload, spacing, costs, cases, policy reversals and replay time. Node replay timings do not measure browser rendering.
- **[shipped]** `lib/worlds/clean-city/sim.test.ts` freezes the 11 December 2026 City v3 shifts (`2001`: 936, `0000`: 731, `1121`: 1,385), checks day-dependent reversals and compares hand stepping with replay through a tick-479 edit. Keep the v1/v2 plaza fixtures in `archive/sim.test.ts` and the fixed Phase A example in `street/` separate. Outcome changes require a new City `SIM_VERSION` and fixtures, not edits to archived expectations.
- **[shipped]** `lib/worlds/clean-city/wire.test.ts` exercises the real simulation, route handler, board client and row parser with `lib/db` mocked. A test-only registry permits filing a replay with a tick-35 edit. The check compares it with a hand-stepped shift, verifies that only the final memo shows after close and excludes v1/v2 rows. The normal registry rejects City v1/v2 with 400 and valid v3 filings with 403 before database access.
- **[shipped, caveat]** `lib/sim/__tests__/now.test.ts` replays v1 golden closing profits (`golden.v1.json`) under `V2_CONDITIONS`, the fixed v2 rules. It is a v2 check, not a check of the v3 engine's seeded conditions.
- **[shipped]** `lib/sim/__tests__/depot-v3.test.ts` freezes the v2 replays, the 11 December v3 day, the rank-reversal pairs and the 200110 December count. `sim.test.ts` and `appeal.test.ts` cover the engine and appeal replays. Frozen numbers are rules: changing one needs a `SIM_VERSION` bump.

## 2. Definition of done (per change)

- [ ] `pnpm test`, `pnpm lint`, `pnpm exec tsc --noEmit --incremental false`, `pnpm build` all pass. Report the actual result lines.
- [ ] New behavior has a test. A bug fix has a test that fails before the fix.
- [ ] Local check: `pnpm dev`, then GET `http://localhost:<port>/` and GET `/api/runs?date=YYYY-MM-DD`. GET only.
- [ ] SQL changes name the migration file, the grants changed, and the manual check run. SQL is not in CI.
- [ ] Commit messages say why. No commit or push without the user's approval.
- [ ] Passing checks are not proof of security or correctness. Name what the checks do not cover.

## 3. Integrated checks

Items marked [proposed] are not implemented. Add each as a test or fixture before the feature that needs it ships.

- [ ] **UTC rollover** [partly met]: the handler derives today and yesterday from one clock reading (`utcWindow` in `app/api/runs/window.ts`). Mocked tests cover 23:59:59.999 and 00:00:00.000 UTC for filing and for the board. Still open: a browser test of a shift in `components/GameStage.tsx` that spans midnight.
- [ ] **Version rejection** [shipped, mocked]: the client sends `simVersion` (`components/worlds/depot/filing.ts`). `POST` requires `simVersion` to be a number equal to the world's version (`SIM_VERSION` for the Depot, Clean City's own for `clean-city`), and the handler rejects anything else with 400 before the write guard, any DB call or any replay. `GET` accepts `simVersion` optionally and refuses a mismatch. Tests cover missing, older, newer, negative, string and null values. Not tested against a real database.
- [ ] **Last tick** [shipped, mocked]: memo ticks must be in `[0, SHIFT_TICKS)`. A memo at `SHIFT_TICKS - 1` is accepted and a memo at `SHIFT_TICKS` is rejected with 400 before any replay. Non-integer, negative and string ticks are rejected too.
- [x] **Active policies** [mocked API and UI fixtures]: while the date is yesterday or later, no row carries memos. For older dates, each row carries only its final memo. API tests cover both sides of UTC close. `components/hud/Leaderboard.test.tsx` checks hidden, missing and revealed policies.
- [ ] **Practice vs filed** [proposed]: only finished Ranked Daily shifts may submit. Classic, Practice and appeals must never call the submission endpoint. The server currently has no mode field. Label the first submission “first filed”, not “first attempt”.
- [x] **Ties** [local SQL and UI]: `board_rows` deduplicates by case-insensitive nickname and orders by score, then earliest `created_at`, then `id`. Equal profits share a displayed rank (1, 1, 3).
- [x] **Retry** [local SQL]: `first_attempt` is true only for the first filing per non-null player hash, date and version. Repeats, including identical retries, insert another row subject to the limits. There is no idempotency key.
- [x] **Labels** [UI and local SQL]: “First filed” means first submission, not first play. The receipt ranks this shift against other nicknames, not the player's personal best. Percentile uses `lowerRuns / totalRuns` across all filed shifts.
- [ ] **Name claims** [409 path mocked; normalization untested]: 409 when another player hash owns the name is covered by mocked tests. The NFKC and invisible-character rules in the nickname schema (`app/api/runs/handler.ts`) have no test of their own.
- [ ] **Histogram sample** [UI shipped]: `components/hud/Histogram.tsx` labels a partial sample ("Sample: N of M") when the board has more runs than the ≤1,000-row sample. Percentiles use the full filed count, not the sample.
- [x] **Concurrency** [SQL suite, N10a–N10e]: parallel calls to `file_run_v3`, and mixed v2 and v3 on Depot daily, cover first filings, competing name claims, per-player and per-network limits across both stores, and board reads. Never run these checks on the shared project.
- [ ] **Grants** [required, partly met]: `anon` and `authenticated` get **no** direct read of `public.runs` or `public.loophole_stats`, and **no** execute on privileged RPCs (`run_gate_v2`, `file_run_v2`, `board_rows`, `run_gate`, `file_run`). Repo state: `20261211013907_lock_runs.sql` revokes table access; `20261212000000_ip_rate_limit.sql` revokes and grants execute to `service_role` only. `20261212040211_contest_boards.sql` adds `contest_runs` and `contest_loophole_stats` with no `anon` or `authenticated` privileges, `service_role` only (`select, insert` on the table, `select` on the view), and `run_gate_v3`, `file_run_v3` and `contest_board_rows` executable by `service_role` only. `run_gate` and `file_run` (v1) and `board_rows` also remain `service_role`-executable. Verify on the target database after each migration. Passing grants do not prove RLS, function-level exposure, or the whole API surface.
- [ ] **Replay fixtures** [partly met]: v1 goldens are asserted under `V2_CONDITIONS`, and v2 and v3 values are frozen inline in `depot-v3.test.ts`. Fixtures are not yet files keyed by `(seed, memos, sim_version)`. Do not assert v1 closing profit against v2 or v3 output where the result changes.
- [ ] **Versioned stats and discoveries** [proposed]: any new stat, discovery or loophole rule gets a new `SIM_VERSION` or a versioned field, plus a fixture for each version.
- [ ] **Balance changes** [required]: a change to replay outcomes bumps `SIM_VERSION`. Old boards are not re-scored in place.
- [ ] **Phone / tablet / accessibility** [proposed]: check 390×844, 768×1024, 1280×800. Keyboard-only path through the decision screen. Text contrast in HUD.
- [ ] **Performance** [proposed targets]: 60 fps desktop, 30+ fps phone; UI response under 100 ms; end-of-shift result under 150 ms. Measure in a local production build with the browser performance panel. Record device and build in the evidence.
- [x] **Selected world only** [local fixture]: run `node tests/world-switch.mjs`, open `http://127.0.0.1:3207/` and check for PASS, then stop the server. This mounts a single `WorldRoot` with two test experiences and mocked requests. Real routes supply their own experience directly; verify the landing is visible without scripts after `pnpm build`.
- [x] **Board identity and stale responses** [local fixture]: `lib/worlds/board.test.ts` and `tests/world-switch.browser.tsx` check that out-of-order responses cannot replace the active contest.
- [ ] **City v3 journey** [required]: follow the [M4B/C browser matrix](milestones/M4-LIVING-CITY.md#browser-review-matrix) from `/` through results and back. Check that map inspection never changes memos, the best matches the frozen contest, and no City board request occurs before opening **Public rankings**. Use mocked reads; no score submissions.

### Optional coach timing

Run separately from lint, builds and tests. Compare with the [M0 measurements](BASELINE.md#balance-and-cost), not a hard assertion on a busy laptop. This measures simulation cost in Node, not browser responsiveness.

```bash
pnpm exec tsx -e '
import {dailySeed, neighbours, runShift} from "./lib/sim";
import {LEVERS} from "./lib/sim/types";
const seed = dailySeed("2026-12-11");
const memos = [{tick: 0, incentives: Object.fromEntries(LEVERS.map(({id}) => [id, 2]))}];
for (const fn of [runShift, neighbours]) {
  for (let i = 0; i < 10; i++) fn(seed, memos);
  const ms = Array.from({length: 100}, () => {
    const start = performance.now();
    fn(seed, memos);
    return performance.now() - start;
  }).sort((a,b) => a-b);
  console.log(fn.name, "p50/p95 ms:", ms[49].toFixed(2), ms[94].toFixed(2));
}'
```

## 4. Release workflow

Flow: **local → reviewed `dev` → `main`**.

- [ ] **Write guard before the first `dev` push** [required]: `POST /api/runs` refuses valid submissions with 403 unless `VERCEL=1` and `VERCEL_ENV=production`. The handler and `dbWrite()` both check `lib/writeGuard.ts`. Mocked tests cover refusal before client creation and after a read has cached a client. Verify deployment settings separately. Never emulate production against a shared database.
- [ ] Review: a separate reviewer agent reads the diff. Use a security-auditor pass for `app/api/`, `supabase/`, rate limiting, and env handling.
- [ ] Shared database and Vercel previews count as production. No test POST, seed data or inserts against them.
- [ ] **No release including Vercel previews without explicit approval.** Any push that triggers a deploy also needs explicit approval, even a small one.
- [ ] Migrations: additive changes first, then deploy code that uses them, then a separate later lockdown. Verify the target history: `20261212000000_ip_rate_limit.sql` requires the previous read lockdown, which in turn requires the service-role read route to be live. `20261212040211_contest_boards.sql` requires `20261212000000_ip_rate_limit.sql` first (its functions read `runs.ip_hash`) and must not run before it. Applying either to a hosted database requires explicit approval.
- [ ] Env readiness before deploy: every variable the code reads is set in the target. `RATE_LIMIT_SECRET` is required to file in production (`requestIpHash` in `app/api/runs/handler.ts`). Confirm names only; never print values.
- [ ] Post-deploy checks are GET only.
- [ ] Applying a migration to a real database needs explicit approval.

## 5. Parallel agent work

- Maximum 2–4 agents at once. Shared contracts first: `lib/sim/types.ts`, the request and response shape in `app/api/runs/handler.ts`, and migration SQL. One owner writes them before anyone else edits.
- Each agent owns disjoint files. Two agents never edit the same file.
- Serialize full builds in a shared checkout. Isolate concurrent builds in separate worktrees. The lead verifies the integrated branch.
- Coding work goes to Devin through the `devin` subagent by default. Subagents cannot start subagents.
- A separate reviewer agent reviews every finished change; the author does not review their own work.
- The lead verifies the integrated result: section 2 checks run on the merged branch, not on each agent's branch alone.
- No agent installs packages, reads `.env` files or secret values, commits, pushes, or changes production config without approval.
- Agent reports use this format: `STATUS: DONE | NEED MORE | ESCALATE`, then `Summary`, `Changes`, `Evidence` (commands run and results), `Open issues`.

## 6. Secrets

- Never commit, print, log or paste secrets, tokens, or `.env` contents. Pass them through the env var or config file the tool reads, never on a command line.
- Reports list variable **names** only.

## 7. Known gaps (as of this file)

- M1 depends on `20261212000000_ip_rate_limit.sql` (v2 RPCs), `20261211013907_lock_runs.sql` (revokes), and `RATE_LIMIT_SECRET`. Confirm each in the target environment before any deploy.
- Version and closing-tick checks are API-handler-level only. SQL accepts older versions and does not enforce the public memo embargo. No end-to-end HTTP filing check against an isolated Supabase stack yet.
- `dbRead()` still uses a service-role key. The application guard is not database isolation. Verify Preview credentials and target separately before letting untrusted branches run.
- **Legacy writer paths (M3, M4).** `run_gate`, `file_run` (v1) and `run_gate_v2`, `file_run_v2` write and check only `runs`, and are `service_role`-executable. A legacy filing can double-claim a contest name that v3 then refuses for both owners (SQL suite `N7`). They are retired in a separate lockdown after the additive migration and deploy, and before any non-Depot filing in M4 (ROADMAP M4 rollout). `N14` rehearses the revoke on the disposable cluster only; no hosted lockdown has been applied.
- **Clean City filing is closed in code.** `RELEASED_SERVER_REGISTRY` (`lib/worlds/server.ts`) opens filing for the Depot only. Opening it is a code change, and it comes after the M4 rollout steps.
- **Global v3 identity and limits (M3, intended).** `run_gate_v3` and `file_run_v3` check nicknames and limits across `runs` and `contest_runs`, not per world. The same player may reuse its tag in any world; other players cannot claim it (SQL `N6`). Player and IP limits apply across worlds (`N10c`, `N10e`).
- **Service-role access (M3).** The contest tables grant only to `service_role`, and the disposable suite uses simulated platform defaults. Effective privileges on a real target have not been checked.
- **Accounts (M6, isolated local only).** The SQL suite mocks Auth, so GoTrue, mail templates and cookies are not covered there. Manual QA against the isolated stack is recorded in [M6-ACCOUNTS, Local verification](milestones/M6-ACCOUNTS.md#local-verification--13-december-2026), not as an automated gate. No hosted apply of migration `20261213200355_account_history.sql` is recorded. Hosted gates are in [M6-ACCOUNTS](milestones/M6-ACCOUNTS.md) and [M6-LOCAL](milestones/M6-LOCAL.md#hosted-gates).
- Define retention for hashed IP buckets before keeping long-term history. The rate limit looks back 10 minutes; the current migration does not expire the hashes.
- SQL tests are not part of `pnpm test`. The repo has no CI workflow directory, so nothing runs the SQL suite automatically. Simulated platform defaults leave broader service-role grants than plain Postgres; check effective privileges separately on the target.
- See [ROADMAP](ROADMAP.md) M2 for integrated checks. If a tab hides while Web Audio is resuming, the context may remain active silently; cues are still gated.
