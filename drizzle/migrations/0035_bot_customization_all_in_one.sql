-- 0035_bot_customization_all_in_one.sql
--
-- ONE-PASTE UNLOCK for the Telegram bot customization surface: everything
-- 0031 + 0034 added (preference columns, per-token mutes, per-wallet
-- overrides) in one idempotent script, for a project that never received 0031.
--
-- Safe to re-run: guarded with IF NOT EXISTS / CREATE OR REPLACE. No data loss.
--
-- ROLLBACK:
--   alter table public.telegram_links
--     drop column if exists min_trade_usd, drop column if exists min_trade_sol,
--     drop column if exists alert_action_types, drop column if exists market_cap_filter,
--     drop column if exists confluence_only, drop column if exists alert_on_transfers,
--     drop column if exists dca_cooldown_seconds, drop column if exists min_conviction_multiple,
--     drop column if exists alert_on_first_token_buy, drop column if exists hide_observed_only,
--     drop column if exists hide_micro_dust, drop column if exists display_mode,
--     drop column if exists quick_links, drop column if exists quiet_hours_start_hour,
--     drop column if exists quiet_hours_end_hour, drop column if exists quiet_hours_bypass_confluence,
--     drop column if exists max_trade_usd, drop column if exists jito_tip_min_sol;

-- 1) Alert preferences -------------------------------------------------------
alter table public.telegram_links
  add column if not exists min_trade_usd numeric(14,2) not null default 100,
  add column if not exists min_trade_sol numeric(14,6) not null default 0.25,
  add column if not exists alert_action_types text not null default 'buy',
  add column if not exists market_cap_filter text not null default 'any',
  add column if not exists confluence_only boolean not null default false,
  add column if not exists alert_on_transfers boolean not null default false,
  add column if not exists dca_cooldown_seconds integer not null default 180,
  add column if not exists min_conviction_multiple numeric(6,2) not null default 0,
  add column if not exists alert_on_first_token_buy boolean not null default true,
  add column if not exists hide_observed_only boolean not null default true,
  add column if not exists hide_micro_dust boolean not null default true;

-- 2) Bot UX preferences (0034) ----------------------------------------------
alter table public.telegram_links
  add column if not exists display_mode text not null default 'full',
  add column if not exists quick_links text not null default 'dexscreener,solscan',
  add column if not exists quiet_hours_start_hour smallint,
  add column if not exists quiet_hours_end_hour smallint,
  add column if not exists quiet_hours_bypass_confluence boolean not null default true,
  add column if not exists max_trade_usd numeric(14,2),
  add column if not exists jito_tip_min_sol numeric(14,6);

-- 3) Constraints -------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'telegram_links_alert_action_types_check') then
    alter table public.telegram_links
      add constraint telegram_links_alert_action_types_check
      check (alert_action_types in ('buy','sell','both'));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'telegram_links_market_cap_filter_check') then
    alter table public.telegram_links
      add constraint telegram_links_market_cap_filter_check
      check (market_cap_filter in ('any','under_5m','over_10m'));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'telegram_links_dca_cooldown_seconds_check') then
    alter table public.telegram_links
      add constraint telegram_links_dca_cooldown_seconds_check
      check (dca_cooldown_seconds between 0 and 900);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'telegram_links_display_mode_check') then
    alter table public.telegram_links
      add constraint telegram_links_display_mode_check
      check (display_mode in ('full','compact'));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'telegram_links_quiet_hours_check') then
    alter table public.telegram_links
      add constraint telegram_links_quiet_hours_check
      check (
        (quiet_hours_start_hour is null and quiet_hours_end_hour is null)
        or (quiet_hours_start_hour between 0 and 23 and quiet_hours_end_hour between 0 and 23)
      );
  end if;

  if not exists (select 1 from pg_constraint where conname = 'telegram_links_max_trade_usd_check') then
    alter table public.telegram_links
      add constraint telegram_links_max_trade_usd_check
      check (max_trade_usd is null or max_trade_usd > 0);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'telegram_links_jito_tip_min_check') then
    alter table public.telegram_links
      add constraint telegram_links_jito_tip_min_check
      check (jito_tip_min_sol is null or jito_tip_min_sol >= 0);
  end if;
end $$;


-- 4) Per-token mutes (Mute Token 24h) ----------------------------------------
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
  for select to authenticated using (auth.uid() = user_id);

-- 5) Per-wallet overrides (Min $500+, mode, priority, mute) ------------------
create table if not exists public.telegram_wallet_alert_overrides (
  user_id uuid not null references auth.users(id) on delete cascade,
  wallet_address text not null check (char_length(wallet_address) between 32 and 44),
  min_trade_usd numeric(14,2) not null check (min_trade_usd >= 0),
  updated_at timestamptz not null default now(),
  primary key (user_id, wallet_address)
);

alter table public.telegram_wallet_alert_overrides
  add column if not exists mode text not null default 'default',
  add column if not exists priority text not null default 'normal',
  add column if not exists muted_until timestamptz;

revoke all on public.telegram_wallet_alert_overrides from anon, authenticated;
grant select on public.telegram_wallet_alert_overrides to authenticated;
grant all on public.telegram_wallet_alert_overrides to service_role;

alter table public.telegram_wallet_alert_overrides enable row level security;

drop policy if exists "own telegram wallet overrides select" on public.telegram_wallet_alert_overrides;
create policy "own telegram wallet overrides select" on public.telegram_wallet_alert_overrides
  for select to authenticated using (auth.uid() = user_id);

comment on column public.telegram_links.min_trade_usd is
  'Minimum alert trade value in USD. Free is pinned to 100 by alert-noise.ts.';
comment on column public.telegram_links.max_trade_usd is
  'Optional upper bound on trade value (wash-trade filter).';
comment on column public.telegram_links.display_mode is
  'Alert layout: full or compact (3 lines).';
comment on column public.telegram_links.quick_links is
  'Comma-separated quick-link ids: dexscreener, solscan, birdeye, gmgn.';
comment on column public.telegram_links.quiet_hours_start_hour is
  'UTC start hour of quiet hours (0-23), NULL = off.';
comment on column public.telegram_links.quiet_hours_end_hour is
  'UTC end hour of quiet hours (0-23), NULL = off.';
comment on column public.telegram_links.jito_tip_min_sol is
  'Optional Jito tip floor in SOL.';
comment on column public.telegram_wallet_alert_overrides.mode is
  'default | first_buy | first_buy_and_exits.';
comment on column public.telegram_wallet_alert_overrides.priority is
  'normal | red (red bypasses quiet hours).';
