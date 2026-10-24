-- ===========================================================================
-- 00_prereq_check.sql — VERIFY what the image actually provides
-- ===========================================================================
-- Run this BEFORE the migrations. It reports facts; it does not assume them.
--
-- Rationale: the supabase/postgres init script creates the roles
-- anon / authenticated / service_role, but was verified NOT to create the
-- `auth` schema or auth.uid(). Every policy in 0000/0001 calls auth.uid(),
-- so we must know the real state before running migrations, rather than
-- discovering it from a confusing mid-migration error.
--
-- This script is READ-ONLY apart from creating nothing. It only inspects.

\echo '=== 1. Required roles ==='
select rolname,
       case when rolbypassrls then 'BYPASSRLS' else 'rls-enforced' end as rls_behaviour,
       not rolcanlogin as nologin
from pg_roles
where rolname in ('anon', 'authenticated', 'service_role', 'authenticator', 'supabase_admin')
order by rolname;

\echo '=== 2. Roles missing (expected: none) ==='
select r.expected as missing_role
from (values ('anon'), ('authenticated'), ('service_role')) as r(expected)
where not exists (select 1 from pg_roles p where p.rolname = r.expected);

\echo '=== 3. Is the auth schema present? ==='
select nspname as auth_schema_present
from pg_namespace where nspname = 'auth';

\echo '=== 4. Is auth.uid() present (and its signature)? ==='
select p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as args,
       pg_get_function_result(p.oid) as returns,
       p.prosecdef as security_definer
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'auth' and p.proname in ('uid', 'role', 'jwt');

\echo '=== 5. Server version ==='
select version();

\echo '=== 6. gen_random_uuid available? (needed by 0000/0001) ==='
select exists (
  select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where p.proname = 'gen_random_uuid'
) as gen_random_uuid_available;

\echo '=== 7. VERDICT ==='
-- If section 4 returns no rows, the image does NOT provide auth.uid() and
-- 01_auth_shim.sql MUST be run before the migrations.
select case
  when exists (select 1 from pg_namespace where nspname = 'auth')
   and exists (
     select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'auth' and p.proname = 'uid')
  then 'auth.uid() PRESENT - run migrations directly, skip 01_auth_shim.sql'
  else 'auth.uid() ABSENT - run 01_auth_shim.sql before migrations'
end as verdict;
