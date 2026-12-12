-- M3 phase 1 (additive only): boards keyed by (world_id, scenario, shift_date, sim_version).
-- public.runs stays Depot daily only. It, its indexes and the v2 RPCs are unchanged, and the
-- legacy route remains Depot-only. Every other contest key is stored in public.contest_runs.
-- run_gate_v2 and file_run_v2 read runs only, so old writers must retire before M4.

create table public.contest_runs (
  id uuid primary key default gen_random_uuid(),
  world_id text not null constraint contest_runs_world_slug
    check (char_length(world_id) between 1 and 40 and world_id ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  scenario text not null constraint contest_runs_scenario_slug
    check (char_length(scenario) between 1 and 40 and scenario ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  constraint contest_runs_not_depot_daily check (not (world_id = 'depot' and scenario = 'daily')),
  shift_date date not null,
  sim_version int not null check (sim_version > 0),
  seed bigint not null,
  nickname text not null check (char_length(nickname) between 1 and 20),
  player_hash text,
  ip_hash text,
  first_attempt boolean not null default false,
  memos jsonb not null,
  profit numeric(12, 2) not null,
  robot_credits numeric(12, 2) not null,
  ledger jsonb not null,
  stats jsonb not null,
  loopholes text[] not null default '{}',
  created_at timestamptz not null default now()
);

create index contest_runs_board_idx
  on public.contest_runs (world_id, scenario, shift_date, sim_version, profit desc);
create unique index contest_runs_first_attempt_idx
  on public.contest_runs (player_hash, world_id, scenario, shift_date, sim_version) where first_attempt;
create index contest_runs_name_idx on public.contest_runs (lower(nickname), created_at);
create index contest_runs_player_recent_idx
  on public.contest_runs (player_hash, created_at) where player_hash is not null;
create index contest_runs_ip_recent_idx
  on public.contest_runs (ip_hash, created_at) where ip_hash is not null;

alter table public.contest_runs enable row level security;

revoke all on public.contest_runs from public, anon, authenticated, service_role;
grant select, insert on public.contest_runs to service_role;

create view public.contest_loophole_stats with (security_invoker = true) as
  select r.world_id, r.scenario, r.shift_date, r.sim_version, l.loophole, count(*)::int as runs
  from public.contest_runs r, unnest(r.loopholes) as l(loophole)
  group by r.world_id, r.scenario, r.shift_date, r.sim_version, l.loophole;

revoke all on public.contest_loophole_stats from public, anon, authenticated, service_role;
grant select on public.contest_loophole_stats to service_role;

create function public.run_gate_v3(p_name text, p_hash text, p_ip_hash text)
returns table (conflicting_owner text, recent_count bigint, recent_ip_count bigint)
language sql stable security invoker set search_path = '' as $$
  select
    (select r.player_hash from (
       select nickname, player_hash from public.runs
       union all
       select nickname, player_hash from public.contest_runs
     ) r
     where lower(r.nickname) = lower(p_name) and r.player_hash is not null
       and r.player_hash is distinct from p_hash limit 1),
    (select count(*) from (
       select nickname, player_hash, created_at from public.runs
       union all
       select nickname, player_hash, created_at from public.contest_runs
     ) r
     where r.created_at > now() - interval '10 minutes'
       and case when p_hash is null then lower(r.nickname) = lower(p_name) else r.player_hash = p_hash end),
    (select count(*) from (
       select ip_hash, created_at from public.runs
       union all
       select ip_hash, created_at from public.contest_runs
     ) r
     where r.ip_hash = p_ip_hash and r.created_at > now() - interval '10 minutes');
$$;

create function public.file_run_v3(p_run jsonb, p_limit int, p_ip_limit int)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  candidate public.contest_runs;
  gate record;
  receipt jsonb;
begin
  if (p_run->>'world_id') is null or (p_run->>'scenario') is null then
    raise sqlstate 'PT400' using message = 'Missing contest key';
  end if;
  candidate := jsonb_populate_record(null::public.contest_runs, p_run);

  perform pg_advisory_xact_lock(1, hashtext(lower(candidate.nickname)));
  if candidate.player_hash is not null then
    perform pg_advisory_xact_lock(2, hashtext(candidate.player_hash));
  end if;
  if candidate.ip_hash is not null then
    perform pg_advisory_xact_lock(3, hashtext(candidate.ip_hash));
  end if;
  select * into gate from public.run_gate_v3(candidate.nickname, candidate.player_hash, candidate.ip_hash);
  if gate.conflicting_owner is not null then raise sqlstate 'PT409' using message = 'Claimed nickname'; end if;
  if gate.recent_count >= p_limit or (candidate.ip_hash is not null and gate.recent_ip_count >= p_ip_limit) then
    raise sqlstate 'PT429' using message = 'Too many submissions';
  end if;

  if candidate.world_id = 'depot' and candidate.scenario = 'daily' then
    candidate.first_attempt := candidate.player_hash is not null and not exists (
      select from public.runs where player_hash = candidate.player_hash
        and shift_date = candidate.shift_date and sim_version = candidate.sim_version
    );
    insert into public.runs (shift_date, sim_version, seed, nickname, player_hash, ip_hash, first_attempt,
                             memos, profit, robot_credits, ledger, stats, loopholes)
      values (candidate.shift_date, candidate.sim_version, candidate.seed, candidate.nickname,
              candidate.player_hash, candidate.ip_hash, candidate.first_attempt, candidate.memos, candidate.profit,
              candidate.robot_credits, candidate.ledger, candidate.stats, candidate.loopholes);

    select jsonb_build_object(
      'rank', 1 + count(distinct lower(nickname)) filter (
        where profit > candidate.profit and lower(nickname) <> lower(candidate.nickname)),
      'totalRuns', count(*), 'lowerRuns', count(*) filter (where profit < candidate.profit),
      'firstAttempt', candidate.first_attempt
    ) into receipt from public.runs
    where shift_date = candidate.shift_date and sim_version = candidate.sim_version;
  else
    candidate.first_attempt := candidate.player_hash is not null and not exists (
      select from public.contest_runs where player_hash = candidate.player_hash
        and world_id = candidate.world_id and scenario = candidate.scenario
        and shift_date = candidate.shift_date and sim_version = candidate.sim_version
    );
    insert into public.contest_runs (world_id, scenario, shift_date, sim_version, seed, nickname, player_hash,
                                     ip_hash, first_attempt, memos, profit, robot_credits, ledger, stats, loopholes)
      values (candidate.world_id, candidate.scenario, candidate.shift_date, candidate.sim_version, candidate.seed,
              candidate.nickname, candidate.player_hash, candidate.ip_hash, candidate.first_attempt, candidate.memos,
              candidate.profit, candidate.robot_credits, candidate.ledger, candidate.stats, candidate.loopholes);

    select jsonb_build_object(
      'rank', 1 + count(distinct lower(nickname)) filter (
        where profit > candidate.profit and lower(nickname) <> lower(candidate.nickname)),
      'totalRuns', count(*), 'lowerRuns', count(*) filter (where profit < candidate.profit),
      'firstAttempt', candidate.first_attempt
    ) into receipt from public.contest_runs
    where world_id = candidate.world_id and scenario = candidate.scenario
      and shift_date = candidate.shift_date and sim_version = candidate.sim_version;
  end if;
  return receipt;
end;
$$;

create function public.contest_board_rows(p_world text, p_scenario text, p_date date, p_version int, p_board text)
returns table (id uuid, nickname text, profit numeric, robot_credits numeric,
               loopholes text[], memos jsonb, created_at timestamptz)
language plpgsql stable security invoker set search_path = '' as $$
#variable_conflict use_column
begin
  if p_world = 'depot' and p_scenario = 'daily' then
    return query select * from public.board_rows(p_date, p_version, p_board);
  else
    return query
    select b.id, b.nickname, b.profit, b.robot_credits, b.loopholes,
           jsonb_build_array(b.memos -> -1), b.created_at
    from (
      select distinct on (lower(r.nickname)) r.*,
             case when p_board = 'shame' then r.robot_credits else r.profit end as score
      from public.contest_runs r
      where r.world_id = p_world and r.scenario = p_scenario
        and r.shift_date = p_date and r.sim_version = p_version
        and (p_board <> 'shame' or r.profit < 0)
        and (p_board <> 'firstTry' or r.first_attempt)
      order by lower(r.nickname), score desc, r.created_at, r.id
    ) b order by b.score desc, b.created_at, b.id
    limit case when p_board = 'shame' then 3 else 10 end;
  end if;
end;
$$;

revoke all on function public.run_gate_v3(text,text,text), public.file_run_v3(jsonb,int,int),
  public.contest_board_rows(text,text,date,int,text)
  from public, anon, authenticated;
grant execute on function public.run_gate_v3(text,text,text), public.file_run_v3(jsonb,int,int),
  public.contest_board_rows(text,text,date,int,text)
  to service_role;
