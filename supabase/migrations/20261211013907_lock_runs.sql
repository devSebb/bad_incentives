-- Step 2 of 2: the Data API must never expose replay logs or player hashes.
-- Only the server (service role) reads these tables; the public board projects
-- just the final memo. Apply only after the route that reads via the service
-- role is deployed, otherwise the old route's anonymous reads fail.
drop policy if exists "runs are publicly readable" on public.runs;
revoke all on public.runs, public.loophole_stats from public, anon, authenticated;
