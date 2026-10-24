-- ===========================================================================
-- 30_test_known_findings.sql — truthful reporting of documented issues
-- ===========================================================================
-- INDEPENDENTLY RUNNABLE: test.begin_file() resets results AND re-seeds.
--
-- These are NOT security passes. Each finding is recorded in
-- test.known_findings with an outcome of 'reproduced', 'not_reproduced' or
-- 'errored', and printed in a dedicated section of test.summary().
-- A 'reproduced' outcome means the vulnerability is still present.

select test.begin_file('30_test_known_findings');

-- ==========================================================================
-- KF1: user_wallet_limit() cross-user information disclosure
-- ==========================================================================
-- ORIGINAL DEFECT (0000:63-68): SECURITY DEFINER, takes the user id as a
-- PARAMETER with no check that the caller is that user, so any caller - even
-- anon, because EXECUTE was granted to PUBLIC - could learn another user's plan
-- wallet limit.
--
-- FIXED BY migration 0003:
--   * user_wallet_limit(_user) is now SELF-ONLY: it resolves the acting identity
--     from auth.uid() and returns NULL for any other id.
--   * current_wallet_limit() is the new, argument-free client entry point.
--   * service_user_wallet_limit(_user) holds the privileged lookup and is
--     EXECUTE-restricted to service_role.
--   * EXECUTE was revoked from PUBLIC/anon/authenticated accordingly.
--
-- This block is retained as a regression probe: it now reports
-- 'not_reproduced'. A 'reproduced' result would mean the disclosure returned.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();

-- Probe: as user A, ask for user B's limit. The free plan limit is 3 (0000:17).
-- If the probe returns '3', the disclosure is reproduced.
select test.report_known_finding(
  'KF1',
  'user_wallet_limit() discloses another user''s plan limit (0000:63-68)',
  $$select public.user_wallet_limit('22222222-2222-2222-2222-222222222222'::uuid)::text$$,
  '3'
);

-- KF1b: the disclosure must NOT extend to wallet CONTENTS. This IS a real
-- security assertion (it must pass), not a known finding.
-- PRECISION FIX: originally this read tracked_wallets with NO WHERE clause as
-- user A; A legitimately sees their OWN 1 wallet, so "zero rows" was wrong.
-- The cross-user property is "A sees no row owned by B", so scope it to B.
select test.expect_zero_rows('KF1b',
  'KF1 disclosure exposes no wallet row owned by another user',
  $$select * from public.tracked_wallets
     where user_id = '22222222-2222-2222-2222-222222222222'$$);

-- ==========================================================================
-- KF2: the trigger ownership guard is inert when auth.uid() IS NULL
-- ==========================================================================
-- ORIGINAL DEFECT: 0001:84 read
--     if auth.uid() is not null and owner <> auth.uid()
-- The `is not null` short-circuit skipped the ownership comparison entirely
-- whenever no JWT identity was present, so the trigger itself enforced nothing
-- in that case; only the RLS INSERT policy happened to block the write.
--
-- FIXED BY migration 0003: the guard now authorizes the real acting actor and
-- fails closed -
--     service_role (verified via the 'role' SET ROLE target + BYPASSRLS) or a
--     direct superuser connection is trusted; every other caller must have a
--     non-NULL auth.uid() equal to the wallet owner, else P0003.
--
-- T10a/T10b/T10c (10_test_isolation.sql) and H3a/H3i/H3j (40_test_hardening.sql)
-- are the evidence. In particular H3i/H3j isolate the trigger from RLS with a
-- BYPASSRLS role and prove it now rejects on its own.
-- This probe now reports 'not_reproduced'; a 'reproduced' result means the
-- NULL-uid bypass has returned.
do $$
declare guard_is_conditional boolean;
begin
  -- Verify the guard is written as a conditional (i.e. inert under NULL uid).
  select exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'wallet_activity_set_owner'
      and pg_get_functiondef(p.oid) ilike '%auth.uid() is not null%'
  ) into guard_is_conditional;

  if guard_is_conditional then
    perform test.record_known_finding(
      'KF2',
      'Trigger ownership guard is skipped when auth.uid() is NULL (0001:84)',
      'reproduced',
      'guard uses "auth.uid() is not null"; safety depends on the RLS with-check at 0001:108');
  else
    perform test.record_known_finding(
      'KF2',
      'Trigger ownership guard is skipped when auth.uid() is NULL (0001:84)',
      'not_reproduced',
      'guard no longer uses a NULL-uid bypass');
  end if;
