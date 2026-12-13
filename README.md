# Goal Diggers

You don't control the robots. You control what they get rewarded for.

In the Depot, eight robots choose deliveries and routes. Each day has its own
conditions, shown as a forecast before the shift. Set six incentives before
09:00, then spend $25 per policy change. At 17:00, compare what the robots earned
with what the company made. One shift takes about three minutes at 2×. Sound is
optional and off until you turn it on.

**The Depot is the only live world, at `/`.** On `dev`, use the selector there to play
[Clean City v3](docs/WORLDS.md#clean-city) at `/clean-city`. Try the four incentives on
Olive’s decision bench, then begin a shift with six sweepers across three wards.
The 480-tick shift takes about a minute at 2×. [M4B/C](docs/milestones/M4-LIVING-CITY.md)
passed the local user playtest on 2026-12-13. It hasn’t been released.

City keeps case files and your daily best in this browser. Opening **Public rankings**
requests the read-only board; the hosted contest store is still pending.
The browser sends no City score and the server refuses City filings. See [ROADMAP](docs/ROADMAP.md) M3 and M4.

## Robot Garage (local `dev`)

Open **Garage** from either landing page or shift result. Switch fleets, pick a robot
and try any livery or accessory, even a locked one. **Equip** saves an unlocked look
for that robot. **Restore factory** puts it back. Looks never affect scores.

Finish a shift in either world to unlock **Founders Edition**. Results show what
you earned and the next goal. Repeating the same memos at the same ticks in the
same contest adds nothing. Five active UTC days unlock **Service red**; skipped
days cost nothing.

[Garage](docs/milestones/M5-GARAGE.md) records and fittings stay in this browser.
Clearing site data can erase them. A local finish isn’t a ranked filing: only a
matching receipt from an accepted Depot submission counts toward ranked progress.

## Accounts (isolated local only)

Accounts are off unless the four `GD_ACCOUNT_*` settings point at the isolated CLI stack. Then `/account` offers sign-up, private history and deletion, with codes sent to a local inbox. [Local checks passed](docs/milestones/M6-ACCOUNTS.md#local-verification--13-december-2026); accounts are not released. See [M6-LOCAL](docs/milestones/M6-LOCAL.md) for setup.

## Run locally

**M4A street prototype:** [Launch the opt-in 3D comparison](docs/milestones/M4-STREET-PROTOTYPE.md#local-review) at `/dev/clean-city`. The ordinary build returns 404 there. This fixed 22-second experiment is separate from the full shift and isn’t needed to play it.

Use pnpm 12.3.4 as pinned in [package.json](package.json). See the
[baseline](docs/BASELINE.md) for the tested Node version. On a fresh checkout:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Open the URL printed by Next.js (normally [localhost:3000](http://localhost:3000)).
The simulation runs in the browser; the leaderboard also needs server configuration.
Without it the board request can fail, but you can still play and use the local casebook.

**Don't submit test scores to a shared or unidentified database.** Local and preview
servers use the same privileged client as production, so reads go to whatever
`SUPABASE_URL` points to. Filing is refused (403) unless the server runs as Vercel
production (`VERCEL=1` and `VERCEL_ENV=production`), so `pnpm dev` cannot file. Do not fake
those variables to get around the guard. Server settings are `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
and `RATE_LIMIT_SECRET` (needed to file in production; it keys the IP limit). Never expose
these through client code. Account settings are separate: the four `GD_ACCOUNT_*` names are read only for the isolated local stack and never on Vercel. See [M6-LOCAL](docs/milestones/M6-LOCAL.md).

## Verify a change

```bash
pnpm test
pnpm lint
pnpm exec tsc --noEmit --incremental false
pnpm build
```

The API tests mock the database. Run the [separate SQL suite](supabase/tests/integration/run.mjs)
with PostgreSQL 15+ tools (17 recommended). On Apple Silicon with Homebrew:

```bash
PG_BIN_DIR=/opt/homebrew/opt/postgresql@17/bin node --test supabase/tests/integration/run.mjs
```

Use an absolute binary directory containing `initdb`, `pg_ctl`, `postgres` and `psql`.
Run on macOS or Linux with `ps` and `/usr/bin/perl` available: cleanup checks native
process arguments before stopping its own server. Tested on macOS with PostgreSQL 17.12.
The suite creates its own temporary cluster on a private Unix socket and applies the
migrations there. It does not require a running service or a database URL. A startup
interruption or uncertain shutdown can leave a `bi-it-*` folder with `RETAINED.txt`.
Inspect the report and confirm the cluster has stopped before cleaning up that folder.

Offline tuning, not release gates:

- Depot: `pnpm balance --days 7` compares a fixed policy sample across seven days.
- Clean City: `pnpm exec tsx scripts/city-balance.ts --days 3` benchmarks 4, 6 and 8
  sweepers on the same dates and policies. Omit `--days 3` for all of December 2026.

The SQL suite above is not part of `pnpm test`, and no CI
workflow runs it (see [ENGINEERING_STANDARDS](docs/ENGINEERING_STANDARDS.md) §1 and §7). The same file also runs the M6 account checks (`accounts.mjs`): 146/146 on 2026-12-13, including 42 M6 checks ([evidence](docs/milestones/M6-ACCOUNTS.md#local-verification--13-december-2026)).

## Project guide

- [Vision](docs/VISION.md) · [Milestones and acceptance criteria](docs/ROADMAP.md)
- [Clean City integration](docs/milestones/M4-LIVING-CITY.md) · [Earlier M4 decisions](docs/milestones/M4-CLEAN-CITY.md)
- [Local accounts (isolated)](docs/milestones/M6-LOCAL.md) · [Account contract](docs/milestones/M6-ACCOUNTS.md)
- [Nine world designs](docs/WORLDS.md) · [Connected worlds, deferred](docs/future/connected-worlds.md)
- [Architecture](docs/ARCHITECTURE.md) · [Engineering and release checks](docs/ENGINEERING_STANDARDS.md)
- [Dated baseline and release blockers](docs/BASELINE.md)
