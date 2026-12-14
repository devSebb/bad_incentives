-- Operator script: hourly IP-hash retention. NOT a migration.
-- `supabase db push` does not run it and it adds no migration history entry.
-- Run it by hand as the postgres role, only after
-- 20261212000000_ip_rate_limit.sql and 20261212040211_contest_boards.sql
-- are applied.
--
-- It installs gd_maintenance.expire_ip_hashes(), which no API role can call.
-- Each call sets ip_hash to null on public.runs and public.contest_runs rows
-- older than one hour, at most 5000 rows per table. Only ip_hash becomes
-- null: no other column changes and no row is deleted. The function returns
-- counts only and never returns or logs an IP hash. The 10-minute rate
-- limit window is untouched.
--
-- One atomic statement. The whole file is a single DO block. It needs no
-- outer transaction and must not be split. If any check fails, nothing is
-- kept, so the function is never visible with its default PUBLIC EXECUTE.
--
-- Fails closed. It runs only as the postgres role. It refuses:
--   - any other role;
--   - a gd_maintenance schema or function that is untrusted or not owned
--     by postgres;
--   - a SECURITY DEFINER function;
--   - any extra overload, function, relation or type in the schema;
--   - any PUBLIC, anon, authenticated, service_role or other-role grant on
--     the schema or function.
-- It does not repair these and does not take over pre-existing objects. A
-- rerun is accepted only on a clean, postgres-owned install. To drain a
-- backlog, call the function again. A result of 0 and 0 only means no
-- eligible, unlocked row was picked; it does not prove the backlog is gone.
-- Before you conclude that, check its size and age with aggregate counts only:
--   select count(*), min(created_at) from public.runs
--     where ip_hash is not null and created_at < now() - interval '1 hour';
-- and the same query on public.contest_runs.
--
-- schedule_ip_hash_cleanup.sql repeats the same checks. The scheduler is
-- refused unless this target is clean, even when the job is already
-- installed, and it is refused when cron.job is row-filtered.
--
-- Installer and scheduler serialize on one advisory lock. That lock covers
-- only installers that use these scripts. It does NOT protect against
-- uncontrolled job creation or DDL by other roles, so the result is not
-- overwrite-proof.
--
-- Not superuser-free in every respect: the scripts need the postgres role
-- and CREATE rights on the database. They require no superuser and set no
-- roles.
--
-- Limitation: on hosted Supabase the checks may refuse if the platform's
-- default ACLs or RLS on cron.job apply. Do not work around that. Report it.
--
-- A verification run may still wrap the file (these lines are comments only):
--   begin;
--   <paste this file>
--   select * from gd_maintenance.expire_ip_hashes();
--   rollback;

do $install$
declare
  ns_oid oid;
  fn_oid oid;
begin
  if current_user <> 'postgres' then
    raise exception
      'run this script as the postgres role, not %; nothing was changed', current_user;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('gd_maintenance.ip_hash_installer'));

  ns_oid := pg_catalog.to_regnamespace('gd_maintenance');
  fn_oid := pg_catalog.to_regprocedure('gd_maintenance.expire_ip_hashes()');

  if not exists (
    select from pg_catalog.pg_attribute
    where attrelid = pg_catalog.to_regclass('public.runs')
      and attname = 'ip_hash' and not attisdropped
  ) or not exists (
    select from pg_catalog.pg_attribute
    where attrelid = pg_catalog.to_regclass('public.contest_runs')
      and attname = 'ip_hash' and not attisdropped
  ) then
    raise exception
      'apply 20261212000000_ip_rate_limit.sql and 20261212040211_contest_boards.sql first';
  end if;

  -- Pre-install refusal: nothing is modified before this passes.
  if (ns_oid is not null and (
    pg_catalog.pg_get_userbyid((select nspowner from pg_catalog.pg_namespace where oid = ns_oid)) <> 'postgres'
    or exists (select from pg_catalog.pg_namespace n, pg_catalog.aclexplode(coalesce(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) a where n.oid = ns_oid and a.grantee <> n.nspowner)
    or exists (select from pg_catalog.pg_proc where pronamespace = ns_oid and oid is distinct from coalesce(fn_oid, 0::oid))
    or exists (select from pg_catalog.pg_class where relnamespace = ns_oid)
    or exists (select from pg_catalog.pg_type where typnamespace = ns_oid)
  )) or (fn_oid is not null and (
    exists (select from pg_catalog.pg_proc p where p.oid = fn_oid and (pg_catalog.pg_get_userbyid(p.proowner) <> 'postgres' or p.prosecdef))
    or exists (select from pg_catalog.pg_proc p, pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a where p.oid = fn_oid and a.grantee <> p.proowner)
  )) then
    raise exception
      'gd_maintenance exists and is not a clean postgres-owned target; refusing to take it over';
  end if;

  -- Not exposed to the Data API; keep it that way.
  create schema if not exists gd_maintenance;

  -- Oldest rows first, in bounded batches. Rows locked by another session are
  -- skipped and picked up by a later call.
  create or replace function gd_maintenance.expire_ip_hashes()
  returns table (depot_cleared bigint, city_cleared bigint)
  language sql volatile security invoker set search_path = '' as $$
    with depot_picked as (
      select id from public.runs
      where ip_hash is not null and created_at < now() - interval '1 hour'
      order by created_at, id limit 5000
      for update skip locked
    ),
    depot_done as (
      update public.runs r set ip_hash = null
      from depot_picked p where r.id = p.id
      returning r.id
    ),
    city_picked as (
      select id from public.contest_runs
      where ip_hash is not null and created_at < now() - interval '1 hour'
      order by created_at, id limit 5000
      for update skip locked
    ),
    city_done as (
      update public.contest_runs r set ip_hash = null
      from city_picked p where r.id = p.id
      returning r.id
    )
    select (select count(*) from depot_done), (select count(*) from city_done);
  $$;

  comment on function gd_maintenance.expire_ip_hashes() is 'Operator only: clears ip_hash after one hour.';

  -- No grant to any role: only the owner runs this.
  revoke all on schema gd_maintenance from public, anon, authenticated, service_role;
  revoke all on function gd_maintenance.expire_ip_hashes() from public, anon, authenticated, service_role;

  -- Post-install verification: a hard assertion on what was just created.
  ns_oid := pg_catalog.to_regnamespace('gd_maintenance');
  fn_oid := pg_catalog.to_regprocedure('gd_maintenance.expire_ip_hashes()');

  if ns_oid is null or fn_oid is null
    or pg_catalog.pg_get_userbyid((select nspowner from pg_catalog.pg_namespace where oid = ns_oid)) <> 'postgres'
    or exists (select from pg_catalog.pg_namespace n, pg_catalog.aclexplode(coalesce(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) a where n.oid = ns_oid and a.grantee <> n.nspowner)
    or exists (select from pg_catalog.pg_proc where pronamespace = ns_oid and oid is distinct from coalesce(fn_oid, 0::oid))
    or exists (select from pg_catalog.pg_class where relnamespace = ns_oid)
    or exists (select from pg_catalog.pg_type where typnamespace = ns_oid)
    or exists (select from pg_catalog.pg_proc p where p.oid = fn_oid and (pg_catalog.pg_get_userbyid(p.proowner) <> 'postgres' or p.prosecdef))
    or exists (select from pg_catalog.pg_proc p, pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a where p.oid = fn_oid and a.grantee <> p.proowner)
  then
    raise exception
      'post-install check failed: gd_maintenance is not a clean postgres-owned target; nothing was kept';
  end if;
end
$install$;