exception when others then
  perform test.record_known_finding(
    'KF2',
    'Trigger ownership guard is skipped when auth.uid() is NULL (0001:84)',
    'errored',
    SQLSTATE || ': ' || SQLERRM);
end $$;

-- --------------------------------------------------------------------------
-- KF2b: BEHAVIORAL probe of the same buggy function version (keyed on the
-- malformed marker 'new.user_id = owner'), i.e. the 0001-v1 code where the
-- guard was `if owner <> auth.uid()` and service_role could not insert.
-- Run as service_role (which legitimately bypasses RLS), so the outcome
-- isolates the TRIGGER behaviour from RLS. 'reproduced' means service_role is
-- blocked by the inert guard; the currently-deployed version (which prefixed
-- the guard with `auth.uid() is not null`) would SUCCEED and therefore be
-- reported 'not_reproduced'.
-- --------------------------------------------------------------------------
select test.as_service();
do $$
declare
  fn_def text;
  v uuid := gen_random_uuid();
  wallet_id uuid := 'aaaaaaaa-0000-0000-0000-00000000000a';
  sig text := repeat('Z', 64);
begin
  select pg_get_functiondef(p.oid) into fn_def
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'wallet_activity_set_owner';

  if fn_def is null then
    perform test.record_known_finding('KF2b',
      'Service-role insert blocked by inert NULL-uid guard but fixed by current version',
      'errored', 'wallet_activity_set_owner() not found');
    return;
  end if;

  if fn_def ilike '%new.user_id = owner%' then
    -- Deployed is the buggy version: probe its behaviour directly.
    begin
      insert into public.wallet_activity (id, wallet_id, address, signature, status)
      values (v, wallet_id, test.addr(1), sig, 'success');
      perform test.record_known_finding('KF2b',
        'Service-role insert blocked by inert NULL-uid guard but fixed by current version',
        'not_reproduced', 'implementation "new.user_id = owner" allowed a service_role insert');
    exception when others then
      perform test.record_known_finding('KF2b',
        'Service-role insert blocked by inert NULL-uid guard but fixed by current version',
        'reproduced',
        'implementation "new.user_id = owner" raises ' || SQLSTATE || ' for service_role: ' || SQLERRM);
    end;
  else
    -- Deployed already carries the null-uid condition; probe it to be sure.
    begin
      insert into public.wallet_activity (id, wallet_id, address, signature, status)
      values (v, wallet_id, test.addr(1), sig, 'success');
      perform test.record_known_finding('KF2b',
        'Service-role insert blocked by inert NULL-uid guard but fixed by current version',
        'not_reproduced',
        'deployed implementation permits service_role insert (null-uid path allowed)');
    exception when others then
      perform test.record_known_finding('KF2b',
        'Service-role insert blocked by inert NULL-uid guard but fixed by current version',
        'errored',
        'unexpected ' || SQLSTATE || ' for service_role insert in deployed implementation: ' || SQLERRM);
    end;
  end if;
end $$;

\echo 'Known findings recorded. See the summary section for REPRODUCED items.'
-- Evidence dump, then the summary (which raises on any failed assertion).
select case_id, description, expectation, observed, passed, detail
from test.results order by id;

select case_id, title, outcome, evidence
from test.known_findings order by id;

select test.summary();
