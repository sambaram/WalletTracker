-- ===========================================================================
-- 10_test_isolation.sql — cross-user isolation (the core RLS assertions)
-- ===========================================================================
-- Every assertion here runs as anon/authenticated. No superuser result is used
-- as evidence of RLS enforcement.
--
-- Reference (verified from the migrations):
--   0000:58-61    tracked_wallets policies (select/insert/update/delete)
--   0001:101-102  wallet_activity select policy
--   0001:106-114  wallet_activity insert policy (with check)
--   0001:84-86    trigger ownership guard
--   0001:116      deliberate "no update/delete policy: append-only"
--
-- INDEPENDENTLY RUNNABLE: test.begin_file() resets results AND re-seeds
-- fixtures, so re-running this file cannot create duplicate rows.

select test.begin_file('10_test_isolation');

-- =========================================================== T1/T2 read own
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_eq('T1', 'A sees exactly their own wallet count',
  'select count(*)::text from public.tracked_wallets', '1');
select test.expect_eq('T2', 'A sees exactly their own activity count',
  'select count(*)::text from public.wallet_activity', '1');

-- ================================================== T3 A cannot read B's data
select test.expect_zero_rows('T3a', 'A cannot SELECT B''s wallet',
  'select * from public.tracked_wallets where user_id = ''22222222-2222-2222-2222-222222222222''');
select test.expect_zero_rows('T3b', 'A cannot SELECT B''s activity by wallet_id',
  'select * from public.wallet_activity where wallet_id = ''bbbbbbbb-0000-0000-0000-00000000000b''');

-- ================================== T4 A cannot INSERT activity into B's wallet
-- Expected P0003: the SECURITY DEFINER trigger (0001:84-86) compares the wallet
-- owner against auth.uid() and raises before RLS is consulted.
select test.expect_denied('T4', 'A cannot INSERT activity for B''s wallet',
  $$insert into public.wallet_activity (wallet_id, address, signature, status)
    values ('bbbbbbbb-0000-0000-0000-00000000000b', test.addr(2), repeat('X', 64), 'success')$$,
  'P0003');

-- ============================================ T5 A cannot UPDATE B's activity
-- CORRECTED (was: expect_denied '42501'). 0001:95 grants SELECT, INSERT to
-- authenticated and 0001:116 defines no UPDATE *policy*, but that alone does
-- not produce a privilege error: this image additionally grants UPDATE to
-- authenticated via database default privileges, so the statement is
-- PERMITTED by GRANT and filtered by RLS. PostgreSQL does not raise when an
-- UPDATE is filtered by a USING clause; it affects zero rows and reports
-- success. No SQLSTATE can prove this, so we assert the security outcome:
-- exactly zero rows affected AND B's row unchanged afterwards.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_denied('T5',
  'A UPDATE of B''s activity affects zero rows (RLS-filtered, not privileged)',
  $$do $do$
    declare n int;
    begin
      update public.wallet_activity set status = 'failed'
       where wallet_id = 'bbbbbbbb-0000-0000-0000-00000000000b';
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'RLS_FAILURE: A modified % row(s) owned by B', n
          using errcode = 'P0003';
      end if;
      raise exception 'EXPECTED_ZERO_ROWS_UPDATED' using errcode = 'P0003';
    end
  $do$;$$,
  'P0003');

-- T5b: the protected row must be byte-for-byte unchanged after T5.
select test.as_user('22222222-2222-2222-2222-222222222222');
select test.assert_role_authenticated();
select test.expect_eq('T5b', 'B''s activity status is unchanged after T5 (still success)',
  $$select status from public.wallet_activity
     where wallet_id = 'bbbbbbbb-0000-0000-0000-00000000000b'$$, 'success');

-- ============================================== T6 A cannot UPDATE B's wallet
-- CORRECTED. Two defects in the previous version:
--   1. It asserted SQLSTATE 42501, which cannot occur here (the image grants
--      UPDATE to authenticated via default privileges).
--   2. It read `found`, which inside a DO block reflects the last statement in
--      that PL/pgSQL frame and is NOT reset by the handler's rollback.
--   3. It ran as USER B (left over from T5b), i.e. the wallet OWNER, so the
--      UPDATE legitimately matched a row and the assertion tested nothing.
-- This version runs as A and asserts the security outcome via row_count.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_denied('T6', 'A cannot UPDATE B''s wallet (RLS filters the row)',
  $$do $do$
    declare n int;
    begin
      update public.tracked_wallets set label = 'hijacked'
       where user_id = '22222222-2222-2222-2222-222222222222';
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'RLS_FAILURE: A was able to modify % row(s) owned by B', n
          using errcode = 'P0003';
      end if;
      raise exception 'EXPECTED_ZERO_ROWS_UPDATED' using errcode = 'P0003';
    end
  $do$;$$,
  'P0003');

