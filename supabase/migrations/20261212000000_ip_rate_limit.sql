-- Step 1 of 2 (additive only): add the IP bucket and service-only filing RPCs.
-- Requires 20261211013907_lock_runs.sql first so the IP hashes stay private.
-- Keep run_gate(text,text) and file_run(jsonb,int) until the old route is retired.

do $$ begin
  if has_any_column_privilege('anon', 'public.runs', 'select')
     or has_any_column_privilege('authenticated', 'public.runs', 'select') then
    raise exception 'apply 20261211013907_lock_runs.sql first';
  end if;
end $$;

alter table public.runs add column ip_hash text;
create index runs_ip_recent_idx on public.runs (ip_hash, created_at) where ip_hash is not null;

create function public.run_gate_v2(p_name text, p_hash text, p_ip_hash text)
returns table (conflicting_owner text, recent_count bigint, recent_ip_count bigint)
language sql stable security invoker set search_path = '' as $$
  select
    (select player_hash from public.runs
     where lower(nickname) = lower(p_name) and player_hash is not null
       and player_hash is distinct from p_hash limit 1),
    (select count(*) from public.runs
     where created_at > now() - interval '10 minutes'
       and case when p_hash is null then lower(nickname) = lower(p_name) else player_hash = p_hash end),
    (select count(*) from public.runs
     where ip_hash = p_ip_hash and created_at > now() - interval '10 minutes');
$$;

create function public.file_run_v2(p_run jsonb, p_limit int, p_ip_limit int)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  candidate public.runs := jsonb_populate_record(null::public.runs, p_run);
  gate record;
  receipt jsonb;
begin
  -- Keep the legacy name/player lock order and acquire the IP lock last.
  perform pg_advisory_xact_lock(1, hashtext(lower(candidate.nickname)));
  if candidate.player_hash is not null then
    perform pg_advisory_xact_lock(2, hashtext(candidate.player_hash));
  end if;
  if candidate.ip_hash is not null then
    perform pg_advisory_xact_lock(3, hashtext(candidate.ip_hash));
  end if;
  select * into gate from public.run_gate_v2(candidate.nickname, candidate.player_hash, candidate.ip_hash);
  if gate.conflicting_owner is not null then raise sqlstate 'PT409' using message = 'Claimed nickname'; end if;
  if gate.recent_count >= p_limit or (candidate.ip_hash is not null and gate.recent_ip_count >= p_ip_limit) then
    raise sqlstate 'PT429' using message = 'Too many submissions';
  end if;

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
  return receipt;
end;
$$;

revoke all on function public.run_gate_v2(text,text,text), public.file_run_v2(jsonb,int,int)
  from public, anon, authenticated;
grant execute on function public.run_gate_v2(text,text,text), public.file_run_v2(jsonb,int,int)
  to service_role;
