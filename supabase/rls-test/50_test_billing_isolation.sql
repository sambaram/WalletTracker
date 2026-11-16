-- ===========================================================================
-- 50_test_billing_isolation.sql — user-data boundary regression tests
-- ===========================================================================
-- Run AFTER 02_test_helpers.sql and AFTER migrations 0000-0016 are applied.
-- Independently runnable: test.begin_file() resets results and re-seeds.
--
-- Proves, at the database layer, that an authenticated user cannot read or
-- mutate another user's billing and identity data, and that no client role can
-- invoke a privileged financial/ingestion function.
--
-- Scope (ownership): this file does NOT re-test the wallet_activity ownership
-- trigger, the service-role trust boundary, or the cron lease — those are
-- covered by 40_test_hardening.sql and belong to the ingestion/cron owner.
--
--   B1x  invoices        — select isolation, no client write, no self-settlement
--   B2x  subscriptions   — select isolation, no self-upgrade
--   B3x  tracked_wallets — CRUD ownership, IDOR, owner reassignment
--   B4x  RPC grants      — service_role-only functions refuse client roles
--   B5x  ledger/token    — settlement ledger + link tokens unreachable by clients
--   B6x  positive paths  — legitimate owner operations still succeed

select test.begin_file('50_test_billing_isolation');

-- ===========================================================================
-- B0 — fixture precondition: a REAL invoice for User B
-- ===========================================================================
-- The shared fixture seeds no invoices, so a read-isolation assertion would be
-- vacuously true (0 rows expected, 0 rows observed). Seed one invoice per user as
-- the privileged server path would, then prove each is invisible to the other.
-- `reset role` first: fixture setup must bypass RLS.
-- `reset role` first: fixture setup must bypass RLS. The auth.users rows are
-- required because invoices.user_id carries a real FK to auth.users (0006:15).
reset role;
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111','a@example.test'),
  ('22222222-2222-2222-2222-222222222222','b@example.test')
on conflict (id) do nothing;

insert into public.invoices (user_id, plan_id, amount_lamports, recipient_address, status)
values
  ('11111111-1111-1111-1111-111111111111','pro',50000000,
   'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw','pending'),
  ('22222222-2222-2222-2222-222222222222','pro',50000000,
   'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw','pending')
on conflict do nothing;

select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_count('B0a', 'fixture: User A sees exactly 1 own invoice (precondition)',
  'public.invoices', 'user_id = auth.uid()', 1);
select test.expect_count('B0b', 'fixture: User B invoice exists but is invisible to A',
  'public.invoices', $$user_id = '22222222-2222-2222-2222-222222222222'::uuid$$, 0);

-- ===========================================================================
-- B1 — invoices: read isolation and no client write path
-- ===========================================================================
-- 0006: "Invoices are SELECT-only for authenticated owners". Creation and
-- settlement go through the service-role server functions, never the client.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();

select test.expect_zero_rows('B1a',
  'User A cannot read User B invoices',
  $$select * from public.invoices where user_id = '22222222-2222-2222-2222-222222222222'::uuid$$);

select test.expect_zero_rows('B1b',
  'User A reading invoices unfiltered sees only their own rows',
  $$select * from public.invoices where user_id <> auth.uid()$$);

select test.expect_denied('B1c',
  'User A cannot INSERT an invoice (no client insert path)',
  $$insert into public.invoices (user_id, plan_id, amount_lamports, recipient_address)
    values ('11111111-1111-1111-1111-111111111111','pro',50000000,
            'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw')$$,
  '42501');
select test.expect_denied('B1d',
  'User A cannot UPDATE an invoice (blocks self-marking paid)',
  $$update public.invoices set status = 'paid'
     where user_id = '11111111-1111-1111-1111-111111111111'::uuid$$,
  '42501');

select test.expect_denied('B1e',
  'User A cannot DELETE an invoice',
  $$delete from public.invoices where user_id = '11111111-1111-1111-1111-111111111111'::uuid$$,
  '42501');

-- ===========================================================================
-- B2 — subscriptions: read isolation and no self-upgrade
-- ===========================================================================
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();

select test.expect_zero_rows('B2a',
  'User A cannot read User B subscription',
  $$select * from public.subscriptions where user_id = '22222222-2222-2222-2222-222222222222'::uuid$$);

select test.expect_denied('B2b',
  'User A cannot UPDATE own subscription (escalation to Pro)',
  $$update public.subscriptions set plan_id = 'pro',
      current_period_end = now() + interval '365 days'
    where user_id = '11111111-1111-1111-1111-111111111111'::uuid$$,
  '42501');

select test.expect_denied('B2c',
  'User A cannot INSERT a subscription row (self-granted entitlement)',
  $$insert into public.subscriptions (user_id, plan_id, status, current_period_end)
    values ('11111111-1111-1111-1111-111111111111','pro','active',
            now() + interval '365 days')$$,
  '42501');

-- ===========================================================================
-- B3 — tracked_wallets: CRUD ownership (IDOR)
-- ===========================================================================
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();

select test.expect_zero_rows('B3a',
  'User A cannot read User B wallets',
  $$select * from public.tracked_wallets where user_id = '22222222-2222-2222-2222-222222222222'::uuid$$);

select test.expect_denied('B3b',
  'User A cannot INSERT a wallet owned by User B (user_id spoofing)',
  $$insert into public.tracked_wallets (user_id, address)
    values ('22222222-2222-2222-2222-222222222222','SpoofAddrAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1')$$,
  '42501');

