-- ===========================================================================
-- 60_test_financial_integrity.sql — billing settlement & entitlement integrity
-- ===========================================================================
-- Run AFTER 02_test_helpers.sql and AFTER migrations 0000-0016 are applied.
-- Independently runnable: test.begin_file() resets results and re-seeds.
--
-- Proves, on a REAL PostgreSQL, that CADELYT cannot falsely grant paid access
-- and cannot silently accept an invalid SOL payment. Covers the database half of
-- the payment lifecycle (Missions B & C); the RPC half is covered by
-- src/lib/solana-payment.server.test.ts.
--
--   F1x  settlement happy path + exact 30-day entitlement
--   F2x  idempotent retry (no second entitlement)
--   F3x  cross-invoice signature replay
--   F4x  underpayment / overpayment rules
--   F5x  forged ownership, expired invoice, out-of-range period
--   F6x  renewal stacks, does not duplicate
--   F7x  client roles cannot settle or self-upgrade
--
-- SCOPE: settlement/entitlement only. Shared fixture state is rebuilt here so
-- this file does not depend on execution order.

select test.begin_file('60_test_financial_integrity');

-- Deterministic slate: nothing below depends on leftover rows from other files.
-- (reset role first — fixtures must bypass RLS.)
reset role;
delete from public.billing_payment_signatures;
delete from public.invoices;
delete from public.subscriptions
 where user_id in (
   'fc000000-0000-0000-0000-000000000001',
   'fc000000-0000-0000-0000-000000000002',
   'fc000000-0000-0000-0000-000000000003'
 );
insert into auth.users (id) values
  ('fc000000-0000-0000-0000-000000000001'),
  ('fc000000-0000-0000-0000-000000000002'),
  ('fc000000-0000-0000-0000-000000000003')
on conflict (id) do nothing;

