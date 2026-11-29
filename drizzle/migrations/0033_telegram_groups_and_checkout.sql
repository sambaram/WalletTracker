-- 0033_telegram_groups_and_checkout.sql
--
-- PURPOSE: Telegram group mode (admin-owned, plan-shared) and native in-chat
-- checkout sessions.
--
--   1. `telegram_groups` links one group chat to the CADELYT account that added
--      the bot. The group receives a mirror of that account's alerts, capped by
--      that account's plan; only the owner or a Telegram group admin may change
--      group settings. Non-admins cannot pause, re-filter or re-route the feed.
--   2. `telegram_checkout_sessions` records plan invoices issued from inside
--      Telegram so the daemon can poll the treasury and settle the invoice from
--      any on-chain transfer, without the user opening the website.
--
-- SECURITY: both tables are service-role only. They are never readable or
-- writable by client sessions; the bot is the only writer.
--
-- Depends on: 0006 (invoices / plans), 0007 (auth.users), 0032 (telegram_login_tokens).
--
-- IDEMPOTENT: create table/index if not exists.
--
-- ROLLBACK:
--   drop table if exists public.telegram_checkout_sessions;
--   drop table if exists public.telegram_groups;

-- ===========================================================================
-- 1. Group -> account link
-- ===========================================================================
create table if not exists public.telegram_groups (
  chat_id text primary key check (chat_id ~ '^-[0-9]{1,20}$'),
  title text check (title is null or char_length(title) <= 200),
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  owner_telegram_user_id text not null check (owner_telegram_user_id ~ '^[0-9]{1,20}$'),
  is_active boolean not null default true,
  min_trade_usd integer not null default 0 check (min_trade_usd between 0 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists telegram_groups_owner_idx
  on public.telegram_groups (owner_user_id)
  where is_active;

comment on table public.telegram_groups is
  'Telegram group chats that receive a mirror of one CADELYT account''s alerts. Admin-configured; service-role only.';
comment on column public.telegram_groups.owner_user_id is
  'Account whose plan and watchlist power the group feed. The group never gets its own billing entity.';
comment on column public.telegram_groups.owner_telegram_user_id is
  'Telegram user who added the bot; permanently allowed to configure the group even after admins change.';
comment on column public.telegram_groups.min_trade_usd is
  'Group-only noise floor. 0 mirrors every alert the owner would receive; >0 suppresses unknown-value alerts too.';

revoke all on public.telegram_groups from anon, authenticated;
grant all on public.telegram_groups to service_role;
alter table public.telegram_groups enable row level security;

-- ===========================================================================
-- 2. Telegram-native checkout sessions
-- ===========================================================================
create table if not exists public.telegram_checkout_sessions (
  invoice_id uuid primary key references public.invoices(id) on delete cascade,
  chat_id text not null check (chat_id ~ '^-?[0-9]{1,20}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text not null references public.plans(id),
  asset text not null default 'usdc' check (asset in ('sol', 'usdc')),
  amount_base_units bigint not null check (amount_base_units > 0),
  recipient_address text not null check (recipient_address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'expired', 'failed')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);

create index if not exists telegram_checkout_sessions_pending_idx
  on public.telegram_checkout_sessions (status, expires_at);

comment on table public.telegram_checkout_sessions is
  'Invoices created from inside Telegram. Only settlement (billing_apply_invoice_payment) grants entitlement; this table just tracks which chat to notify.';

revoke all on public.telegram_checkout_sessions from anon, authenticated;
grant all on public.telegram_checkout_sessions to service_role;
alter table public.telegram_checkout_sessions enable row level security;
