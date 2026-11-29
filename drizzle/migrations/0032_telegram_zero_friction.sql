-- 0032_telegram_zero_friction.sql
--
-- PURPOSE: one-time web login tokens for Telegram-native accounts.
--
-- The bot creates an account the first time a private chat uses /start or
-- sends a wallet address. When that user taps "Open Web Dashboard" or
-- "Upgrade Plan", the bot mints a 64-hex token; only its SHA-256 hash is
-- stored here. The /api/telegram-login route consumes it atomically and then
-- issues a Supabase magic link for the same user_id, so the web session and
-- the Telegram wallet list are the same account.
--
-- Depends on: 0007 (auth.users / telegram_links), 0031 (telegram preference
-- columns for the filter menu).
--
-- IDEMPOTENT: create table/index if not exists.
--
-- ROLLBACK:
--   drop table if exists public.telegram_login_tokens;

create table if not exists public.telegram_login_tokens (
  token_hash text primary key check (token_hash ~ '^[a-f0-9]{64}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  next_path text not null default '/dashboard'
    check (next_path like '/%' and next_path not like '//%'),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists telegram_login_tokens_user_idx
  on public.telegram_login_tokens (user_id, expires_at desc);

-- Service-role only: a raw token is a bearer credential for the account.
revoke all on public.telegram_login_tokens from anon, authenticated;
grant all on public.telegram_login_tokens to service_role;

alter table public.telegram_login_tokens enable row level security;

comment on table public.telegram_login_tokens is
  'Single-use, 10-minute web login tokens minted by the CADELYT Telegram bot. Only SHA-256 hashes are stored.';
comment on column public.telegram_login_tokens.next_path is
  'Same-origin path to open after login (e.g. /dashboard#billing-checkout).';