-- Cross-user UPDATE/DELETE are FILTERED by RLS (0 rows), not refused with 42501:
-- the grant exists, the policy is what filters. Same pattern as T6/T7 in
-- 10_test_isolation.sql — the only correct way to assert a filtered write.
select test.expect_denied('B3c',
  'User A cannot UPDATE User B wallets (RLS filters to 0 rows)',
  $$do $do$
    declare n int;
    begin
      update public.tracked_wallets set label = 'hijacked'
       where user_id = '22222222-2222-2222-2222-222222222222';
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'RLS_FAILURE: A modified % row(s) of B', n using errcode = 'P0003';
      end if;
      raise exception 'EXPECTED_ZERO_ROWS_UPDATED' using errcode = 'P0003';
    end
  $do$;$$,
  'P0003');

select test.expect_denied('B3d',
  'User A cannot DELETE User B wallets (RLS filters to 0 rows)',
  $$do $do$
    declare n int;
    begin
      delete from public.tracked_wallets
       where user_id = '22222222-2222-2222-2222-222222222222';
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'RLS_FAILURE: A deleted % row(s) of B', n using errcode = 'P0003';
      end if;
      raise exception 'EXPECTED_ZERO_ROWS_DELETED' using errcode = 'P0003';
    end
  $do$;$$,
  'P0003');

select test.expect_denied('B3e',
  'User A cannot reassign a wallet to another owner',
  $$update public.tracked_wallets
       set user_id = '22222222-2222-2222-2222-222222222222'
     where user_id = '11111111-1111-1111-1111-111111111111'::uuid$$,
  '42501');

-- ===========================================================================
-- B4 — RPC / privileged function grants refuse client roles
-- ===========================================================================
-- The settlement RPC and every ingestion/lease function is service_role only. A
-- client that can call one of these has bypassed billing entirely.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();

select test.expect_denied('B4a',
  'authenticated cannot execute billing_apply_invoice_payment',
  $$select public.billing_apply_invoice_payment(
      gen_random_uuid(), '11111111-1111-1111-1111-111111111111'::uuid,
      'SigClientTryAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1', 50000000, now(), 30)$$,
  '42501');

select test.expect_denied('B4b',
  'authenticated cannot execute service_user_wallet_limit (privileged)',
  $$select public.service_user_wallet_limit('22222222-2222-2222-2222-222222222222'::uuid)$$,
  '42501');

select test.expect_denied('B4c',
  'authenticated cannot execute is_trusted_writer_session',
  $$select public.is_trusted_writer_session()$$,
  '42501');

select test.expect_denied('B4d',
  'authenticated cannot execute acquire_cron_lease',
  $$select public.acquire_cron_lease('k','owner',60)$$,
  '42501');

select test.expect_denied('B4e',
  'authenticated cannot execute telegram_claim_pending_alerts',
  $$select public.telegram_claim_pending_alerts(
      '11111111-1111-1111-1111-111111111111'::uuid, gen_random_uuid(), 10, 60)$$,
  '42501');
select test.expect_denied('B5a',
  'authenticated cannot read billing_payment_signatures',
  $$select * from public.billing_payment_signatures limit 1$$, '42501');
select test.expect_denied('B5b',
  'authenticated cannot read telegram_link_tokens',
  $$select * from public.telegram_link_tokens limit 1$$, '42501');
select test.expect_denied('B5c',
  'authenticated cannot read cron_locks',
  $$select * from public.cron_locks limit 1$$, '42501');
select test.expect_zero_rows('B5d',
  'telegram_links select is confined to the owner',
  $$select * from public.telegram_links where user_id <> auth.uid()$$);

select test.as_anon();
select test.assert_role_anon();
select test.expect_denied('B5e',
  'anon cannot read billing_payment_signatures',
  $$select * from public.billing_payment_signatures limit 1$$, '42501');
select test.expect_denied('B5f',
  'anon cannot read subscriptions',
  $$select * from public.subscriptions limit 1$$, '42501');
select test.expect_denied('B5g',
  'anon cannot read tracked_wallets',
  $$select * from public.tracked_wallets limit 1$$, '42501');
select test.expect_denied('B5h',
  'anon cannot read invoices',
  $$select * from public.invoices limit 1$$, '42501');

-- ===========================================================================
-- B6 — POSITIVE: legitimate owner operations still work
-- ===========================================================================
-- A suite that only proves denials can be satisfied by breaking everything.
-- These prove the boundary does not block real usage.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();

select test.expect_count('B6a', 'User A sees OWN wallet rows',
  'public.tracked_wallets', 'user_id = auth.uid()', 1);

-- The shared fixture gives User A no subscription row (only User B has one), so
-- B's row is exactly what must stay invisible. Assert zero: billing rows are
-- created solely by the service-role server functions.
select test.expect_count('B6b', 'User A cannot see any subscription that is not theirs',
  'public.subscriptions', 'user_id <> auth.uid()', 0);

-- 0016 quota allows this: User A holds 1 wallet against a free limit of 3.
insert into public.tracked_wallets (user_id, address)
values ('11111111-1111-1111-1111-111111111111', test.addr(21))
on conflict do nothing;

select test.expect_count('B6c', 'User A sees the OWN wallet they just created',
  'public.tracked_wallets',
  $$user_id = auth.uid() and address = test.addr(21)$$, 1);

select test.expect_eq('B6d',
  'current_wallet_limit() answers for the caller (A has no plan row => free = 3)',
  'select public.current_wallet_limit()::text', '3');

select test.expect_eq('B6e', 'user_wallet_limit(own id) answers (free = 3)',
  $$select public.user_wallet_limit('11111111-1111-1111-1111-111111111111'::uuid)::text$$, '3');

-- plans stay publicly readable (the pricing page needs it, 0000:14).
select test.as_anon();
select test.assert_role_anon();
select test.expect_count('B6f', 'anon can read plans (pricing page)',
  'public.plans', 'true', 2);
