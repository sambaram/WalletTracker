-- 0036_production_catchup.sql
--
-- Production was still on the pre-0025 plan catalogue: `plans` only had `free`
-- and `pro`, so trial/starter checkout and the bot's plan gate were wrong.
-- This file adds the missing catalogue rows and the invoice columns the USDC
-- flow needs. Run it together with 0035_bot_customization_all_in_one.sql.
--
-- IDEMPOTENT: insert ... on conflict do update, add column if not exists.
--
-- ROLLBACK:
--   delete from public.plans where id in ('trial','starter','lifetime');
--   update public.plans set price_cents = 999, wallet_limit = 25 where id = 'pro';
--   alter table public.invoices drop column if exists asset;
--   alter table public.invoices drop column if exists treasury_address;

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
    '["Up to 100 tracked wallets","Wallet Intel + Fresh wallet","Multi-wallet confluence alerts","First buy in 30D & avg-size conviction","90-day alert history"]'::jsonb,
    3
  ),
  (
    'lifetime', 'Founding Lifetime', 4900, 100, 3650,
    '["One-time $49 payment","Lifetime Pro access","Up to 100 tracked wallets","Wallet Intel: 7D PnL & win rate","Multi-wallet confluence alerts","No renewal, no expiry"]'::jsonb,
    4
  )
on conflict (id) do update
  set name = excluded.name,
      price_cents = excluded.price_cents,
      wallet_limit = excluded.wallet_limit,
      alert_history_days = excluded.alert_history_days,
      features = excluded.features,
      sort_order = excluded.sort_order;

-- USDC invoices (0030): which asset was charged, and the treasury that owns it.
alter table public.invoices
  add column if not exists asset text not null default 'sol',
  add column if not exists treasury_address text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'invoices_asset_check') then
    alter table public.invoices
      add constraint invoices_asset_check check (asset in ('sol', 'usdc'));
  end if;
end $$;

comment on table public.plans is
  'Commercial tiers: free (5 wallets), trial (7-day Pro pass), starter (25), pro (100), lifetime (100, no expiry).';
