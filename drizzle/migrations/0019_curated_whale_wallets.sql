-- 0019_curated_whale_wallets.sql
--
-- PURPOSE: Provision the curated "smart money" whale set that every new visitor
-- can watch without finding wallets themselves, and expose a public, read-only
-- feed of those wallets' latest on-chain activity.
--
-- WHY THIS EXISTS (Window 1, whale seeds & data pipeline):
--   tracked_wallets is strictly per-user: every row has a user_id and RLS only
--   lets `authenticated` read rows where auth.uid() = user_id. wallet_activity
--   inherits the same boundary through wallet_activity_set_owner(). A brand-new
--   visitor therefore has nothing to look at until they add a wallet.
--
--   This migration introduces a small catalog of curated whale addresses plus a
--   synthetic "system" owner so the existing ingestion pipeline syncs them like
--   any other tracked wallet:
--
--     * public.curated_wallets         public read-only catalog (anon + auth)
--     * system-owned tracked_wallets   5 rows the cron worker syncs every run
--     * list_curated_wallet_activity() public RPC returning only curated rows
--     * ensure_curated_tracked_wallets() idempotent (re)materialiser
--
--   The system owner is a fixed, non-login UUID. No real account can ever
--   authenticate as it (JWT `sub` values are issued by Supabase Auth, and this
--   UUID is reserved here), so its rows can never be claimed by a client.
--
-- ADDRESS PROVENANCE:
--   The five addresses below are taken from the public Dune dashboard
--   "Smart Money Accumulation — Solana" (query 7631254, repeat-winner set).
--   Its documented selection rule is: >= $1,000 realized profit after a sale on
--   3+ distinct tokens, fewer than 4,000 lifetime trades, net-positive, with a
--   flagged coordinated-bot cluster excluded. The addresses were re-verified
--   against Solana mainnet `getSignaturesForAddress` on 2026-11-24 and were all
--   active. They are on-chain public data, not personal data.
--
--   Deliberately NOT stored: any PnL figure, balance, or win-rate claim. Those
--   are snapshots that drift daily and must be computed live from activity, not
--   frozen into a label. `label`/`tagline` stay descriptive and stable.
--
-- SYNC GUARANTEE:
--   The rows are inserted with `last_synced_at = NULL`, which is first in the
--   cron worker's fairness order. In addition, cron-worker.server.ts now syncs
--   every wallet tagged `curated` on EVERY scheduled run, before the fair batch,
--   so launch-scale user wallets cannot starve the public demo feed.
--
-- IDEMPOTENT: safe to re-run. `create table if not exists`, `create or replace
-- function`, policy dropped and recreated, seeds use ON CONFLICT.
--
-- Rollback:
--   delete from public.wallet_activity
--    where wallet_id in (select id from public.tracked_wallets
--                         where user_id = 'cade1700-0000-4000-8000-00000000cade');
--   delete from public.tracked_wallets
--    where user_id = 'cade1700-0000-4000-8000-00000000cade';
--   delete from public.subscriptions
--    where user_id = 'cade1700-0000-4000-8000-00000000cade';
--   drop function if exists public.list_curated_wallet_activity(text, integer);
--   drop function if exists public.ensure_curated_tracked_wallets();
--   drop table if exists public.curated_wallets;

