-- Operator script: schedule the hourly IP-hash cleanup. NOT a migration.
-- `supabase db push` does not run it and it adds no migration history entry.
-- This is the second, separately approved step. Run it by hand as the
-- postgres role, only after:
--   1. ip_hash_cleanup.sql is applied in this database, and
--   2. an approved operator has enabled the pg_cron extension.
--
-- It never creates the extension, stores no credentials, changes no roles
-- or grants, and does not touch other jobs. Its only write is one new cron
-- job, and only when no job with this name or command exists:
--   name      gd-expire-ip-hashes
--   schedule  0 * * * *  (hourly)
--   command   select gd_maintenance.expire_ip_hashes();
-- The command takes no input. It never overwrites: a job that already
-- matches exactly is left alone, and any other job with this name or
-- command stops the script with nothing changed.
--
-- One atomic statement. Every check and the only write are a single DO
-- block. It needs no outer transaction and must not be split. It refuses
-- before writing. If the post-check after the write fails, the statement
-- is rolled back and no job is kept. The select after the block is
-- read-only.
--
-- Fails closed. It runs only as the postgres role. It refuses:
--   - any other role;
--   - a gd_maintenance schema or function that is missing, untrusted or
--     not owned by postgres;
--   - a SECURITY DEFINER function;
--   - any extra overload, function, relation or type in the schema;
--   - any PUBLIC, anon, authenticated, service_role or other-role grant on
--     the schema or function;
--   - a cron.job that is row-filtered for this role, because it cannot
--     then see every job;
--   - a cron configuration it cannot verify (see "Cron target").
-- It does not repair these and does not take over pre-existing objects or
-- jobs. The scheduler is refused unless the target is clean, even when the
-- job is already installed.
--
-- Cron target. Before it reads or writes cron.job, it accepts only:
--   - cron.use_background_workers of on or off;
--   - cron.database_name equal to the current database;
--   - cron.log_run = on, which is needed for verification;
--   - a non-empty cron.host. In connection mode (background workers off)
--     it must be localhost, 127.0.0.1, ::1, or an absolute socket
--     directory that exactly equals one entry of unix_socket_directories.
--     In background-worker mode its shape is not checked, because those
--     workers are local by construction.
-- In both modes the job's nodename must equal cron.host and its nodeport
-- must equal the server port. cron.schedule itself writes cron.host and
-- the server port to a new job, so the post-check is a backstop, not the
-- main guard.
--
-- Limits. Installer and scheduler serialize on one advisory lock. That
-- lock serializes only installers that use these scripts. The script does
-- NOT guard against uncontrolled job creation or DDL by other roles, so
-- the result is not overwrite-proof.
--
-- The script needs the postgres role and sets no roles. Reading the cron.*
-- settings, and unix_socket_directories in connection mode, may need
-- superuser or pg_read_all_settings. If a read fails, the script errors
-- and changes nothing. On hosted Supabase the checks may refuse, for
-- example because of these settings or the platform's default ACLs or RLS
-- on cron.job. Do not work around that. Report it.
--
-- A verification run may still wrap the file (these lines are comments only):
--   begin;
--   <paste this file>
--   rollback;
-- The final select is read-only. It shows the job row, the cron mode and
-- the target.

do $schedule$
declare
  job_name constant text := 'gd-expire-ip-hashes';
  job_schedule constant text := '0 * * * *';
  job_command constant text := 'select gd_maintenance.expire_ip_hashes();';
  ns_oid oid;
  fn_oid oid;
  total_matches bigint;
  exact_matches bigint;
  bg_mode text;
  pg_cron_db text;
  log_run text;
  cron_host text;
  pg_port int;
  socket_dirs text[];
