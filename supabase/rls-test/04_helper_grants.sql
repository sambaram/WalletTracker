-- ===========================================================================
-- 04_helper_grants.sql — REVIEW & TIGHTEN helper-schema privileges
-- ===========================================================================
-- WHY THIS FILE EXISTS (review finding: over-broad HELPER grants)
--
-- 02_test_helpers.sql ends with a blanket sweep:
--     grant execute on all functions in schema test to anon, authenticated, service_role;
--     grant select, insert, update on all tables in schema test to anon, authenticated, service_role;
--     grant usage, select on all sequences in schema test to anon, authenticated, service_role;
--
-- That is convenient but WIDER than the harness needs:
--   * `truncate` on test.results / test.known_findings / test.env_facts is what
--     reset() actually calls. anon/authenticated never call reset() — only the
--     operator (02) and test.begin_file() (which runs AFTER reset_context() has
--     restored the superuser role) do. So anon/authenticated do NOT need it.
--   * Only test.record / test.record_known_finding / expect_* write results, and
--     every test file calls them. They therefore DO need INSERT (but not UPDATE
--     or DELETE) on the result tables.
--   * test.env_facts is written only by preflight() (operator) and read only by
--     summary() (operator). anon/authenticated need neither.
--
-- NOTE: this file does not, by itself, produce a hard failure if the blanket
-- grants are still present — it DETECTS the over-broad privileges and reports
-- them, so the review is visible in the run output. The introspection query at
-- the end is the authoritative evidence.
--
-- Run this AFTER 02_test_helpers.sql. Safe to re-run.
-- ===========================================================================

-- Ensure a clean baseline: revoke the excess, then re-grant the minimum.
-- Comment the two REVOKE lines out if you deliberately want the blanket grants.
revoke insert, update, delete, truncate on table test.env_facts from anon, authenticated;
revoke update, delete, truncate on table test.results from anon, authenticated;
revoke update, delete, truncate on table test.known_findings from anon, authenticated;

-- Re-assert the privileges the helpers genuinely require.
--   test.record / test.record_known_finding  -> INSERT into the result tables
--   test.expect_* / test.record              -> SELECT the result tables (none
--                                               actually read them, but keeping
--                                               SELECT costs nothing and makes
--                                               the audit trail readable)
grant select, insert on table test.results         to anon, authenticated;
grant select, insert on table test.known_findings  to anon, authenticated;

-- Sequences back the serial PKs.
grant usage, select on all sequences in schema test to anon, authenticated;

-- ===========================================================================
-- Introspection: report exactly which roles hold which privileges. This is the
-- evidence for the "minimum required privileges" claim.
-- ===========================================================================
\echo '=== Helper-schema privileges AFTER tightening ==='
select grantee, table_name,
       string_agg(privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'test'
  and grantee in ('anon', 'authenticated', 'service_role')
group by grantee, table_name
order by table_name, grantee;

\echo '=== HELPER: which functions can anon/authenticated execute? ==='
select r.rolname as role, count(*) as executable_helper_functions
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
cross join (values ('anon'), ('authenticated')) as r(rolname)
where n.nspname = 'test'
  and has_function_privilege(r.rolname, p.oid, 'EXECUTE')
group by r.rolname
order by r.rolname;

\echo '=== FORBIDDEN check: anon/authenticated must NOT hold TRUNCATE/UPDATE/DELETE on result tables ==='
select grantee, table_name, privilege_type
from information_schema.role_table_grants
where table_schema = 'test'
  and grantee in ('anon', 'authenticated')
  and privilege_type in ('TRUNCATE', 'UPDATE', 'DELETE')
order by table_name, grantee, privilege_type;
-- Expect ZERO rows above. Any row is an over-grant that must be justified.
