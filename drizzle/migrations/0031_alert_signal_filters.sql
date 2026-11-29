-- 0031_alert_signal_filters.sql
--
-- PURPOSE: alert signal filtering, per the product spec.
--
--   1. Per-user thresholds stored beside the existing telegram_links
--      preferences:
--        min_trade_usd        100     USD minimum (Free is pinned to 100)
--        min_trade_sol        0.25    fallback when USD is unknown
--        alert_action_types   both    buy / sell / both (Free is buy-only)
--        market_cap_filter    any     any / under_5m / over_10m (Pro)
--        confluence_only      false   2+ wallets buying in 1h (Pro)
--        alert_on_transfers   false   fresh-wallet funding / plain transfers
--        dca_cooldown_seconds 180     fold same wallet+token alerts into one
--
--   2. Two one-tap Telegram buttons:
--        telegram_token_mutes             "Mute Token 24h"
--        telegram_wallet_alert_overrides  "Min $500+" for one wallet
--
--   3. telegram_alert_coalescing stores the last message id/text per
--      wallet+token+side so a split/DCA order edits the existing alert instead
--      of sending another one.
--
-- Depends on: 0007/0009 (telegram RLS patterns, auth.users), 0026 (the older
-- preference columns).
--
-- IDEMPOTENT: add column if not exists, create table/index if not exists,
-- drop policy if exists before create.
--
-- ROLLBACK:
--   drop table if exists public.telegram_alert_coalescing;
--   drop table if exists public.telegram_wallet_alert_overrides;
--   drop table if exists public.telegram_token_mutes;
--   alter table public.telegram_links
--     drop column if exists min_trade_usd,
--     drop column if exists min_trade_sol,
--     drop column if exists alert_action_types,
--     drop column if exists market_cap_filter,
--     drop column if exists confluence_only,
--     drop column if exists alert_on_transfers,
--     drop column if exists dca_cooldown_seconds;

alter table public.telegram_links
  add column if not exists min_trade_usd numeric(14, 2) not null default 100,
  add column if not exists min_trade_sol numeric(20, 9) not null default 0.25,
  add column if not exists alert_action_types text not null default 'both',
  add column if not exists market_cap_filter text not null default 'any',
  add column if not exists confluence_only boolean not null default false,
  add column if not exists alert_on_transfers boolean not null default false,
  add column if not exists dca_cooldown_seconds integer not null default 180;

