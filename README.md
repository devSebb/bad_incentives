# Goal Diggers

You don't control the robots. You control what they get rewarded for.

In the Depot, eight robots choose deliveries and routes. Each day has its own
conditions, shown as a forecast before the shift. Set six incentives before
09:00, then spend $25 per policy change. At 17:00, compare what the robots earned
with what the company made. One shift takes about three minutes at 2×. Sound is
optional and off until you turn it on.

**The Depot is at `/`. [Clean City](docs/WORLDS.md#clean-city) is at `/clean-city`, and its board can
be read. City filing stays closed while `CLEAN_CITY_FILING_OPEN` (`lib/worlds/catalog.ts`) is `false`;
the server then returns 403 ("Filing for this world is not open yet.").** The catalog lists both
released worlds. Multi-world support is not yet released; see [ROADMAP](docs/ROADMAP.md) M3 and M4.

## Run locally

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
these through client code.

## Verify a change

```bash
pnpm test
pnpm lint
pnpm exec next typegen # on a fresh tree, before tsc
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

`pnpm balance --days 7` compares a fixed policy sample across seven simulated days offline.
It is a tuning script, not a gate. The SQL suite above is not part of `pnpm test`, and no CI
workflow runs it (see [ENGINEERING_STANDARDS](docs/ENGINEERING_STANDARDS.md) §1 and §7).

The filing HTTP harness in [`tests/filing/`](tests/filing/) is also run by hand, not by `pnpm test`.
The self-test needs no database: `pnpm exec tsx --conditions=react-server tests/filing/g1-selftest.ts`.
The live harness (`tests/filing/g1-harness.ts`) needs an isolated local Supabase stack outside the
repository. Never point it at a shared or hosted database.

## Project guide

- [Vision](docs/VISION.md) · [Milestones and acceptance criteria](docs/ROADMAP.md)
- [Nine world designs](docs/WORLDS.md) · [Connected worlds, deferred](docs/future/connected-worlds.md)
- [Architecture](docs/ARCHITECTURE.md) · [Engineering and release checks](docs/ENGINEERING_STANDARDS.md)
- [Dated baseline and release blockers](docs/BASELINE.md)
- [Release checklist and notes for this branch](docs/RELEASE_CHECKLIST.md)