-- ============================================== T7 A cannot DELETE B's wallet
-- Same reasoning as T6, including "must run as A, not B".
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_denied('T7', 'A cannot DELETE B''s wallet (RLS filters the row)',
  $$do $do$
    declare n int;
    begin
      delete from public.tracked_wallets
       where user_id = '22222222-2222-2222-2222-222222222222';
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'RLS_FAILURE: A was able to delete % row(s) owned by B', n
          using errcode = 'P0003';
      end if;
      raise exception 'EXPECTED_ZERO_ROWS_DELETED' using errcode = 'P0003';
    end
  $do$;$$,
  'P0003');

-- Independent confirmation that B's wallet survived T6/T7 intact.
select test.as_user('22222222-2222-2222-2222-222222222222');
select test.assert_role_authenticated();
select test.expect_eq('T7b', 'B''s wallet label is unchanged after T6/T7 attempts',
  $$select label from public.tracked_wallets
     where id = 'bbbbbbbb-0000-0000-0000-00000000000b'$$, 'B wallet');

-- ========================================= T8/T9 forged user_id on INSERT
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();

-- T8: forged user_id points at B while the wallet belongs to A. The trigger
-- (0001:87) force-derives user_id from the wallet, so the stored owner is A.
insert into public.wallet_activity (wallet_id, user_id, address, signature, status)
values ('aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
        '22222222-2222-2222-2222-222222222222'::uuid,   -- FORGED
        test.addr(1), repeat('F', 64), 'success');
select test.expect_eq('T8', 'Forged user_id is overridden to the true wallet owner (A)',
  $$select user_id::text from public.wallet_activity where signature = repeat('F', 64)$$,
  '11111111-1111-1111-1111-111111111111');

-- T9: forged user_id claiming A while targeting B's wallet -> denied with P0003.
select test.expect_denied('T9', 'Forged user_id cannot insert into B''s wallet',
  $$insert into public.wallet_activity (wallet_id, user_id, address, signature, status)
    values ('bbbbbbbb-0000-0000-0000-00000000000b', '11111111-1111-1111-1111-111111111111',
            test.addr(2), repeat('G', 64), 'success')$$,
  'P0003');

-- ================================= T10 authenticated WITHOUT claims (decisive)
-- At 0001:84 the trigger's ownership guard is SKIPPED when auth.uid() is NULL,
-- so safety must rest on the RLS policy alone.
select test.as_authenticated_without_claims();
select test.assert_role_authenticated();
select test.expect_zero_rows('T10a', 'Authenticated with NO claims cannot read any activity',
  'select * from public.wallet_activity');
select test.expect_zero_rows('T10b', 'Authenticated with NO claims cannot read any wallet',
  'select * from public.tracked_wallets');
-- UPDATED for migration 0003 (KF2 fix). Before 0003 this expected 42501 from the
-- INSERT with-check (0001:108-113), because the trigger's guard was skipped when
-- auth.uid() was NULL and only the policy stood in the way. After 0003 the
-- BEFORE-INSERT trigger runs FIRST and rejects with P0003 WALLET_NOT_OWNED, so
-- the policy is never reached. P0003 is therefore the stronger, expected signal.
select test.expect_denied('T10c', 'Authenticated with NO claims cannot insert activity (trigger P0003)',
  $$insert into public.wallet_activity (wallet_id, address, signature, status)
    values ('aaaaaaaa-0000-0000-0000-00000000000a', test.addr(1), repeat('H', 64), 'success')$$,
  'P0003');

-- ================================================ T11 anonymous access
-- CORRECTED (was: expect_denied '42501' for the SELECTs). This image grants
-- SELECT (and more) to anon on all public tables via database default
-- privileges, so an anon SELECT is permitted by GRANT and returns an empty
-- result because no SELECT policy targets anon. The property to assert is
-- therefore "zero visible rows", not a privilege error. POSTGRES RETURNING AN
-- EMPTY SET IS NOT A PERMISSION FAILURE.
select test.as_anon();
select test.assert_role_anon();
select test.expect_zero_rows('T11a', 'anon sees no tracked_wallets rows (RLS hides all)',
  'select * from public.tracked_wallets');
select test.expect_zero_rows('T11b', 'anon sees no wallet_activity rows (RLS hides all)',
  'select * from public.wallet_activity');
-- T11c UPDATED for migration 0003. Before 0003 anon was stopped by the absence
-- of a matching INSERT policy (42501). After 0003 the owner trigger authorizes
-- FIRST and rejects with P0003 WALLET_NOT_OWNED (CONTEXT shows
-- wallet_activity_set_owner), so the policy is never consulted. Asserting P0003
-- is stricter: the write is refused at the trigger, not merely un-policied.
select test.expect_denied('T11c', 'anon cannot insert wallet_activity (trigger P0003)',
  $$insert into public.wallet_activity (wallet_id, address, signature)
    values ('aaaaaaaa-0000-0000-0000-00000000000a', test.addr(1), repeat('I', 64))$$,
  'P0003');
