-- 0025_conviction_alert_preferences.sql
--
-- PURPOSE: make the Conviction & Anomaly Filter user-configurable. The alert
-- already tags a buy that is >= 1.5x the wallet's own 30D average (and a first
-- buy of the mint). This migration lets each user decide whether those signals
-- should *gate* delivery or merely decorate it.
--
--   min_conviction_multiple 0     -> deliver every BUY (default, no change)
--                          >=1.5 -> deliver only buys at/above this multiple,
--                                   plus first-mint buys when enabled
--   alert_on_first_token_buy      -> keep a first buy visible below the gate
--
-- The four pre-existing preference columns are referenced by
-- telegram-settings.functions.ts but were never added by a repo migration
-- (0007 only creates telegram_links with its identity columns). They are added
-- here with if-not-exists so fresh and existing deployments converge on the
-- same schema and the preference SELECT cannot fail as a group.
--
-- IDEMPOTENT: add column if not exists. Safe to re-run.
--
-- ROLLBACK:
--   alter table public.telegram_links
--     drop column if exists min_conviction_multiple,
--     drop column if exists alert_on_first_token_buy;
--   -- Leave the four legacy preference columns in place; older application
--   -- versions still read them.

alter table public.telegram_links
  add column if not exists hide_observed_only boolean not null default true,
  add column if not exists hide_micro_dust boolean not null default true,
  add column if not exists alert_on_aml_threat boolean not null default true,
  add column if not exists min_sol_threshold numeric(20, 9) not null default 0,
  add column if not exists min_conviction_multiple numeric(6, 2) not null default 0,
  add column if not exists alert_on_first_token_buy boolean not null default true;

comment on column public.telegram_links.min_conviction_multiple is
  'BUY alert gate: 0 disables; otherwise only deliver buys >= this multiple of the wallet 30D average.';
comment on column public.telegram_links.alert_on_first_token_buy is
  'Keep the first buy of a mint visible even when it is below min_conviction_multiple.';
