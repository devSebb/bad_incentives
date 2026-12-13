-- Test fixture, not a migration. Never copy into supabase/migrations: Supabase Auth owns the real schema.
-- Only the auth columns the account migration reads, with the ownership and grants that matter to it: the tables
-- belong to supabase_auth_admin with RLS on, the migration role may read and reference them, service_role may not.

create schema auth authorization supabase_auth_admin;
set role supabase_auth_admin;

create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  email_confirmed_at timestamptz,
  banned_until timestamptz,
  deleted_at timestamptz
);
create table auth.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  not_after timestamptz
);
alter table auth.users enable row level security;
alter table auth.sessions enable row level security;

grant usage on schema auth to anon, authenticated, service_role, bi_migrator;
grant select, references on auth.users to bi_migrator;
grant select on auth.sessions to bi_migrator;
