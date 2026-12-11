-- One row per submitted shift. Scores are computed by the server re-simulating `memos`
-- with the deterministic engine; clients never write here directly.
create table public.runs (
  id uuid primary key default gen_random_uuid(),
  shift_date date not null,
  seed integer not null,
  nickname text not null check (char_length(nickname) between 1 and 20),
  memos jsonb not null,
  profit numeric(12, 2) not null,
  robot_credits numeric(12, 2) not null,
  ledger jsonb not null,
  stats jsonb not null,
  loopholes text[] not null default '{}',
  created_at timestamptz not null default now()
);

create index runs_board_idx on public.runs (shift_date, profit desc);

alter table public.runs enable row level security;

-- Public leaderboard: anyone can read. No insert/update/delete policies:
-- writes only happen server-side with the service role after re-simulation.
create policy "runs are publicly readable"
  on public.runs for select
  to anon, authenticated
  using (true);

-- How often each loophole has been found, per day (for "only 9% of players found …").
create view public.loophole_stats
with (security_invoker = true) as
  select r.shift_date, l.loophole, count(*)::int as runs
  from public.runs r, unnest(r.loopholes) as l(loophole)
  group by r.shift_date, l.loophole;
