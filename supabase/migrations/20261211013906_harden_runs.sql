-- The Data API must never expose replay logs or player hashes. Only the server
-- reads these tables, and the public board projects just the final memo.
drop policy "runs are publicly readable" on public.runs;
revoke select on public.runs, public.loophole_stats from public, anon, authenticated;

alter table public.runs
  add column sim_version int not null default 1,
  add column player_hash text,
  add column first_attempt boolean not null default false;

create index runs_versioned_board_idx on public.runs (shift_date, sim_version, profit desc);
create index runs_name_idx on public.runs (lower(nickname), created_at);
create index runs_player_recent_idx on public.runs (player_hash, created_at) where player_hash is not null;
create unique index runs_first_attempt_idx on public.runs (player_hash, shift_date, sim_version) where first_attempt;

create or replace view public.loophole_stats with (security_invoker = true) as
  select r.shift_date, l.loophole, count(*)::int as runs, r.sim_version
  from public.runs r, unnest(r.loopholes) as l(loophole)
  group by r.shift_date, r.sim_version, l.loophole;

-- Cheap preflight before re-simulation. file_run rechecks under transaction
-- locks; a preflight alone is not authorization for a subsequent insert.
create function public.run_gate(p_name text, p_hash text)
returns table (conflicting_owner text, recent_count bigint)
language sql stable security invoker set search_path = '' as $$
  select
    (select player_hash from public.runs
     where lower(nickname) = lower(p_name) and player_hash is not null
       and player_hash is distinct from p_hash limit 1),
    (select count(*) from public.runs
     where created_at > now() - interval '10 minutes'
       and case when p_hash is null then lower(nickname) = lower(p_name) else player_hash = p_hash end);
$$;

create function public.file_run(p_run jsonb, p_limit int)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  candidate public.runs := jsonb_populate_record(null::public.runs, p_run);
  gate record;
  receipt jsonb;
begin
  -- Lock name first, then player, in separate namespaces. This also protects
  -- two simultaneous first attempts by one player using different names.
  perform pg_advisory_xact_lock(1, hashtext(lower(candidate.nickname)));
  if candidate.player_hash is not null then
    perform pg_advisory_xact_lock(2, hashtext(candidate.player_hash));
  end if;
  select * into gate from public.run_gate(candidate.nickname, candidate.player_hash);
  if gate.conflicting_owner is not null then raise sqlstate 'PT409' using message = 'Claimed nickname'; end if;
  if gate.recent_count >= p_limit then raise sqlstate 'PT429' using message = 'Too many submissions'; end if;

  candidate.first_attempt := candidate.player_hash is not null and not exists (
    select from public.runs where player_hash = candidate.player_hash
      and shift_date = candidate.shift_date and sim_version = candidate.sim_version
  );
  insert into public.runs (shift_date, sim_version, seed, nickname, player_hash, first_attempt,
                           memos, profit, robot_credits, ledger, stats, loopholes)
    values (candidate.shift_date, candidate.sim_version, candidate.seed, candidate.nickname,
            candidate.player_hash, candidate.first_attempt, candidate.memos, candidate.profit,
            candidate.robot_credits, candidate.ledger, candidate.stats, candidate.loopholes);

  -- Exact tie-aware rank across the whole board (independent of REST row limits).
  select jsonb_build_object(
    'rank', 1 + count(distinct lower(nickname)) filter (
      where profit > candidate.profit and lower(nickname) <> lower(candidate.nickname)),
    'totalRuns', count(*), 'lowerRuns', count(*) filter (where profit < candidate.profit),
    'firstAttempt', candidate.first_attempt
  ) into receipt from public.runs
  where shift_date = candidate.shift_date and sim_version = candidate.sim_version;
  return receipt;
end;
$$;

-- Deduplicate before limiting. Explicit return columns keep even service-side
-- leaderboard queries from accidentally returning a full log or a player hash.
create function public.board_rows(p_date date, p_version int, p_board text)
returns table (id uuid, nickname text, profit numeric, robot_credits numeric,
               loopholes text[], memos jsonb, created_at timestamptz)
language sql stable security invoker set search_path = '' as $$
  select b.id, b.nickname, b.profit, b.robot_credits, b.loopholes,
         jsonb_build_array(b.memos -> -1), b.created_at
  from (
    select distinct on (lower(r.nickname)) r.*,
           case when p_board = 'shame' then r.robot_credits else r.profit end as score
    from public.runs r
    where r.shift_date = p_date and r.sim_version = p_version
      and (p_board <> 'shame' or r.profit < 0)
      and (p_board <> 'firstTry' or r.first_attempt)
    order by lower(r.nickname), score desc, r.created_at, r.id
  ) b order by b.score desc, b.created_at, b.id
  limit case when p_board = 'shame' then 3 else 10 end;
$$;

revoke all on function public.run_gate(text,text), public.file_run(jsonb,int), public.board_rows(date,int,text)
  from public, anon, authenticated;
grant execute on function public.run_gate(text,text), public.file_run(jsonb,int), public.board_rows(date,int,text)
  to service_role;