-- Constraints are added separately so the migration stays idempotent on
-- deployments where a previous version was partially applied.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'telegram_links_min_trade_usd_check'
  ) then
    alter table public.telegram_links
      add constraint telegram_links_min_trade_usd_check check (min_trade_usd >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'telegram_links_min_trade_sol_check'
  ) then
    alter table public.telegram_links
      add constraint telegram_links_min_trade_sol_check check (min_trade_sol >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'telegram_links_alert_action_types_check'
  ) then
    alter table public.telegram_links
      add constraint telegram_links_alert_action_types_check
      check (alert_action_types in ('buy', 'sell', 'both'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'telegram_links_market_cap_filter_check'
  ) then
    alter table public.telegram_links
      add constraint telegram_links_market_cap_filter_check
      check (market_cap_filter in ('any', 'under_5m', 'over_10m'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'telegram_links_dca_cooldown_seconds_check'
  ) then
    alter table public.telegram_links
      add constraint telegram_links_dca_cooldown_seconds_check
      check (dca_cooldown_seconds between 0 and 900);
  end if;
end $$;

comment on column public.telegram_links.min_trade_usd is
  'Minimum alert trade value in USD. Free is pinned to 100 by alert-noise.ts; Starter/Pro may pick $50-$5000.';
comment on column public.telegram_links.min_trade_sol is
  'Fallback minimum in SOL, used only when a USD value cannot be established.';
comment on column public.telegram_links.alert_action_types is
  'Delivered swap directions: buy, sell or both. Free is pinned to buy.';
comment on column public.telegram_links.market_cap_filter is
  'Pro market-cap band: any, under_5m (<$5M) or over_10m (>$10M).';
comment on column public.telegram_links.confluence_only is
  'Pro: deliver only BUY alerts with 2+ distinct tracked wallets inside one hour.';
comment on column public.telegram_links.alert_on_transfers is
  'Deliver plain transfers / fresh-wallet funding. Default false (swaps only).';
comment on column public.telegram_links.dca_cooldown_seconds is
  'Fold same wallet+token+side alerts into the previous Telegram message within this window. 0 disables.';

create table if not exists public.telegram_token_mutes (
  user_id uuid not null references auth.users(id) on delete cascade,
  token_mint text not null check (char_length(token_mint) between 32 and 44),
  muted_until timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (user_id, token_mint)
);

create index if not exists telegram_token_mutes_until_idx
  on public.telegram_token_mutes (user_id, muted_until);

revoke all on public.telegram_token_mutes from anon, authenticated;
grant select on public.telegram_token_mutes to authenticated;
grant all on public.telegram_token_mutes to service_role;

alter table public.telegram_token_mutes enable row level security;

drop policy if exists "own telegram token mutes select" on public.telegram_token_mutes;
create policy "own telegram token mutes select" on public.telegram_token_mutes
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "no client write telegram token mutes" on public.telegram_token_mutes;
create policy "no client write telegram token mutes" on public.telegram_token_mutes
  for insert to authenticated
  with check (false);

create table if not exists public.telegram_wallet_alert_overrides (
  user_id uuid not null references auth.users(id) on delete cascade,
  wallet_address text not null check (char_length(wallet_address) between 32 and 44),
  min_trade_usd numeric(14, 2) not null check (min_trade_usd >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, wallet_address)
);

revoke all on public.telegram_wallet_alert_overrides from anon, authenticated;
grant select on public.telegram_wallet_alert_overrides to authenticated;
grant all on public.telegram_wallet_alert_overrides to service_role;

alter table public.telegram_wallet_alert_overrides enable row level security;

drop policy if exists "own telegram wallet overrides select" on public.telegram_wallet_alert_overrides;
create policy "own telegram wallet overrides select" on public.telegram_wallet_alert_overrides
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "no client write telegram wallet overrides" on public.telegram_wallet_alert_overrides;
create policy "no client write telegram wallet overrides" on public.telegram_wallet_alert_overrides
  for insert to authenticated
  with check (false);

create table if not exists public.telegram_alert_coalescing (
  user_id uuid not null references auth.users(id) on delete cascade,
  wallet_address text not null check (char_length(wallet_address) between 32 and 44),
  token_mint text not null check (char_length(token_mint) between 32 and 44),
  side text not null check (side in ('buy', 'sell', 'swap')),
  message_id bigint not null check (message_id > 0),
  message_text text not null check (char_length(message_text) <= 4000),
  updated_at timestamptz not null default now(),
  primary key (user_id, wallet_address, token_mint, side)
);

create index if not exists telegram_alert_coalescing_updated_idx
  on public.telegram_alert_coalescing (updated_at);

-- Service-role only: this table contains rendered message text, not secrets,
-- but no client ever needs to read or write it.
revoke all on public.telegram_alert_coalescing from anon, authenticated;
grant all on public.telegram_alert_coalescing to service_role;

alter table public.telegram_alert_coalescing enable row level security;

comment on table public.telegram_token_mutes is
  'Per-user 24h token mutes set by the Telegram "Mute Token 24h" inline button.';
comment on table public.telegram_wallet_alert_overrides is
  'Per-wallet minimum trade size set by the Telegram "Min $500+" inline button.';
comment on table public.telegram_alert_coalescing is
  'Last rendered alert per user+wallet+token+side, used to edit DCA/split orders into one message.';
