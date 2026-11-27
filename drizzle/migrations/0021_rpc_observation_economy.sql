-- 0021_rpc_observation_economy.sql
--
-- PURPOSE: reduce RPC credit spend with three additive mechanisms. Nothing here
-- removes data or changes an existing column, so it is safe to apply while the
-- current application is running.
--
--   1. public.chain_observations
--      A tenant-neutral, service-role-only store of normalized chain facts keyed
--      by (address, signature). If 100 users track the same wallet, the node is
--      asked once; every later tenant is served from this table. It is kept
--      separate from public.wallet_activity because authenticated users may
--      INSERT their own activity rows — sharing those directly across tenants
--      would let one tenant fabricate another tenant's intelligence.
--
--   2. tracked_wallets attention columns
--      idle_streak / next_sync_at let the cron worker stop polling wallets that
--      have been quiet, with exponential backoff. last_activity_at records the
--      most recent observed activity for operator queries.
--
--   3. public.rpc_economy_ledger
--      Durable, cross-instance counts of RPC credits spent and saved. The
--      atomic batch recorder makes totals additive across serverless instances
--      and survivable across restarts. This is the auditable savings metric.
--
-- IDEMPOTENT: create ... if not exists, add column if not exists, create or
-- replace function, constrained DO block. Safe to re-run.
--
-- LOCKING: ADD COLUMN with a constant default (idle_streak) is metadata-only on
-- PostgreSQL 11+. CREATE INDEX is non-concurrent because the project's runner
-- wraps each migration in a transaction; at current row counts the SHARE lock
-- is brief. For a multi-million-row table, apply the indexes CONCURRENTLY from a
-- non-transactional session instead.
--
-- ROLLBACK:
--   drop function if exists public.rpc_economy_record_batch(jsonb);
--   drop table if exists public.rpc_economy_ledger;
--   drop table if exists public.chain_observations;
--   drop index if exists public.tracked_wallets_next_sync_idx;
--   alter table public.tracked_wallets
--     drop column if exists next_sync_at,
--     drop column if exists idle_streak,
--     drop column if exists last_activity_at;
--   (Dropping the columns also drops tracked_wallets_idle_streak_check.)

-- ===========================================================================
-- 1. Attention-weighted polling state
-- ===========================================================================
-- All three columns are nullable or defaulted, so existing rows are valid
-- immediately and the previous cron query keeps working until the code that
-- reads them is deployed.
alter table public.tracked_wallets
  add column if not exists last_activity_at timestamptz,
  add column if not exists idle_streak integer not null default 0,
  add column if not exists next_sync_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'tracked_wallets_idle_streak_check'
      and conrelid = 'public.tracked_wallets'::regclass
  ) then
    alter table public.tracked_wallets
      add constraint tracked_wallets_idle_streak_check check (idle_streak >= 0);
  end if;
end $$;

-- The due filter is `next_sync_at is null or next_sync_at <= now()`, restricted
-- to unpaused wallets. A partial index keeps that selection cheap without
-- indexing paused rows, which are never monitored.
create index if not exists tracked_wallets_next_sync_idx
  on public.tracked_wallets (next_sync_at asc nulls first)
  where is_paused = false;

comment on column public.tracked_wallets.idle_streak is
  'Consecutive observations with no new activity; drives exponential attention backoff.';
comment on column public.tracked_wallets.next_sync_at is
  'Earliest time the cron worker should observe this wallet again. NULL means due now.';
comment on column public.tracked_wallets.last_activity_at is
  'Most recent observation that produced new activity. NULL if none observed yet.';

-- ===========================================================================
-- 2. Shared chain observation facts
-- ===========================================================================
create table if not exists public.chain_observations (
  -- Solana wallet address the fact describes. Public chain data, not user data.
  address text not null,
  -- Transaction signature. Unique within an address.
  signature text not null,
  slot bigint,
  block_time timestamptz,
  -- Closed schema sets, identical to wallet_activity (migrations 0001/0002).
  status text not null default 'unknown',
  fee_lamports bigint,
  classification text not null default 'unknown',
  -- Normalized payload: { "deltas": TokenDelta[], "intelligence": {...} | null }.
  -- Never priced, never user-specific. Server code is the only writer.
  payload jsonb not null default '{}'::jsonb,
  -- Redacted provider host that produced the fact (never credentials).
  source_host text,
  observed_at timestamptz not null default now(),

  primary key (address, signature),
  constraint chain_observations_status_check
    check (status in ('success', 'failed', 'unknown')),
  constraint chain_observations_classification_check
    check (classification in ('swap', 'transfer', 'other', 'unknown')),
  constraint chain_observations_signature_len
    check (char_length(signature) between 32 and 128),
  constraint chain_observations_address_len
    check (char_length(address) between 32 and 64)
);

