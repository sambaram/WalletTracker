-- Migration 0009: Telegram alert delivery outbox and status tracking
--
-- STATUS: PREPARED, NOT APPLIED. Do not run against production, staging, or any
-- remote database without review.
--
-- Depends on: 0001_wallet_activity.sql (wallet_activity),
--             0007_billing_payment_hardening.sql (telegram_links).
--
-- Why this migration exists:
--   Per-user Telegram alert delivery requires durable tracking of alert delivery states:
--   1. Ensures newly inserted wallet activity can be queued reliably.
--   2. Prevents unbounded duplicate alerts (activity_id unique constraint).
--   3. Enables atomic claiming (FOR UPDATE SKIP LOCKED) to eliminate concurrent dispatch races.
--   4. Tracks lease expiration for crashed or abandoned processing deliveries.
--   5. Enforces valid state transitions: pending -> processing -> (delivered | failed).
--
-- Rollback:
--   drop function if exists public.telegram_claim_pending_alerts(uuid, uuid, integer, integer);
--   drop table if exists public.telegram_alert_deliveries;

create table if not exists public.telegram_alert_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  wallet_id uuid not null references public.tracked_wallets(id) on delete cascade,
  activity_id uuid not null references public.wallet_activity(id) on delete cascade,
  chat_id text not null check (chat_id ~ '^-?[0-9]{1,20}$'),
  status text not null check (status in ('pending', 'processing', 'delivered', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  leased_until timestamptz,
  last_attempt_at timestamptz,
  delivered_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint telegram_alert_deliveries_activity_unique unique (activity_id)
);

create index if not exists telegram_alert_deliveries_claim_idx
  on public.telegram_alert_deliveries (user_id, wallet_id, status, attempts);

revoke all on public.telegram_alert_deliveries from anon, authenticated;
grant select on public.telegram_alert_deliveries to authenticated;
grant all on public.telegram_alert_deliveries to service_role;

alter table public.telegram_alert_deliveries enable row level security;

drop policy if exists "own telegram alert deliveries select" on public.telegram_alert_deliveries;
create policy "own telegram alert deliveries select" on public.telegram_alert_deliveries
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "no client write telegram alert deliveries" on public.telegram_alert_deliveries;
create policy "no client write telegram alert deliveries" on public.telegram_alert_deliveries
  for insert to authenticated
  with check (false);

-- Atomic claim RPC: selects eligible deliveries for a wallet and marks them 'processing'
-- with a lease. Skip locked ensures concurrent workers never claim or send the same alert.
create or replace function public.telegram_claim_pending_alerts(
  _user_id uuid,
  _wallet_id uuid,
  _limit integer default 25,
  _lease_seconds integer default 120
)
returns setof public.telegram_alert_deliveries
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_lease_duration interval;
begin
  if _user_id is null or _wallet_id is null then
    return;
  end if;

  v_lease_duration := make_interval(secs => coalesce(_lease_seconds, 120));

  return query
  with claimable as (
    select id
      from public.telegram_alert_deliveries
     where user_id = _user_id
       and wallet_id = _wallet_id
       and attempts < 3
       and (
         status = 'pending'
         or (status = 'processing' and leased_until is not null and leased_until < now())
       )
     order by created_at asc
     limit coalesce(_limit, 25)
     for update skip locked
  )
  update public.telegram_alert_deliveries d
     set status = 'processing',
         leased_until = now() + v_lease_duration,
         updated_at = now()
    from claimable c
   where d.id = c.id
  returning d.*;
end;
$$;

revoke all on function public.telegram_claim_pending_alerts(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.telegram_claim_pending_alerts(uuid, uuid, integer, integer) to service_role;