-- ===========================================================================
-- 1. Curated wallet catalog
-- ===========================================================================
-- One row per publicly featured whale. Kept separate from tracked_wallets so
-- the public catalog (address + presentation) is decoupled from the per-user
-- watchlist rows and from the synthetic owner that the pipeline syncs.
create table if not exists public.curated_wallets (
  -- The Solana address is the natural key: one catalog entry per wallet.
  address text primary key,
  label text not null,
  tagline text,
  -- Presentation order on the landing page / dashboard cards (1 = first).
  display_rank smallint not null default 0,
  -- Soft-delete / pause switch. Inactive rows are hidden from readers AND are
  -- not materialised into tracked_wallets by ensure_curated_tracked_wallets().
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  -- Same base58 shape contract as tracked_wallets.address_format (0000).
  constraint curated_wallets_address_format
    check (address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'),
  constraint curated_wallets_label_len
    check (char_length(label) between 1 and 60),
  constraint curated_wallets_tagline_len
    check (tagline is null or char_length(tagline) <= 160)
);

comment on table public.curated_wallets is
  'Public, read-only catalog of featured Solana smart-money wallets. Writes are '
  'service_role only; anon/authenticated may SELECT active rows.';

-- Keep updated_at honest without trusting callers.
drop trigger if exists curated_wallets_touch on public.curated_wallets;
create trigger curated_wallets_touch
  before update on public.curated_wallets
  for each row execute function public.touch_updated_at();

alter table public.curated_wallets enable row level security;

-- Read-only public catalog. Writes are never granted to client roles; the
-- migration runner additionally treats this table as write-restricted.
revoke all on table public.curated_wallets from public, anon, authenticated;
grant select on table public.curated_wallets to anon, authenticated;
grant all on table public.curated_wallets to service_role;

drop policy if exists "curated wallets public read" on public.curated_wallets;
create policy "curated wallets public read" on public.curated_wallets
  for select to anon, authenticated
  using (is_active);

-- Idempotent ordering of the catalog for readers.
create index if not exists curated_wallets_display_rank_idx
  on public.curated_wallets (display_rank, address)
  where is_active;

comment on index public.curated_wallets_display_rank_idx is
  'Supports the public catalog read ordered by display_rank.';

-- ===========================================================================
-- 2. Seed the five curated wallets
-- ===========================================================================
-- Addresses: Dune "Smart Money Accumulation — Solana", repeat-winner set.
-- Re-verified live against mainnet RPC on 2026-11-24.
--
-- ON CONFLICT DO UPDATE so a re-run reconciles labels/rank without deleting
-- activity rows. is_active is intentionally NOT forced back to true on
-- conflict: once an operator retires a wallet it stays retired.
insert into public.curated_wallets (address, label, tagline, display_rank) values
  ('2MxsByU3X5gMaqwaNZYUZnHFTpB6yCMfUxxCoeWvWQ8J',
   'Smart Money 01',
   'Repeat-winner wallet · realized profit on 3+ tokens · curated from the Dune smart-money set',
   1),
  ('FZU5bqYanpBuBzGDHshQL9rZb8PYS45tyP9q44eQpGsK',
   'Smart Money 02',
   'Repeat-winner wallet · realized profit on 3+ tokens · curated from the Dune smart-money set',
   2),
  ('28pryh85shDtwFWoU2PyWSdaTveKkDSr2AkRxQGEarBW',
   'Smart Money 03',
   'Repeat-winner wallet · realized profit on 3+ tokens · curated from the Dune smart-money set',
   3),
  ('CxLqd89BRrFBSvfxiFmTDgx3yRCoWvxbKLFvoeiBLwU1',
   'Smart Money 04',
   'Repeat-winner wallet · realized profit on 3+ tokens · curated from the Dune smart-money set',
   4),
  ('Bdrs3hKcEe4PpM91risoYm5YKceQ7tsaovs4otog6HBz',
   'Smart Money 05',
   'Repeat-winner wallet · realized profit on 3+ tokens · curated from the Dune smart-money set',
   5)
on conflict (address) do update
  set label = excluded.label,
      tagline = excluded.tagline,
      display_rank = excluded.display_rank;

-- ===========================================================================
-- 3. Materialise the curated set as system-owned tracked_wallets
-- ===========================================================================
-- The ingestion pipeline (runSync) operates on tracked_wallets rows. Giving the
-- curated wallets a synthetic owner reuses that path unchanged: the cron worker
-- reads them, runSync advances checkpoint_signature, and wallet_activity rows
-- land with the system user_id. The owner is a reserved, non-login UUID.
--
-- The synthetic owner needs a Pro entitlement so the 25-wallet Pro limit
-- (plans.wallet_limit) admits the catalog; 0016 requires current_period_end to
-- be set and in the future, so a far-future period is used and refreshed on
-- every call. This is an internal system account, not a billable subscription.
create or replace function public.ensure_curated_tracked_wallets()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_owner constant uuid := 'cade1700-0000-4000-8000-00000000cade';
  v_rows integer := 0;
begin
  -- (a) Pro entitlement for the synthetic owner. Re-asserted on every call so
  -- an expiration or a downgrade can never stop the curated feed from syncing.
  insert into public.subscriptions
    (user_id, plan_id, status, provider, environment, current_period_end, updated_at)
  values
    (v_owner, 'pro', 'active', 'system', 'system', now() + interval '100 years', now())
  on conflict (user_id) do update
    set plan_id = 'pro',
        status = 'active',
        current_period_end = now() + interval '100 years',
        updated_at = now();

  -- (b) One tracked_wallets row per active curated address. last_synced_at is
  -- left NULL on insert (first in the fairness queue); on conflict it is NOT
  -- reset, so a re-run cannot push curated wallets to the front artificially.
  -- checkpoint_at is informational (written at add time); runSync owns
  -- checkpoint_signature.
  insert into public.tracked_wallets
    (user_id, address, label, tags, notes, checkpoint_at, is_paused)
  select
    v_owner,
    c.address,
    c.label,
    array['curated', 'whale']::text[],
    c.tagline,
    now(),
    false
  from public.curated_wallets c
  where c.is_active
  on conflict (user_id, address) do update
    set label = excluded.label,
        notes = excluded.notes,
        tags = excluded.tags,
        is_paused = false;

  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

comment on function public.ensure_curated_tracked_wallets() is
  'Idempotently materialises every active curated_wallets row as a tracked_wallets '
  'row owned by the reserved system UUID, and keeps that account on a Pro '
  'entitlement so the plan-limit trigger admits the catalog. SECURITY DEFINER; '
  'EXECUTE restricted to service_role. Returns the number of rows upserted.';

revoke all on function public.ensure_curated_tracked_wallets()
  from public, anon, authenticated, service_role;
grant execute on function public.ensure_curated_tracked_wallets() to service_role;

-- Materialise now, inside this migration's transaction.
select public.ensure_curated_tracked_wallets();

-- ===========================================================================
-- 4. Public read RPC for curated whale activity
-- ===========================================================================
-- Returns the newest activity for the curated wallets, across all of them or
-- for one address, without exposing any other user's rows. Because the function
-- is SECURITY DEFINER it reads public.wallet_activity as the owner and is NOT
-- subject to the per-user RLS predicate; the curated-address join is the ONLY
-- filter that decides what can be returned. No user_id / wallet_id is emitted.
--
-- INDEX-FRIENDLY SHAPE:
--   The join resolves each curated address to its system-owned tracked wallet
--   through the unique (user_id, address) index, then a LATERAL per-wallet
--   subquery takes `n` newest rows via wallet_activity_wallet_time_idx
--   (wallet_id, block_time DESC NULLS LAST). The outer sort only sees
--   <= n * (number of curated wallets) rows. This is deliberately NOT a global
--   `ORDER BY block_time` over wallet_activity, which would scan the whole
--   table once the platform has many users.
create or replace function public.list_curated_wallet_activity(
  p_address text default null,
  p_limit integer default 50
)
returns table (
  id uuid,
  address text,
  label text,
  tagline text,
  display_rank smallint,
  signature text,
  slot bigint,
  block_time timestamptz,
  status text,
  fee_lamports bigint,
  classification text,
  token_deltas jsonb,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with params as (
    -- Clamp once: 1..200 rows. A caller cannot ask for the whole table.
    select least(greatest(coalesce(p_limit, 50), 1), 200)::integer as n
  )
  select
    a.id,
    c.address,
    c.label,
    c.tagline,
    c.display_rank,
    a.signature,
    a.slot,
    a.block_time,
    a.status,
    a.fee_lamports,
    a.classification,
    a.token_deltas,
    a.created_at
  from params
  join public.curated_wallets c
    on c.is_active
   and (p_address is null or c.address = p_address)
  join public.tracked_wallets w
    on w.user_id = 'cade1700-0000-4000-8000-00000000cade'::uuid
   and w.address = c.address
  cross join lateral (
    select wa.*
    from public.wallet_activity wa
    where wa.wallet_id = w.id
    order by wa.block_time desc nulls last
    limit params.n
  ) a
  order by a.block_time desc nulls last
  limit (select n from params);
$$;

comment on function public.list_curated_wallet_activity(text, integer) is
  'Public, read-only feed of the curated whale wallets'' newest activity. '
  'SECURITY DEFINER: returns ONLY rows belonging to the reserved system-owned '
  'curated wallets (never another user''s rows), newest first, limit clamped to '
  '1..200. Safe for anon and authenticated.';

revoke all on function public.list_curated_wallet_activity(text, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.list_curated_wallet_activity(text, integer)
  to anon, authenticated, service_role;
