-- 0018_wallet_activity_address_feed_index.sql
--
-- PURPOSE: give the address-keyed activity feed an index, removing the last
-- full-table-scan path from the wallet activity read surface.
--
-- AUDIT CONTEXT (Window 1, database performance):
--   The brief asked for composite indexes on `activity_telemetries
--   (classification, block_time DESC)` and `smart_money_wallets
--   (pnl_usd DESC)`. Neither table exists in this project: /smart-money is a
--   static methodology/roadmap page (src/routes/smart-money.tsx), and no PnL,
--   win-rate, or leaderboard aggregation is implemented anywhere in the
--   repository. The real hot-path table is public.wallet_activity, and its
--   feed queries are what this migration optimizes.
--
-- THE QUERY THIS INDEX SERVES (src/lib/activity.functions.ts,
-- executeListWalletActivity):
--
--   select id, signature, slot, block_time, status, fee_lamports,
--          classification, token_deltas, created_at
--     from public.wallet_activity
--    where address = $1
--    order by block_time desc nulls last
--    limit $2;
--
-- That statement is issued when a wallet is read by address: (a) a non-UUID
-- walletId is passed (public/hero inspection path), or (b) a UUID wallet has no
-- activity yet and the client supplied an address fallback. Before this index
-- the only access paths were:
--   * wallet_activity_unique_tx           (wallet_id, signature)
--   * wallet_activity_wallet_time_idx     (wallet_id, block_time desc nulls last)
--   * wallet_activity_user_time_idx       (user_id, block_time desc nulls last)
--   * wallet_activity_signature_idx       (signature)
-- None can satisfy `address = ?`; PostgreSQL must scan the entire activity
-- table and sort it. The table grows with every tracked wallet's history, so a
-- new wallet's first dashboard read would pay for the whole platform's rows.
--
-- Column order matches the predicate and the sort exactly: equality on
-- `address`, then `block_time DESC NULLS LAST` so the index also supplies the
-- feed order and the LIMIT can stop early. The primary read path
-- (`wallet_id = ?`) is already covered by wallet_activity_wallet_time_idx and
-- is deliberately left untouched; ON CONFLICT (wallet_id, signature) still
-- uses wallet_activity_unique_tx.
--
-- LOCKING NOTE: the project's migration runner wraps each file in a
-- transaction (src/lib/safe-migration-runner.ts), so CREATE INDEX
-- CONCURRENTLY is not available here. This is consistent with every existing
-- index in the schema. At current volume the SHARE lock is brief; if this is
-- ever applied to a multi-million-row table during peak traffic, apply it as
-- CREATE INDEX CONCURRENTLY from a non-transactional session instead.
--
-- Additive and backwards compatible: no columns, policies, or grants change.
--
-- Rollback:
--   drop index if exists public.wallet_activity_address_time_idx;

create index if not exists wallet_activity_address_time_idx
  on public.wallet_activity (address, block_time desc nulls last);

comment on index public.wallet_activity_address_time_idx is
  'Supports address-keyed activity feeds ordered newest-first (listWalletActivity address path).';