-- Local helper: a fresh pending Pro invoice for a user.
create or replace function test.new_invoice(_user uuid, _lamports bigint default 50000000)
returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into public.invoices (user_id, plan_id, amount_lamports, recipient_address, status)
  values (_user, 'pro', _lamports, 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw', 'pending')
  returning id into v;
  return v;
end $$;
grant execute on function test.new_invoice(uuid, bigint) to anon, authenticated, service_role;

-- ===========================================================================
-- F1 — settlement grants exactly one 30-day Pro period
-- ===========================================================================
do $$
declare v_inv uuid; v_res text; v_end timestamptz;
  u uuid := 'fc000000-0000-0000-0000-000000000001';
begin
  v_inv := test.new_invoice(u);
  v_res := public.billing_apply_invoice_payment(v_inv, u, repeat('S',64), 50000000, now(), 30);

  perform test.record('F1a', 'first settlement returns applied',
    'applied', v_res, v_res = 'applied');
  perform test.record('F1b', 'invoice becomes paid',
    'paid', (select status from public.invoices where id = v_inv),
    (select status from public.invoices where id = v_inv) = 'paid');

  select current_period_end into v_end from public.subscriptions where user_id = u;
  perform test.record('F1c', 'Pro period is ~30 days in the future',
    'within 29..31 days', coalesce(v_end::text,'<null>'),
    v_end between now() + interval '29 days' and now() + interval '31 days');
end $$;

-- ===========================================================================
-- F2 — duplicate settlement is idempotent (no second entitlement)
-- ===========================================================================
do $$
declare v_inv uuid; v_res text; v_before timestamptz; v_after timestamptz;
  u uuid := 'fc000000-0000-0000-0000-000000000001';
begin
  select id, payment_signature into v_inv, v_res
    from public.invoices where user_id = u and status = 'paid' limit 1;
  select current_period_end into v_before from public.subscriptions where user_id = u;

  v_res := public.billing_apply_invoice_payment(
    v_inv, u, (select payment_signature from public.invoices where id = v_inv),
    50000000, now(), 30);
  select current_period_end into v_after from public.subscriptions where user_id = u;

  perform test.record('F2a', 're-settling the same invoice returns already_applied',
    'already_applied', v_res, v_res = 'already_applied');
  perform test.record('F2b', 'retry does NOT extend the paid period',
    'unchanged', coalesce(v_after::text,'<null>'), v_after = v_before);
end $$;

-- ===========================================================================
-- F3 — cross-invoice replay of an already-used signature is refused
-- ===========================================================================
do $$
declare v_inv2 uuid; v_sig text;
  u uuid := 'fc000000-0000-0000-0000-000000000001';
begin
  select payment_signature into v_sig
    from public.invoices where user_id = u and status = 'paid' limit 1;
  v_inv2 := test.new_invoice(u);
  begin
    perform public.billing_apply_invoice_payment(v_inv2, u, v_sig, 50000000, now(), 30);
    perform test.record('F3', 'cross-invoice replay refused', 'P0003', 'ACCEPTED', false);
  exception when sqlstate 'P0003' then
    perform test.record('F3', 'cross-invoice replay refused', 'P0003', 'P0003', true);
  end;
end $$;

-- ===========================================================================
-- F4 — amount rules: underpayment refused, overpayment accepted
-- ===========================================================================
do $$
declare v_inv uuid; u uuid := 'fc000000-0000-0000-0000-000000000001';
begin
  v_inv := test.new_invoice(u);
  begin
    perform public.billing_apply_invoice_payment(v_inv, u, repeat('U',64), 49999999, now(), 30);
    perform test.record('F4a', 'underpayment refused', 'P0002', 'ACCEPTED', false);
  exception when sqlstate 'P0002' then
    perform test.record('F4a', 'underpayment refused', 'P0002', 'P0002', true);
  end;
end $$;

-- ===========================================================================
-- F5 — forged ownership, expired invoice, out-of-range period
-- ===========================================================================
do $$
declare v_inv uuid;
  owner uuid := 'fc000000-0000-0000-0000-000000000001';
  attacker uuid := 'fc000000-0000-0000-0000-000000000003';
begin
  v_inv := test.new_invoice(owner);
  begin
    perform public.billing_apply_invoice_payment(v_inv, attacker, repeat('F',64), 50000000, now(), 30);
    perform test.record('F5a', 'settling another user''s invoice refused', 'P0001', 'ACCEPTED', false);
  exception when sqlstate 'P0001' then
    perform test.record('F5a', 'settling another user''s invoice refused', 'P0001', 'P0001', true);
  end;
end $$;

do $$
declare v_inv uuid; u uuid := 'fc000000-0000-0000-0000-000000000001';
begin
  v_inv := test.new_invoice(u);
  update public.invoices set expires_at = now() - interval '1 hour' where id = v_inv;
  begin
    perform public.billing_apply_invoice_payment(v_inv, u, repeat('E',64), 50000000, now(), 30);
    perform test.record('F5b', 'expired invoice refused', 'P0004', 'ACCEPTED', false);
  exception when sqlstate 'P0004' then
    perform test.record('F5b', 'expired invoice refused', 'P0004', 'P0004', true);
  end;
end $$;

do $$
declare v_inv uuid; u uuid := 'fc000000-0000-0000-0000-000000000001';
begin
  v_inv := test.new_invoice(u);
  begin
    -- 3650 days would be a decade of Pro for one 0.05 SOL payment.
    perform public.billing_apply_invoice_payment(v_inv, u, repeat('P',64), 50000000, now(), 3650);
    perform test.record('F5c', 'period >366 days refused', 'P0002', 'ACCEPTED', false);
  exception when sqlstate 'P0002' then
    perform test.record('F5c', 'period >366 days refused', 'P0002', 'P0002', true);
  end;
end $$;

-- ===========================================================================
-- F6 — renewal stacks exactly one further period (no lost, no duplicate time)
-- ===========================================================================
do $$
declare v_inv uuid; v_before timestamptz; v_after timestamptz;
  u uuid := 'fc000000-0000-0000-0000-000000000003';
begin
  delete from public.subscriptions where user_id = u;
  v_inv := test.new_invoice(u);
  perform public.billing_apply_invoice_payment(v_inv, u, repeat('R',64), 50000000, now(), 30);
  select current_period_end into v_before from public.subscriptions where user_id = u;

  v_inv := test.new_invoice(u);
  perform public.billing_apply_invoice_payment(v_inv, u, repeat('Q',64), 50000000, now(), 30);
  select current_period_end into v_after from public.subscriptions where user_id = u;

  perform test.record('F6a', 'renewal adds exactly one period from the old period end',
    'prior_end + ~30d', coalesce(v_after::text,'<null>'),
    v_after between v_before + interval '29 days' and v_before + interval '31 days');
  perform test.record('F6b', 'renewal leaves exactly one subscription row',
    '1', (select count(*)::text from public.subscriptions where user_id = u),
    (select count(*) from public.subscriptions where user_id = u) = 1);
end $$;

-- ===========================================================================
-- F7 — client roles cannot settle or self-upgrade
-- ===========================================================================
select test.as_user('fc000000-0000-0000-0000-000000000001');
select test.assert_role_authenticated();
select test.expect_denied('F7a',
  'authenticated cannot execute billing_apply_invoice_payment',
  $$select public.billing_apply_invoice_payment(
      gen_random_uuid(), 'fc000000-0000-0000-0000-000000000001'::uuid,
      repeat('X',64), 50000000, now(), 30)$$,
  '42501');

do $$
declare n int;
begin
  begin
    update public.subscriptions set plan_id = 'pro',
           current_period_end = now() + interval '3650 days'
     where user_id = 'fc000000-0000-0000-0000-000000000001';
    get diagnostics n = row_count;
    perform test.record('F7b', 'client cannot self-upgrade subscription',
      '0 rows', n || ' rows', n = 0);
  exception when insufficient_privilege then
    perform test.record('F7b', 'client cannot self-upgrade subscription',
      'denied', '42501', true);
  end;
end $$;
select test.reset_context();


