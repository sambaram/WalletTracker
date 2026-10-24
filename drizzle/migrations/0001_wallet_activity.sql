-- Migration 0001: wallet_activity
--
-- Stores normalized on-chain activity for watched wallets.
-- Review before applying. Do NOT run against production without review.
--
-- Apply with one of:
--   supabase db push                     (Supabase CLI, linked project)
--   psql "$DATABASE_URL" -f drizzle/migrations/0001_wallet_activity.sql
--
-- Rollback:
--   drop table if exists public.wallet_activity;

create table public.wallet_activity (
  id uuid primary key default gen_random_uuid(),

  -- Owning watchlist entry. Cascades so removing a wallet clears its activity.
  wallet_id uuid not null references public.tracked_wallets(id) on delete cascade,

  -- Denormalized owner for a simple, index-friendly RLS predicate.
  -- Kept in sync by the insert trigger below; never trusted from the client.
  user_id uuid not null,

  -- The wallet address this activity belongs to.
  address text not null,

  -- Stable on-chain identifiers.
  signature text not null,
  slot bigint,
  block_time timestamptz,

  -- 'success' | 'failed' | 'unknown'
  status text not null default 'unknown',
  fee_lamports bigint,

  -- 'swap' | 'transfer' | 'other' | 'unknown'.
  -- 'unknown' is the honest default: a Solana transaction may contain swaps,
  -- transfers, staking and program interactions at once.
  classification text not null default 'unknown',

  -- Token balance changes, only when the RPC response supports accurate
  -- extraction. Never estimated or priced.
  token_deltas jsonb not null default '[]'::jsonb,

  -- Which RPC endpoint produced this row (host only, never credentials).
  source_host text,

  created_at timestamptz not null default now(),

  -- Prevents duplicate ingestion of the same transaction for the same wallet.
  constraint wallet_activity_unique_tx unique (wallet_id, signature),

  constraint wallet_activity_status_check
    check (status in ('success', 'failed', 'unknown')),
  constraint wallet_activity_classification_check
    check (classification in ('swap', 'transfer', 'other', 'unknown')),
  constraint wallet_activity_signature_len check (char_length(signature) between 32 and 128)
);

-- Supports "recent activity for this wallet" queries, which are the hot path.
create index wallet_activity_wallet_time_idx
  on public.wallet_activity (wallet_id, block_time desc nulls last);

-- Supports per-user activity feeds.
create index wallet_activity_user_time_idx
  on public.wallet_activity (user_id, block_time desc nulls last);

create index wallet_activity_signature_idx on public.wallet_activity (signature);

-- user_id is derived from the parent wallet, not supplied by the caller.
create or replace function public.wallet_activity_set_owner() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  owner uuid;
begin
  select w.user_id into owner from public.tracked_wallets w where w.id = new.wallet_id;
  if owner is null then
    raise exception 'WALLET_NOT_FOUND' using errcode = 'P0002';
  end if;
  -- Defense in depth. This function is SECURITY DEFINER, so it bypasses RLS on
  -- tracked_wallets and would happily resolve wallet_id to another user's row.
  -- Reject any cross-user write explicitly instead of relying solely on the
  -- INSERT policy. auth.uid() is null for service_role / cron / migrations,
  -- which must remain permitted.
  if auth.uid() is not null and owner <> auth.uid() then
    raise exception 'WALLET_NOT_OWNED' using errcode = 'P0003';
  end if;
  new.user_id := owner;
  return new;
end; $$;

create trigger wallet_activity_owner
  before insert or update on public.wallet_activity
  for each row execute function public.wallet_activity_set_owner();

grant select, insert on public.wallet_activity to authenticated;
grant all on public.wallet_activity to service_role;

alter table public.wallet_activity enable row level security;

-- Read: only rows belonging to the caller.
create policy "own activity select" on public.wallet_activity
  for select to authenticated using (auth.uid() = user_id);

-- Write: only into a wallet the caller owns. The trigger re-derives user_id,
-- so a forged user_id cannot widen access.
create policy "own activity insert" on public.wallet_activity
  for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.tracked_wallets w
      where w.id = wallet_id and w.user_id = auth.uid()
    )
  );

-- Deliberately no update/delete policy: activity rows are append-only for users.