-- Cross-address lookup (rare): "who else observed this signature?"
create index if not exists chain_observations_signature_idx
  on public.chain_observations (signature);

-- Recent-facts feed for one address, used by operator diagnostics and future
-- zero-RPC onboarding.
create index if not exists chain_observations_address_slot_idx
  on public.chain_observations (address, slot desc nulls last);

alter table public.chain_observations enable row level security;

-- No policies are defined: RLS therefore denies every non-bypass role. service_role
-- bypasses RLS and is the only role granted access. Revoking the default grants
-- is defense in depth, so a future policy mistake cannot expose the table.
revoke all on table public.chain_observations from anon, authenticated;
grant select, insert, update, delete on table public.chain_observations to service_role;

comment on table public.chain_observations is
  'Tenant-neutral normalized Solana chain facts shared across all watchers of an address. Service-role only.';

-- ===========================================================================
-- 3. Durable RPC economy ledger
-- ===========================================================================
create table if not exists public.rpc_economy_ledger (
  -- UTC day the events occurred (server supplies it; defaults to current_date).
  day date not null,
  -- 'spent' = outbound call, 'saved' = avoided call, 'reuse' = shared fact hit.
  kind text not null,
  -- Provider class only. Never a host or key.
  provider text not null default 'shared',
  method text not null default 'unknown',
  events bigint not null default 0,
  credits numeric(18, 4) not null default 0,
  updated_at timestamptz not null default now(),

  primary key (day, kind, provider, method),
  constraint rpc_economy_ledger_kind_check
    check (kind in ('spent', 'saved', 'reuse')),
  constraint rpc_economy_ledger_provider_check
    check (provider in ('shared', 'dedicated')),
  constraint rpc_economy_ledger_events_check check (events >= 0),
  constraint rpc_economy_ledger_credits_check check (credits >= 0)
);

alter table public.rpc_economy_ledger enable row level security;
revoke all on table public.rpc_economy_ledger from anon, authenticated;
grant select on table public.rpc_economy_ledger to service_role;

comment on table public.rpc_economy_ledger is
  'Durable RPC credit spend/savings counters aggregated across serverless instances.';

-- Atomic batch recorder.
--
-- WHY A FUNCTION: PostgREST upserts from multiple serverless instances cannot
-- read-modify-write a counter without a race that either loses events or
-- inflates them. ON CONFLICT DO UPDATE ... + excluded is atomic in one
-- statement per entry, so totals are exact regardless of concurrency.
--
-- INPUT: a JSON array of
--   {"day":"2026-11-27","kind":"spent","provider":"shared",
--    "method":"getTransaction","events":1,"credits":1}
-- Invalid entries are skipped, never raised: a malformed accounting row must not
-- roll back a whole cron run's flush.
create or replace function public.rpc_economy_record_batch(p_entries jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  entry jsonb;
  v_kind text;
  v_provider text;
  v_credits numeric;
begin
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    return;
  end if;

  for entry in select value from jsonb_array_elements(p_entries)
  loop
    v_kind := entry->>'kind';
    v_provider := entry->>'provider';
    v_credits := coalesce((entry->>'credits')::numeric, 0);

    if v_kind is null or v_kind not in ('spent', 'saved', 'reuse') then
      continue;
    end if;
    if v_provider is null or v_provider not in ('shared', 'dedicated') then
      continue;
    end if;
    if v_credits < 0 then
      continue;
    end if;

    begin
      insert into public.rpc_economy_ledger (day, kind, provider, method, events, credits)
      values (
        coalesce(nullif(entry->>'day', '')::date, current_date),
        v_kind,
        v_provider,
        coalesce(nullif(entry->>'method', ''), 'unknown'),
        greatest(0, coalesce((entry->>'events')::bigint, 1)),
        v_credits
      )
      on conflict (day, kind, provider, method) do update
        set events = public.rpc_economy_ledger.events + excluded.events,
            credits = public.rpc_economy_ledger.credits + excluded.credits,
            updated_at = now();
    exception when others then
      -- A single malformed entry (bad date, non-numeric counter) must never
      -- abort the caller's flush and lose every other entry in the batch.
      null;
    end;
  end loop;
end;
$$;

revoke all on function public.rpc_economy_record_batch(jsonb) from public, anon, authenticated;
grant execute on function public.rpc_economy_record_batch(jsonb) to service_role;

comment on function public.rpc_economy_record_batch(jsonb) is
  'Atomically adds a batch of RPC spend/savings counters. Service-role only.';