begin
  if current_user <> 'postgres' then
    raise exception
      'run this script as the postgres role, not %; nothing was changed', current_user;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('gd_maintenance.ip_hash_installer'));

  ns_oid := pg_catalog.to_regnamespace('gd_maintenance');
  fn_oid := pg_catalog.to_regprocedure('gd_maintenance.expire_ip_hashes()');

  if not exists (select from pg_catalog.pg_extension where extname = 'pg_cron')
    or pg_catalog.to_regclass('cron.job') is null
  then
    raise exception 'pg_cron is not enabled; an approved operator must enable it first';
  end if;

  if pg_catalog.row_security_active('cron.job') then
    raise exception
      'row security applies to cron.job for role %, so not every job can be seen; refusing rather than assuming no matching job exists; nothing was changed', current_user;
  end if;

  if ns_oid is null or fn_oid is null then
    raise exception 'run ip_hash_cleanup.sql first';
  end if;

  -- Checked on every run, even when the job is already installed.
  if pg_catalog.pg_get_userbyid((select nspowner from pg_catalog.pg_namespace where oid = ns_oid)) <> 'postgres'
    or exists (select from pg_catalog.pg_namespace n, pg_catalog.aclexplode(coalesce(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) a where n.oid = ns_oid and a.grantee <> n.nspowner)
    or exists (select from pg_catalog.pg_proc where pronamespace = ns_oid and oid is distinct from coalesce(fn_oid, 0::oid))
    or exists (select from pg_catalog.pg_class where relnamespace = ns_oid)
    or exists (select from pg_catalog.pg_type where typnamespace = ns_oid)
    or exists (select from pg_catalog.pg_proc p where p.oid = fn_oid and (pg_catalog.pg_get_userbyid(p.proowner) <> 'postgres' or p.prosecdef))
    or exists (select from pg_catalog.pg_proc p, pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) a where p.oid = fn_oid and a.grantee <> p.proowner)
  then
    raise exception
      'gd_maintenance is not a clean postgres-owned target; refusing to schedule; nothing was changed';
  end if;

  -- The cron target is validated before cron.job is read or written.
  bg_mode := pg_catalog.current_setting('cron.use_background_workers', true);
  pg_cron_db := pg_catalog.current_setting('cron.database_name', true);
  log_run := pg_catalog.current_setting('cron.log_run', true);
  cron_host := pg_catalog.current_setting('cron.host', true);
  pg_port := pg_catalog.current_setting('port')::int;

  if bg_mode is distinct from 'on' and bg_mode is distinct from 'off' then
    raise exception
      'cron.use_background_workers is neither on nor off, so the cron mode cannot be verified; nothing was changed';
  end if;

  if pg_cron_db is distinct from pg_catalog.current_database() then
    raise exception
      'cron.database_name is not the current database %; refusing to schedule here; nothing was changed', pg_catalog.current_database();
  end if;

  if log_run is distinct from 'on' then
    raise exception
      'cron.log_run is not on; it is needed for verification; nothing was changed';
  end if;

  if cron_host is null or cron_host = '' then
    raise exception
      'cron.host is not set, so the job target cannot be verified; nothing was changed';
  end if;

  -- Connection mode connects to cron.host, so it must be local. Background
  -- workers are local by construction.
  if bg_mode = 'off' and cron_host not in ('localhost', '127.0.0.1', '::1') then
    socket_dirs := pg_catalog.string_to_array(pg_catalog.current_setting('unix_socket_directories'), ',');
    if not pg_catalog.starts_with(cron_host, '/')
      or not exists (select from pg_catalog.unnest(socket_dirs) as d(entry) where pg_catalog.btrim(d.entry) = cron_host)
    then
      raise exception
        'cron.host is not localhost, 127.0.0.1, ::1 or an absolute path that exactly equals one unix_socket_directories entry; refusing a target that is not verifiably local; nothing was changed';
    end if;
  end if;

  select count(*), count(*) filter (where jobname = job_name and schedule = job_schedule
      and command = job_command and database = pg_catalog.current_database()
      and username = current_user and active and nodename = cron_host and nodeport = pg_port)
    into total_matches, exact_matches
    from cron.job where jobname = job_name or command = job_command;

  -- cron.schedule would update a same-named job but keep its nodename,
  -- nodeport and active flag, so it runs only when nothing matches.
  if total_matches = 0 then
    perform cron.schedule(job_name, job_schedule, job_command);
  elsif total_matches = 1 and exact_matches = 1 then
    raise notice 'job % is already in place; nothing changed', job_name;
  else
    raise exception 'unexpected job(s) matching % exist; nothing was changed', job_name;
  end if;

  -- Post-check: a raise here rolls back any job written above.
  select count(*), count(*) filter (where jobname = job_name and schedule = job_schedule
      and command = job_command and database = pg_catalog.current_database()
      and username = current_user and active and nodename = cron_host and nodeport = pg_port)
    into total_matches, exact_matches
    from cron.job where jobname = job_name or command = job_command;

  if total_matches <> 1 or exact_matches <> 1 then
    raise exception
      'job % is not exactly the expected target; the transaction is rolled back and no job is kept', job_name;
  end if;

  raise notice 'gd-expire-ip-hashes: use_background_workers=% cron_host=% port=% database=%', bg_mode, cron_host, pg_port, pg_catalog.current_database();
end
$schedule$;

select j.jobid, j.jobname, j.schedule, j.command, j.database, j.username, j.active,
       j.nodename, j.nodeport,
       pg_catalog.current_setting('cron.use_background_workers', true) as use_background_workers,
       pg_catalog.current_setting('cron.host', true) as cron_host,
       pg_catalog.current_setting('port') as server_port
  from cron.job j where j.jobname = 'gd-expire-ip-hashes';
