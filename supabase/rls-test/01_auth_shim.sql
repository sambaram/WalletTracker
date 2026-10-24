-- ===========================================================================
-- 01_auth_shim.sql — CONDITIONAL fallback ONLY
-- ===========================================================================
-- Run this ONLY if 00_prereq_check.sql section 4 returned NO ROWS, i.e. the
-- image did not provide auth.uid().
--
-- ⚠️ HONESTY WARNING — READ THIS
-- If you run this file, the policies you then test are evaluated against THIS
-- shim, not against Supabase's own auth.uid(). If this implementation differs
-- even subtly from the real one, the tests validate the shim and NOT the
-- platform. Any result produced this way must be reported as
--   "validated against a request.jwt.claims shim"
-- and never as "RLS verified against Supabase".
--
-- The shim is deliberately minimal and mirrors the documented Supabase
-- behaviour: auth.uid() reads request.jwt.claims -> 'sub' and returns uuid.
--
-- Scope note: verified that NO migration in this repo references auth.users,
-- so we do not need to emulate that table. Only auth.uid() is required.

-- Roles are created by the supabase/postgres init script. Guard anyway so the
-- shim is safe to run on a stock image too.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    -- bypassrls mirrors Supabase: service_role bypasses policies.
    create role service_role nologin noinherit bypassrls;
  end if;
end $$;

create schema if not exists auth;

-- Mirrors Supabase auth.uid(): reads the 'sub' claim from request.jwt.claims.
-- Returns NULL when claims are absent/empty — which is exactly the
-- "authenticated without claims" case the test matrix must probe.
create or replace function auth.uid() returns uuid
language sql stable
as $$
  select nullif(
    current_setting('request.jwt.claims', true)::json ->> 'sub',
    ''
  )::uuid
$$;

-- Mirrors Supabase auth.role(). Useful for asserting which role a request ran as.
create or replace function auth.role() returns text
language sql stable
as $$
  select coalesce(
    current_setting('request.jwt.claims', true)::json ->> 'role',
    current_user
  )
$$;

-- Match the real platform's grants so policy resolution behaves identically.
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;
grant execute on function auth.role() to anon, authenticated, service_role;

-- Record that auth.uid() is a SHIM rather than the platform implementation, so
-- test.summary() can label results accordingly (review finding H-1).
-- test.env_facts is created by 02_test_helpers.sql; guard in case this file is
-- run before it.
do $$
begin
  if exists (select 1 from pg_tables where schemaname = 'test' and tablename = 'env_facts') then
    insert into test.env_facts (key, value) values ('auth_uid_source', 'shim')
    on conflict (key) do update set value = 'shim';
  end if;
end $$;

\echo 'auth shim installed: auth.uid() and auth.role() now available.'
\echo 'IMPORTANT: results are SHIM-VALIDATED, not verified against real Supabase auth.'

