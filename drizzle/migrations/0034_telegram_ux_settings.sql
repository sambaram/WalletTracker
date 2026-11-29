-- 0034_telegram_ux_settings.sql
--
-- PURPOSE: back the rebuilt bot surfaces (src/lib/telegram-ux.ts):
--   • Settings : message layout (full/compact), quick-link set, quiet hours
--                with a confluence bypass.
--   • Filters  : optional upper bound on trade value + Jito tip floor.
--
-- Everything is nullable/defaulted, so the webhook keeps working before this
-- migration is applied (it reads through telegram-settings.functions.ts, which
-- treats a missing column as "default").
--
-- IDEMPOTENT: add column if not exists, guarded constraints.
--
-- ROLLBACK:
--   alter table public.telegram_links drop column if exists display_mode;
--   alter table public.telegram_links drop column if exists quick_links;
--   alter table public.telegram_links drop column if exists quiet_hours_start_hour;
--   alter table public.telegram_links drop column if exists quiet_hours_end_hour;
--   alter table public.telegram_links drop column if exists quiet_hours_bypass_confluence;
--   alter table public.telegram_links drop column if exists max_trade_usd;
--   alter table public.telegram_links drop column if exists jito_tip_min_sol;

alter table public.telegram_links
  add column if not exists display_mode text not null default 'full',
  add column if not exists quick_links text not null default 'dexscreener,solscan',
  add column if not exists quiet_hours_start_hour smallint,
  add column if not exists quiet_hours_end_hour smallint,
  add column if not exists quiet_hours_bypass_confluence boolean not null default true,
  add column if not exists max_trade_usd numeric(14, 2),
  add column if not exists jito_tip_min_sol numeric(14, 6);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'telegram_links_display_mode_check'
  ) then
    alter table public.telegram_links
      add constraint telegram_links_display_mode_check
      check (display_mode in ('full', 'compact'));
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'telegram_links_quiet_hours_check'
  ) then
    alter table public.telegram_links
      add constraint telegram_links_quiet_hours_check
      check (
        (quiet_hours_start_hour is null and quiet_hours_end_hour is null)
        or (
          quiet_hours_start_hour between 0 and 23
          and quiet_hours_end_hour between 0 and 23
        )
      );
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'telegram_links_max_trade_usd_check'
  ) then
    alter table public.telegram_links
      add constraint telegram_links_max_trade_usd_check
      check (max_trade_usd is null or max_trade_usd > 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'telegram_links_jito_tip_min_check'
  ) then
    alter table public.telegram_links
      add constraint telegram_links_jito_tip_min_check
      check (jito_tip_min_sol is null or jito_tip_min_sol >= 0);
  end if;
end $$;

comment on column public.telegram_links.display_mode is
  'Alert layout: full (all evidence lines) or compact (3 lines).';
comment on column public.telegram_links.quick_links is
  'Comma-separated quick-link ids rendered under an alert: dexscreener, solscan, birdeye, gmgn.';
comment on column public.telegram_links.quiet_hours_start_hour is
  'UTC start hour of quiet hours (0-23). NULL with quiet_hours_end_hour = disabled.';
comment on column public.telegram_links.quiet_hours_end_hour is
  'UTC end hour of quiet hours (0-23). Windows may wrap past midnight.';
comment on column public.telegram_links.quiet_hours_bypass_confluence is
  'Deliver multi-wallet confluence bursts even inside quiet hours.';
comment on column public.telegram_links.max_trade_usd is
  'Optional upper bound on trade value; filters out wash-trade sized prints.';
comment on column public.telegram_links.jito_tip_min_sol is
  'Optional Jito tip floor in SOL; alerts only when the tip is at least this size.';
