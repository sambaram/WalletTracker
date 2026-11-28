-- 0025_plan_tiers.sql
--
-- PURPOSE: introduce the four commercial tiers the product now sells and make
-- the database agree with them. Before this migration `plans` held only
-- `free` (3 wallets) and `pro`, while the application and the pricing page
-- already advertised 10 free wallets and a $49 Pro tier — two sources of truth
-- for the same number.
--
-- TIERS:
--   free      $0     5 wallets     basic alerts (no Wallet Intel / confluence)
--   trial     $5     100 wallets   one-time 7-day Pro pass (period from invoice)
--   starter   $19    25 wallets    Wallet Intel + Fresh Wallet, no confluence
--   pro       $49    100 wallets   everything
--
-- WHY `trial` IS A PLAN ROW: `billing_apply_invoice_payment` (0007) writes
-- `subscriptions.plan_id` from the invoice and extends by the invoice's period.
-- Selling the trial as its own plan id therefore needs a row that satisfies the
-- `subscriptions.plan_id -> plans.id` foreign key. The 7-day duration is carried
-- by `_period_days = 7` at settlement, and `service_user_wallet_limit` (0016)
-- already refuses a plan limit once `current_period_end` has passed, so a lapsed
-- trial drops to Free automatically with no scheduler.
--
-- ONE TRIAL PER ACCOUNT is enforced in the application
-- (`executeCreateInvoice` -> `countPaidInvoicesForPlan`), not with a partial
-- unique index: a conflicting index would only fail *after* the user had
-- already paid on-chain.
--
-- IDEMPOTENT: insert ... on conflict do update, plain updates.
--
-- ROLLBACK:
--   delete from public.plans where id in ('trial', 'starter');
--   update public.plans set wallet_limit = 3, price_cents = 0 where id = 'free';
--   update public.plans set name = 'Pro', price_cents = 999, wallet_limit = 25 where id = 'pro';

insert into public.plans (id, name, price_cents, wallet_limit, alert_history_days, features, sort_order)
values
  (
    'free', 'Free', 0, 5, 7,
    '["Up to 5 tracked wallets","Basic Telegram alerts (no Wallet Intel)","Zero-noise & dust filtering","7-day alert history"]'::jsonb,
    0
  ),
  (
    'trial', '7-day Trial', 500, 100, 90,
    '["7 days of full Pro access","Up to 100 tracked wallets","Wallet Intel: 7D PnL & win rate","Fresh wallet funding detection","Multi-wallet confluence","One-time $5 pass"]'::jsonb,
    1
  ),
  (
    'starter', 'Starter', 1900, 25, 30,
    '["Up to 25 tracked wallets","Wallet Intel: 7D PnL & win rate","Fresh wallet funding detection","Instant Telegram alerts","30-day alert history"]'::jsonb,
    2
  ),
  (
    'pro', 'Pro', 4900, 100, 90,
    '["Up to 100 tracked wallets","Wallet Intel + Fresh wallet","Multi-wallet confluence alerts","First buy in 30D & avg-size conviction","Unlimited custom tags & forensic notes","90-day alert history"]'::jsonb,
    3
  )
on conflict (id) do update
  set name = excluded.name,
      price_cents = excluded.price_cents,
      wallet_limit = excluded.wallet_limit,
      alert_history_days = excluded.alert_history_days,
      features = excluded.features,
      sort_order = excluded.sort_order;

comment on table public.plans is
  'Commercial tiers: free (5 wallets), trial (7-day Pro pass), starter (25), pro (100). Wallet limits are enforced by enforce_wallet_limit() via service_user_wallet_limit().';
