# M6 · Local accounts: isolated setup and review boundaries

**Status: isolated local development only. Not released.** [Local verification · 13 December 2026](M6-ACCOUNTS.md#local-verification--13-december-2026) includes final integrated checks and review outcomes. Ready for a local playtest.

The contract (wire shapes, RPCs, release boundary) is in [M6-ACCOUNTS](M6-ACCOUNTS.md). This file covers running the local stack and what a reviewer must check.

## Run the isolated stack

The stack is a separate Supabase CLI project in a directory outside the repository. Do not run the CLI against the repo's `supabase/` directory for this stack.

1. Choose an empty directory outside the repo and set it once:

   ```bash
   STACK=/absolute/path/outside/the/repo
   mkdir -p "$STACK/supabase"
   ```

2. Copy `supabase/config.jsonc`, `supabase/migrations/` (all eight files) and `supabase/templates/` into `"$STACK/supabase/"`, keeping the layout. Apply these substitutions to the **copied config only**:

   | Find | Replace | Effect |
   | --- | --- | --- |
   | `bad_incentives` | `gd-m6-isolated` | Separate project ID and containers |
   | `5432([0-9])` | `5642\1` | Ports 54321–54329 become 56421–56429 |
   | `127.0.0.1:3000` | `localhost:3199` | Site URL and redirects match the app origin |

   The repo has no `seed.sql`, so none is copied.

3. Create the Docker network, bound to loopback:

   ```bash
   docker network create --driver bridge --opt com.docker.network.bridge.host_binding_ipv4=127.0.0.1 gd-m6-isolated
   ```

4. Start the stack. Its output includes keys, so discard it and check the exit status. Never print or log the credentials.

   ```bash
    supabase start --workdir "$STACK" --network-id gd-m6-isolated \
      -x realtime,storage-api,imgproxy,postgres-meta,studio,edge-runtime,logflare,vector,supavisor \
      >/dev/null 2>&1
   ```

5. Have the launcher capture `supabase status --workdir "$STACK" -o json` in memory, not on the terminal. Before starting the app, confirm:
   - API is `http://127.0.0.1:56421`, Mailpit is `http://127.0.0.1:56424`, and the database is on `127.0.0.1:56422`.
   - The Docker port mappings for the `gd-m6-isolated` db, kong and inbucket containers end in those same ports.
   - `VERCEL` and `VERCEL_ENV` are unset in the shell that starts the app.

   Do not print or paste keys.

## App environment and run

Set these in the environment of the Next.js process only. Use a launcher kept outside the repo; do not put values on a command line or in a repo file.

| Variable | Value |
| --- | --- |
| `GD_ACCOUNT_ORIGIN` | `http://localhost:3199` |
| `GD_ACCOUNT_URL` | `http://127.0.0.1:56421` |
| `GD_ACCOUNT_ANON_KEY` | isolated anon key |
| `GD_ACCOUNT_SERVICE_KEY` | isolated service-role key |
| `SUPABASE_URL` | `http://127.0.0.1:56421` |
| `SUPABASE_SERVICE_ROLE_KEY` | isolated service-role key |

The four `GD_ACCOUNT_*` names are the only account settings. Missing or wrong, accounts turn off (`available: false`; POST returns 503). The `SUPABASE_*` overrides are also required: public board reads (`GET /api/runs`) use them, and without them they can reach a hosted database from your shell or `.env` files.

Run the app on port 3199 bound to loopback, with `next dev -p 3199 -H 127.0.0.1`, or `pnpm build` followed by `next start -p 3199 -H 127.0.0.1`. Open `http://localhost:3199`, not `127.0.0.1`: the app compares `Host` and `Origin` with the exact origin.

Never set `VERCEL=1` to test filing. Filing needs Vercel production, and account code refuses to run when `VERCEL` or `VERCEL_ENV` is set.

## What to know when testing locally

- **Mail** goes to the local Mailpit inbox at `http://127.0.0.1:56424`. Use test addresses only. Codes are six digits and expire after 10 minutes. Real delivery is not tested.
- **Cookies:** `__Host-gd-session` (access token, session cookie) and `__Host-gd-guest` (30 days) are HttpOnly, Secure and `SameSite=Strict`. Secure cookies were verified in Chrome. Safari was not tested.
- **Rate limits are in memory** per Next.js process and reset when it restarts. The 10-minute window and per-action limits are in `lib/account/auth/limits.ts`.
- **Sign-out** ends this browser's session and restores browser looks. Unclaimed guest shifts are not affected.
- **`gd.player` is still sent by filing.** `POST /api/runs` continues to send the browser's `gd.player` value as before; that is outside M6. Only the account `exchange` action sends it to `/api/account`.
- **Public boards** come from whatever `SUPABASE_URL` points to, which is the isolated database on this stack.
- Sensitive actions require the `X-GD-Context` response header from the account view they operate on. A stale binding is rejected before saving, equipping, linking or deleting. It is not a substitute for a valid session.

## Known limits (from the contract)

- A private session is a bearer credential on a shared browser.
- A lost legacy exchange reply cannot be recovered after the login changes.
- Expired unclaimed guests stop working but their data is not purged.
- Before hosting: a retention policy, guarding direct Auth access, partial password-setup failures, replacing process-local rate limits, and bounding the cost of long histories.
- Physical phones, real mail delivery and Safari cookie behaviour are not verified.

## Review boundaries

Check these areas in review:

- **Config** (`lib/account/auth/config.ts`): loopback origin only, the fixed isolated URL, the four `GD_ACCOUNT_*` names, and refusal on Vercel. The account code never reads `lib/db` or hosted env.
- **Identity** (`lib/account/auth/session.ts`): a session token is trusted only after `auth.getUser` and `gd_session` both pass. Guest identity is the hashed cookie. The service client never signs anyone in.
- **Request guard** (`lib/account/auth/request.ts`): exact `Origin`, `X-GD-Account: 1`, same-origin `Sec-Fetch-Site`, JSON only, a 32 KB cap, and strict schemas.
- **SQL** (`supabase/migrations/20261213200355_account_history.sql`): private schema, no browser-role grants, invoker public functions granted to `service_role` only, and claim/exchange/budget locking.
- **Scores** come only from server replay (`lib/account/replay.ts`).
- **Public stores** (`runs`, `contest_runs`) and their functions are unchanged.

## Hosted gates

Everything in the M6 release boundary still applies, with no hosted step started. Before any hosted apply, the seven earlier migrations must be on the target, and the legacy writers must be retired per [ENGINEERING_STANDARDS](../ENGINEERING_STANDARDS.md) §7. Each hosted migration needs separate approval.

## Stop and clean up

Stop the app. Run `supabase stop --project-id gd-m6-isolated --workdir "$STACK"` and confirm no `supabase_*_gd-m6-isolated` containers are running. Do not stop other projects. Local data is disposable; do not copy it anywhere.