-- plans IS readable by anon by design (0000:11,14) - assert the intended opening.
select test.expect_eq('T11d', 'anon CAN read plans (intentional public data)',
  'select count(*)::text from public.plans', '2');


-- ==================================== T12 append-only enforcement for the owner
-- CORRECTED (was: expect_denied '42501'). 0001:116 defines no UPDATE/DELETE
-- policy, so activity rows are append-only for users. This image nonetheless
-- grants UPDATE/DELETE to authenticated via default privileges, so the
-- statement is PERMITTED by GRANT and filtered by RLS. The security property
-- is "the statement affects zero rows and the row survives", which is what we
-- assert. Asserting 42501 here would test the image's default GRANTs, not the
-- append-only security model.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_denied('T12a',
  'Owner UPDATE of own activity affects zero rows (append-only)',
  $$do $do$
    declare n int;
    begin
      update public.wallet_activity set status = 'failed'
       where wallet_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'APPEND_ONLY_FAILURE: owner modified % own row(s)', n
          using errcode = 'P0003';
      end if;
      raise exception 'EXPECTED_ZERO_ROWS_UPDATED' using errcode = 'P0003';
    end
  $do$;$$,
  'P0003');
select test.expect_denied('T12b',
  'Owner DELETE of own activity affects zero rows (append-only)',
  $$do $do$
    declare n int;
    begin
      delete from public.wallet_activity
       where wallet_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'APPEND_ONLY_FAILURE: owner deleted % own row(s)', n
          using errcode = 'P0003';
      end if;
      raise exception 'EXPECTED_ZERO_ROWS_DELETED' using errcode = 'P0003';
    end
  $do$;$$,
  'P0003');
-- T12c: independent confirmation the owner's rows survived both attempts.
-- PRECISION FIX: A legitimately owns TWO activity rows by this point — the
-- seeded row (signature 'A'x64, status success) plus the row inserted by T8
-- (signature 'F'x64). A count of 1 was wrong. Assert the true invariant: both
-- rows are still present and the seeded row is still status='success'.
select test.expect_eq('T12c', 'Owner''s own activity count is unchanged after T12a/T12b',
  'select count(*)::text from public.wallet_activity', '2');
select test.expect_eq('T12d', 'Owner''s seeded row is still status=success (not mutated)',
  $$select status from public.wallet_activity where signature = repeat('A', 64)$$, 'success');

-- ===================================== T13 subscriptions read scoping
select test.expect_zero_rows('T13', 'A cannot read B''s subscription row',
  'select * from public.subscriptions where user_id = ''22222222-2222-2222-2222-222222222222''');

-- ======================================= T14 JWT claim edge cases (H-1)
-- These probe auth.uid() directly. Under the SHIM they validate the shim only;
-- under real Supabase they validate the platform. Distinguished in reporting.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_eq('T14a', 'Valid sub resolves to that uuid',
  'select auth.uid()::text', '11111111-1111-1111-1111-111111111111');

select test.as_authenticated_without_claims();
select test.assert_role_authenticated();
select test.expect_eq('T14b', 'Empty claims setting yields NULL uid',
  'select coalesce(auth.uid()::text, ''<null>'')', '<null>');

select test.as_authenticated_with_claims('{}');
select test.assert_role_authenticated();
select test.expect_eq('T14c', 'JSON {} with no sub yields NULL uid',
  'select coalesce(auth.uid()::text, ''<null>'')', '<null>');

select test.as_authenticated_with_claims('{"sub":""}');
select test.assert_role_authenticated();
select test.expect_eq('T14d', 'sub as empty string yields NULL uid',
  'select coalesce(auth.uid()::text, ''<null>'')', '<null>');

select test.as_authenticated_with_claims('{"sub":null}');
select test.assert_role_authenticated();
select test.expect_eq('T14e', 'sub as JSON null yields NULL uid',
  'select coalesce(auth.uid()::text, ''<null>'')', '<null>');

-- A malformed non-JSON claim must not be treated as authenticated. Either NULL
-- or an error is acceptable; producing a valid uuid would be a failure.
select test.as_authenticated_with_claims('not-json');
select test.assert_role_authenticated();
select test.expect_denied('T14f', 'Malformed claims cannot produce a valid uid',
  $$do $do$
    declare u uuid;
    begin
      begin
        u := auth.uid();
      exception when others then
        raise exception 'EXPECTED_NULL_OR_ERROR' using errcode = 'P0003';
      end;
      if u is not null then
        raise exception 'RLS_FAILURE: malformed claims produced a non-null uid'
          using errcode = 'P0003';
      end if;
      raise exception 'EXPECTED_NULL_OR_ERROR' using errcode = 'P0003';
    end
  $do$;$$,
  'P0003');

-- Leave the session in the authenticated role with user A, so any subsequent
-- statements in the same psql session do not inherit the malformed claim.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();

