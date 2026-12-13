-- M6 (additive only): private verified shifts for guests and accounts, one-time guest claims and saved looks.
-- The tables live in a schema the Data API does not expose. Only service_role may call the public gd_* functions,
-- and each runs as its caller, so every table privilege it needs is granted explicitly at the end.
-- public.runs, public.contest_runs and their functions are read here, never changed.

create schema gd_private;
revoke all on schema gd_private from public, anon, authenticated, service_role;
grant usage on schema gd_private to service_role;

-- The browser holds a random credential; only its SHA-256 verifier is stored. Rows are never deleted: a claimed
-- guest keeps its verifier and legacy player hash, also after the account is gone, so neither is accepted again.
create table gd_private.guests (
  verifier text primary key check (verifier ~ '^[0-9a-f]{64}$'),
  legacy_hash text unique check (legacy_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default now() + interval '30 days',
  claimed_at timestamptz,
  claimed_by uuid references auth.users (id) on delete set null,
  check (claimed_by is null or claimed_at is not null)
);
create index guests_claimed_by_idx on gd_private.guests (claimed_by) where claimed_by is not null;

-- Server-replayed shifts, saved by one guest or one account. Scores have the precision of the public boards,
-- so a private save and its ranked twin agree.
create table gd_private.shifts (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete cascade,
  guest text references gd_private.guests (verifier) on delete cascade,
  world_id text not null,
  scenario text not null,
  shift_date date not null,
  sim_version int not null check (sim_version > 0),
  memos jsonb not null check (jsonb_typeof(memos) = 'array'),
  score numeric(12, 2) not null,
  cases jsonb not null check (jsonb_typeof(cases) = 'array'),
  robots jsonb not null check (jsonb_typeof(robots) = 'array'),
  saved_at timestamptz not null default now(),
  check (num_nonnulls(user_id, guest) = 1)
);
-- One copy per owner, contest and timeline. jsonb text has a canonical key order; a full timeline is too long
-- for an index entry, so it is hashed.
create unique index shifts_user_key on gd_private.shifts
  (user_id, shift_date, world_id, scenario, sim_version, md5(memos::text)) where user_id is not null;
create unique index shifts_guest_key on gd_private.shifts
  (guest, shift_date, world_id, scenario, sim_version, md5(memos::text)) where guest is not null;

-- The exact public filings a legacy player ID owned when it was exchanged. Anything filed later under the same
-- ID is never linked. There is no foreign key: that would add triggers to the public stores.
create table gd_private.filings (
  store text not null check (store in ('runs', 'contest_runs')),
  run_id uuid not null,
  user_id uuid references auth.users (id) on delete cascade,
  guest text references gd_private.guests (verifier) on delete cascade,
  primary key (store, run_id),
  check (num_nonnulls(user_id, guest) = 1)
);
create index filings_user_idx on gd_private.filings (user_id) where user_id is not null;
create index filings_guest_idx on gd_private.filings (guest) where guest is not null;

-- Replays charged to the ten-minute budget.
create table gd_private.replays (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users (id) on delete cascade,
  guest text references gd_private.guests (verifier) on delete cascade,
  created_at timestamptz not null default now(),
  check (num_nonnulls(user_id, guest) = 1)
);
create index replays_user_idx on gd_private.replays (user_id, created_at) where user_id is not null;
create index replays_guest_idx on gd_private.replays (guest, created_at) where guest is not null;

create table gd_private.looks (
  user_id uuid not null references auth.users (id) on delete cascade,
  robot text not null check (char_length(robot) between 1 and 80),
  look jsonb not null check (jsonb_typeof(look) = 'object'),
  primary key (user_id, robot)
);

-- No policies: the API roles have no privileges here, and service_role bypasses RLS.
alter table gd_private.guests enable row level security;
alter table gd_private.shifts enable row level security;
alter table gd_private.filings enable row level security;
alter table gd_private.replays enable row level security;
alter table gd_private.looks enable row level security;

-- service_role cannot read auth tables. These two are the only definer functions, and answer yes or no.
create function gd_private.confirmed(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from auth.users
    where id = p_user and email_confirmed_at is not null and deleted_at is null
      and (banned_until is null or banned_until <= now()));
$$;

create function gd_private.active_session(p_user uuid, p_session uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select gd_private.confirmed(p_user) and exists (
    select from auth.sessions
    where id = p_session and user_id = p_user and (not_after is null or not_after > now()));
$$;

-- Exactly one valid identity, or PT403. Locking the guest makes a save wait for a claim in progress, then fail.
create function gd_private.check_owner(p_user uuid, p_guest text) returns void
language plpgsql volatile security invoker set search_path = '' as $$
begin
  if num_nonnulls(p_user, p_guest) = 1 then
    if p_user is not null then
      if gd_private.confirmed(p_user) then return; end if;
    else
      perform from gd_private.guests
        where verifier = p_guest and claimed_at is null and expires_at > now() for update;
      if found then return; end if;
    end if;
  end if;
  raise sqlstate 'PT403' using message = 'Invalid account or guest';
end;
$$;

create function public.gd_session(p_user uuid, p_session uuid) returns boolean
language sql stable security invoker set search_path = '' as $$
  select gd_private.active_session(p_user, p_session);
$$;

create function public.gd_guest(p_guest text) returns boolean
language sql stable security invoker set search_path = '' as $$
  select exists (
    select from gd_private.guests where verifier = p_guest and claimed_at is null and expires_at > now());
$$;

-- Trade possession of a legacy player ID for a guest session, once. If the response was lost, the same pair may
-- ask again while that guest is still usable. The retry links nothing new: the first snapshot stands.
create function public.gd_exchange(p_guest text, p_legacy text) returns boolean
language plpgsql volatile security invoker set search_path = '' as $$
begin
  -- The player lock of file_run_v2 and file_run_v3: a filing already in progress is counted, not lost.
  perform pg_advisory_xact_lock(2, hashtext(p_legacy));
  insert into gd_private.guests (verifier, legacy_hash) values (p_guest, p_legacy) on conflict do nothing;
  if not found then
    perform from gd_private.guests
      where verifier = p_guest and legacy_hash = p_legacy and claimed_at is null and expires_at > now() for update;
    if found then return true; end if;
    raise sqlstate 'PT409' using message = 'Already exchanged';
  end if;
  insert into gd_private.filings (store, run_id, guest)
    select 'runs', id, p_guest from public.runs where player_hash = p_legacy
    union all
    select 'contest_runs', id, p_guest from public.contest_runs where player_hash = p_legacy;
  if not found then raise sqlstate 'PT403' using message = 'Unknown player'; end if;
  return true;
end;
$$;

create function public.gd_claim(p_user uuid, p_guest text) returns boolean
language plpgsql volatile security invoker set search_path = '' as $$
declare
  prior record;
begin
  perform gd_private.check_owner(p_user, null);
  select claimed_at, claimed_by into prior from gd_private.guests where verifier = p_guest for update;
  if prior.claimed_at is not null then
    -- A retry by the same account is safe. claimed_by is null once that account is deleted.
    if prior.claimed_by = p_user then return true; end if;
    raise sqlstate 'PT409' using message = 'Already claimed';
  end if;
  perform gd_private.check_owner(null, p_guest);

  update gd_private.guests set claimed_at = now(), claimed_by = p_user where verifier = p_guest;
  update gd_private.filings set user_id = p_user, guest = null where guest = p_guest;
  -- A shift the account already saved keeps the account's copy.
  with moved as (delete from gd_private.shifts where guest = p_guest returning *)
  insert into gd_private.shifts
      (user_id, world_id, scenario, shift_date, sim_version, memos, score, cases, robots, saved_at)
    select p_user, world_id, scenario, shift_date, sim_version, memos, score, cases, robots, saved_at from moved
    on conflict do nothing;
  return true;
end;
$$;

-- Call before replaying. False means ten replays in the last ten minutes. A new guest hash starts a guest.
create function public.gd_budget(p_user uuid, p_guest text) returns boolean
language plpgsql volatile security invoker set search_path = '' as $$
begin
  if p_user is null and p_guest is not null then
    insert into gd_private.guests (verifier) values (p_guest) on conflict do nothing;
  end if;
  perform gd_private.check_owner(p_user, p_guest);
  perform pg_advisory_xact_lock(4, hashtext(coalesce(p_user::text, p_guest)));
  delete from gd_private.replays
    where (user_id = p_user or guest = p_guest) and created_at <= now() - interval '10 minutes';
  if (select count(*) from gd_private.replays where user_id = p_user or guest = p_guest) >= 10 then
    return false;
  end if;
  insert into gd_private.replays (user_id, guest) values (p_user, p_guest);
  return true;
end;
$$;

-- False means this owner already saved the same contest and timeline.
create function public.gd_save(p_user uuid, p_guest text, p_shift jsonb) returns boolean
language plpgsql volatile security invoker set search_path = '' as $$
declare
  contest jsonb := p_shift -> 'contest';
begin
  perform gd_private.check_owner(p_user, p_guest);
  insert into gd_private.shifts
      (user_id, guest, world_id, scenario, shift_date, sim_version, memos, score, cases, robots)
    values (p_user, p_guest, contest ->> 'world', contest ->> 'scenario', (contest ->> 'date')::date,
            (contest ->> 'simVersion')::int, p_shift -> 'memos', (p_shift ->> 'score')::numeric,
            p_shift -> 'cases', p_shift -> 'robots')
    on conflict do nothing;
  return found;
end;
$$;

create function public.gd_history(p_user uuid, p_offset int) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'contest', jsonb_build_object('world', h.world_id, 'date', h.shift_date, 'scenario', h.scenario,
                                    'simVersion', h.sim_version),
      'memos', h.memos, 'score', h.score, 'cases', h.cases, 'robots', h.robots,
      'ranked', h.source <> 'shifts', 'firstFiled', h.first_filed, 'savedAt', h.saved_at
    ) order by h.saved_at desc, h.source, h.id), '[]')
  from (
    select 'shifts' as source, s.id::text as id, s.world_id, s.scenario, s.shift_date, s.sim_version,
           s.memos, s.score, s.cases, s.robots, false as first_filed, s.saved_at
    from gd_private.shifts s where s.user_id = p_user
    union all
    select f.store, r.id::text, 'depot', 'daily', r.shift_date, r.sim_version,
           r.memos, r.profit, to_jsonb(r.loopholes), '[]', r.first_attempt, r.created_at
    from gd_private.filings f join public.runs r on r.id = f.run_id
    where f.user_id = p_user and f.store = 'runs'
    union all
    select f.store, r.id::text, r.world_id, r.scenario, r.shift_date, r.sim_version,
           r.memos, r.profit, to_jsonb(r.loopholes), '[]', r.first_attempt, r.created_at
    from gd_private.filings f join public.contest_runs r on r.id = f.run_id
    where f.user_id = p_user and f.store = 'contest_runs'
    order by saved_at desc, source, id
    limit 200 offset p_offset
  ) h;
