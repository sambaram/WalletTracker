-- 0013_tracked_wallets_cron_fairness_index.sql
--
-- PURPOSE: support fair cron scheduling without a full table scan.
--
-- The scheduled ingestion worker now selects active wallets ordered by
-- `last_synced_at` ascending with NULLS FIRST (see
-- src/lib/cron-worker.server.ts getActiveTrackedWallets). Previously it ordered
-- by `checkpoint_at`, which is written only at wallet INSERT and never advanced
-- by a sync, so the same earliest-created wallets were selected on every run and
-- every other wallet was silently never monitored once the active wallet count
-- exceeded the batch limit (default 10, Pro tier allows 25).
--
-- This index matches the worker's predicate and sort exactly:
--   WHERE is_paused = false
--   ORDER BY last_synced_at ASC NULLS FIRST
-- PostgreSQL's default ASC ordering already places NULLS LAST, so the index
-- declares NULLS FIRST explicitly to match the query and stay usable.
--
-- Additive and backwards compatible: no columns, policies, or grants change.

create index if not exists tracked_wallets_cron_fairness_idx
  on public.tracked_wallets (last_synced_at asc nulls first)
  where is_paused = false;

comment on index public.tracked_wallets_cron_fairness_idx is
  'Supports fair scheduled-ingestion selection: active wallets ordered by '
  'last_synced_at ASC NULLS FIRST. Replaces reliance on the never-advanced '
  'checkpoint_at column.';
