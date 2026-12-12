# Engineering Standards

Process and quality rules for Goal Diggers work. See the [dated baseline](BASELINE.md) for verified project state.

Legend: **[shipped]** = true in the repo today. **[required]** = process rule, not automated. **[proposed]** = check to add; not implemented.

## 1. Shipped test baseline

- **[shipped]** `pnpm test` = `vitest run` (`package.json`). It runs every `*.test.ts(x)` file under `lib/`, `components/` and `app/`. The M0 baseline recorded 10 files and 116 tests (see [BASELINE](BASELINE.md)); later M1 work adds files, so take counts from the run output.
- **[shipped]** `app/api/runs/route.test.ts` mocks `lib/db` and `lib/sim`. It covers the write guard (403 outside Vercel production), `simVersion` and memo-tick rules, 400 body and date errors, 409 and 429, the missing-secret and missing-IP 500s (both before any DB call), board visibility before and after close, and the UTC window.
- **[shipped, separate]** `node --test supabase/tests/integration/run.mjs` uses a disposable Postgres cluster ([setup](../README.md#verify-a-change)). It checks migrations, RLS, grants and RPCs with plain and simulated platform defaults, not hosted grants or PostgREST. When adding a migration, update the suite's migration expectations.
- **[shipped]** `pnpm lint` = `eslint` (`eslint.config.mjs`). Type check: `pnpm exec tsc --noEmit --incremental false` (`tsconfig.json`).
- **[shipped]** `pnpm build` = `next build`; `pnpm dev` = `next dev`.
- **[shipped]** `pnpm balance` = `scripts/balance.ts`. A tuning script, not a gate.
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

- [ ] **UTC rollover** [partly met]: the route derives today and yesterday from one clock reading (`utcWindow` in `app/api/runs/window.ts`). Mocked tests cover 23:59:59.999 and 00:00:00.000 UTC for filing and for the board. Still open: a browser test of a shift in `components/GameStage.tsx` that spans midnight.
- [ ] **Version rejection** [shipped, mocked]: the client sends `simVersion` (`components/GameStage.tsx`). The route rejects with 400 unless `simVersion` equals `SIM_VERSION`, before the write guard, any DB call or any replay. Tests cover missing, older, newer, negative, string and null values. Not tested against a real database.
- [ ] **Last tick** [shipped, mocked]: memo ticks must be in `[0, SHIFT_TICKS)`. A memo at `SHIFT_TICKS - 1` is accepted and a memo at `SHIFT_TICKS` is rejected with 400 before any replay. Non-integer, negative and string ticks are rejected too.
- [x] **Active policies** [mocked API and UI fixtures]: while the date is yesterday or later, no row carries memos. For older dates, each row carries only its final memo. Route tests cover both sides of UTC close. `components/hud/Leaderboard.test.tsx` checks hidden, missing and revealed policies.
- [ ] **Practice vs filed** [proposed]: only finished Ranked Daily shifts may submit. Classic, Practice and appeals must never call the submission endpoint. The server currently has no mode field. Label the first submission “first filed”, not “first attempt”.
- [x] **Ties** [local SQL and UI]: `board_rows` deduplicates by case-insensitive nickname and orders by score, then earliest `created_at`, then `id`. Equal profits share a displayed rank (1, 1, 3).
- [x] **Retry** [local SQL]: `first_attempt` is true only for the first filing per non-null player hash, date and version. Repeats, including identical retries, insert another row subject to the limits. There is no idempotency key.
- [x] **Labels** [UI and local SQL]: “First filed” means first submission, not first play. The receipt ranks this shift against other nicknames, not the player's personal best. Percentile uses `lowerRuns / totalRuns` across all filed shifts.
- [ ] **Name claims** [409 path mocked; normalization untested]: 409 when another player hash owns the name is covered by mocked tests. The NFKC and invisible-character rules in the `route.ts` nickname schema have no test of their own.
- [ ] **Histogram sample** [UI shipped]: `components/hud/Histogram.tsx` labels a partial sample ("Sample: N of M") when the board has more runs than the ≤1,000-row sample. Percentiles use the full filed count, not the sample.
- [x] **Concurrency** [local SQL]: parallel calls to `file_run_v2` cover first filings, competing name claims, per-player and per-network limits, and board reads. Never run these checks on the shared project.
- [ ] **Grants** [required, partly met]: `anon` and `authenticated` get **no** direct read of `public.runs` or `public.loophole_stats`, and **no** execute on privileged RPCs (`run_gate_v2`, `file_run_v2`, `board_rows`, `run_gate`, `file_run`). Repo state: `20261211013907_lock_runs.sql` revokes table access; `20261212000000_ip_rate_limit.sql` revokes and grants execute to `service_role` only. Verify on the target database after each migration. Passing grants do not prove RLS, function-level exposure, or the whole API surface.
- [ ] **Replay fixtures** [partly met]: v1 goldens are asserted under `V2_CONDITIONS`, and v2 and v3 values are frozen inline in `depot-v3.test.ts`. Fixtures are not yet files keyed by `(seed, memos, sim_version)`. Do not assert v1 closing profit against v2 or v3 output where the result changes.
- [ ] **Versioned stats and discoveries** [proposed]: any new stat, discovery or loophole rule gets a new `SIM_VERSION` or a versioned field, plus a fixture for each version.
- [ ] **Balance changes** [required]: a change to replay outcomes bumps `SIM_VERSION`. Old boards are not re-scored in place.
- [ ] **Phone / tablet / accessibility** [proposed]: check 390×844, 768×1024, 1280×800. Keyboard-only path through the decision screen. Text contrast in HUD.
- [ ] **Performance** [proposed targets]: 60 fps desktop, 30+ fps phone; UI response under 100 ms; end-of-shift result under 150 ms. Measure in a local production build with the browser performance panel. Record device and build in the evidence.
- [ ] **Selected world only** [proposed]: only the selected world is loaded and simulated (spec: `docs/WORLDS.md`).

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

- [ ] **Write guard before the first `dev` push** [required]: `POST /api/runs` refuses valid submissions with 403 unless `VERCEL=1` and `VERCEL_ENV=production`. Both the route and `dbWrite()` check `lib/writeGuard.ts`. Mocked tests cover refusal before client creation and after a read has cached a client. Verify deployment settings separately. Never emulate production against a shared database.
- [ ] Review: a separate reviewer agent reads the diff. Use a security-auditor pass for `app/api/`, `supabase/`, rate limiting, and env handling.
- [ ] Shared database and Vercel previews count as production. No test POST, seed data or inserts against them.
- [ ] **No release including Vercel previews without explicit approval.** Any push that triggers a deploy also needs explicit approval, even a small one.
- [ ] Migrations: additive changes first, then deploy code that uses them, then a separate later lockdown. Verify the target history: `20261212000000_ip_rate_limit.sql` requires the previous read lockdown, which in turn requires the service-role read route to be live.
- [ ] Env readiness before deploy: every variable the code reads is set in the target. `RATE_LIMIT_SECRET` is required to file in production (`requestIpHash` in `route.ts`). Confirm names only; never print values.
- [ ] Post-deploy checks are GET only.
- [ ] Applying a migration to a real database needs explicit approval.

## 5. Parallel agent work

- Maximum 2–4 agents at once. Shared contracts first: `lib/sim/types.ts`, the `route.ts` request and response shape, and migration SQL. One owner writes them before anyone else edits.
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
- Version and closing-tick checks are route-level only. SQL accepts older versions and does not enforce the public memo embargo. No end-to-end HTTP filing check against an isolated Supabase stack yet.
- `dbRead()` still uses a service-role key. The application guard is not database isolation. Verify Preview credentials and target separately before letting untrusted branches run.
- Define retention for hashed IP buckets before keeping long-term history. The rate limit looks back 10 minutes; the current migration does not expire the hashes.
- SQL tests are not part of `pnpm test`. The repo has no CI workflow directory, so nothing runs the SQL suite automatically. Simulated platform defaults leave broader service-role grants than plain Postgres; check effective privileges separately on the target.
- See [ROADMAP](ROADMAP.md) M2 for integrated checks. If a tab hides while Web Audio is resuming, the context may remain active silently; cues are still gated.