$$;

create function public.gd_looks(p_user uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_object_agg(robot, look), '{}') from gd_private.looks where user_id = p_user;
$$;

create function public.gd_equip(p_user uuid, p_key text, p_look jsonb) returns boolean
language plpgsql volatile security invoker set search_path = '' as $$
begin
  perform gd_private.check_owner(p_user, null);
  insert into gd_private.looks (user_id, robot, look) values (p_user, p_key, p_look)
    on conflict (user_id, robot) do update set look = excluded.look;
  return true;
end;
$$;

-- No deletes on guests: nothing the server runs can free a consumed verifier or legacy hash.
revoke all on gd_private.guests, gd_private.shifts, gd_private.filings, gd_private.replays, gd_private.looks
  from public, anon, authenticated, service_role;
grant select, insert (verifier, legacy_hash), update (claimed_at, claimed_by) on gd_private.guests to service_role;
grant select, insert, delete on gd_private.shifts to service_role;
grant select, insert, update (user_id, guest) on gd_private.filings to service_role;
grant select, insert, delete on gd_private.replays to service_role;
grant select, insert, update (look) on gd_private.looks to service_role;

revoke all on function gd_private.confirmed(uuid), gd_private.active_session(uuid,uuid),
  gd_private.check_owner(uuid,text),
  public.gd_session(uuid,uuid), public.gd_guest(text), public.gd_exchange(text,text), public.gd_claim(uuid,text),
  public.gd_budget(uuid,text), public.gd_save(uuid,text,jsonb), public.gd_history(uuid,int),
  public.gd_looks(uuid), public.gd_equip(uuid,text,jsonb)
  from public, anon, authenticated;
grant execute on function gd_private.confirmed(uuid), gd_private.active_session(uuid,uuid),
  gd_private.check_owner(uuid,text),
  public.gd_session(uuid,uuid), public.gd_guest(text), public.gd_exchange(text,text), public.gd_claim(uuid,text),
  public.gd_budget(uuid,text), public.gd_save(uuid,text,jsonb), public.gd_history(uuid,int),
  public.gd_looks(uuid), public.gd_equip(uuid,text,jsonb)
  to service_role;
