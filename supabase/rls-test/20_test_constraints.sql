-- ===========================================================================
-- 20_test_constraints.sql — duplicate signatures, attempts, limits, cascade
-- ===========================================================================
-- Covers the non-RLS integrity rules the application depends on.
--
-- INDEPENDENTLY RUNNABLE + IDEMPOTENT (H-4, M-2): test.begin_file() resets
-- results AND re-seeds fixtures, so re-running cannot accumulate duplicates and
-- there is no dependency on a previous file's side effects.

select test.begin_file('20_test_constraints');

-- =============================================== T20 duplicate (wallet_id,sig)
-- 0001:50 unique (wallet_id, signature) -> expect 23505 unique_violation.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_denied('T20a', 'Duplicate (wallet_id, signature) is rejected',
  $$insert into public.wallet_activity (wallet_id, address, signature, status)
    values ('aaaaaaaa-0000-0000-0000-00000000000a', test.addr(1), repeat('A', 64), 'success')$$,
  '23505');

-- ---------------------------------------------------------------- T20b (H-3)
-- REWRITTEN. The previous version asserted a count as user B, which RLS
-- filtered anyway, so it never actually proved the uniqueness scope.
--
-- This version: as user B, insert the SAME signature user A already has.
-- Uniqueness is (wallet_id, signature), not (signature), so this must SUCCEED.
-- We then verify PRIVILEGED that two rows share that signature — a count RLS
-- would hide from B alone. Both steps together prove the constraint scope.
select test.as_user('22222222-2222-2222-2222-222222222222');
select test.assert_role_authenticated();
insert into public.wallet_activity (wallet_id, address, signature, status)
values ('bbbbbbbb-0000-0000-0000-00000000000b'::uuid, test.addr(2), repeat('A', 64), 'success');

reset role;
select test.expect_count('T20b',
  'Same signature is allowed under a different wallet (privileged count sees both)',
  'public.wallet_activity', $$signature = repeat('A', 64)$$, 2);
select test.expect_count('T20c',
  'The two same-signature rows belong to two distinct wallets',
  'public.wallet_activity',
  $$signature = repeat('A', 64) and wallet_id <> 'bbbbbbbb-0000-0000-0000-00000000000b'$$, 1);

-- ==================================================== T21 attempts defaults
-- 0002:23-24 default 0, 0002:28-29 check >= 0
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_eq('T21a', 'attempts defaults to 0 on insert',
  $$select attempts::text from public.wallet_activity
     where wallet_id = 'aaaaaaaa-0000-0000-0000-00000000000a' and signature = repeat('A', 64)$$,
  '0');

-- Negative attempts. authenticated has no UPDATE grant (T12a), so this must be
-- probed with service_role to reach the CHECK constraint itself -> 23514.
select test.as_service();
select test.expect_denied('T21b', 'attempts cannot be negative (CHECK 0002:29)',
  $$update public.wallet_activity set attempts = -1
     where wallet_id = 'aaaaaaaa-0000-0000-0000-00000000000a'$$,
  '23514');


-- ============================================ T22 status CHECK constraint
-- 0001:52-53 status in ('success','failed','unknown') -> 23514 check_violation
select test.as_service();
select test.expect_denied('T22', 'Invalid status value is rejected (0001:53)',
  $$insert into public.wallet_activity (wallet_id, address, signature, status)
    values ('cccccccc-0000-0000-0000-000000000001', test.addr(11), repeat('J', 64), 'bogus_status')$$,
  '23514');

-- ========================================= T23 signature length constraint
-- 0001:56 char_length(signature) between 32 and 128 -> 23514
select test.expect_denied('T23', 'Too-short signature is rejected (0001:56)',
  $$insert into public.wallet_activity (wallet_id, address, signature)
    values ('cccccccc-0000-0000-0000-000000000001', test.addr(11), 'short')$$,
  '23514');

-- ============================================ T24 wallet_activity FKs
-- 0001:76-78 raises P0002 when the wallet does not exist. The trigger fires
-- BEFORE the FK check, so P0002 is the expected code (not 23503).
select test.expect_denied('T24', 'Activity for a non-existent wallet is rejected (P0002)',
  $$insert into public.wallet_activity (wallet_id, address, signature)
    values (gen_random_uuid(), test.addr(99), repeat('K', 64))$$,
  'P0002');

-- =================================================== T25 plan limit (free=3)
-- 0000:70-79 enforce_wallet_limit raises P0001 at the free plan limit (3).
select test.as_user('33333333-3333-3333-3333-333333333333');
select test.assert_role_authenticated();
select test.expect_eq('T25a', 'User C can see their 3 wallets',
  'select count(*)::text from public.tracked_wallets', '3');
select test.expect_denied('T25b', '4th wallet is rejected at the free plan limit (P0001)',
  $$insert into public.tracked_wallets (user_id, address)
    values ('33333333-3333-3333-3333-333333333333', test.addr(14))$$,
  'P0001');

-- ====================================================== T26 cascade delete
-- No hidden dependency (H-4): we count B's rows immediately before deleting, so
-- this holds regardless of T20b's side effect.
select test.as_user('22222222-2222-2222-2222-222222222222');
select test.assert_role_authenticated();
select test.expect_eq('T26a', 'User B has activity before wallet delete',
  'select count(*)::text from public.wallet_activity', '2');
delete from public.tracked_wallets where id = 'bbbbbbbb-0000-0000-0000-00000000000b'::uuid;
select test.expect_eq('T26b', 'Deleting B''s wallet cascades away its activity',
  'select count(*)::text from public.wallet_activity', '0');

-- Privileged confirmation that only B's rows were removed; A's survive.
reset role;
select test.expect_count('T26c', 'Cascade removed ONLY B''s activity rows; A''s survive',
  'public.wallet_activity', $$wallet_id = 'aaaaaaaa-0000-0000-0000-00000000000a'$$, 1);
select test.expect_count('T26d', 'B''s wallet row itself is gone',
  'public.tracked_wallets', $$id = 'bbbbbbbb-0000-0000-0000-00000000000b'$$, 0);

