-- Migration 0010: Outbox reconciliation, lease fencing, and ownership hardening
--
-- STATUS: PREPARED, NOT APPLIED. Do not run against production, staging, or any
-- remote database without review.
--
-- Depends on: 0001_wallet_activity.sql (wallet_activity),
--             0007_billing_payment_hardening.sql (telegram_links),
--             0009_telegram_alert_deliveries.sql (telegram_alert_deliveries).
--
-- Why this migration exists:
--   1. Fencing: Adds `claim_version integer not null default 0` to `telegram_alert_deliveries`.
--      Every claim increments `claim_version`. State transitions (`markDelivered`, `markFailed`, `release`)
--      MUST match `claim_version`, preventing stale workers from overwriting reclaimed records.
--   2. Reconciliation: Adds `public.telegram_reconcile_outbox_alerts` to detect eligible
--      `wallet_activity` records that lack a `telegram_alert_deliveries` row (e.g. from previous enqueue failures)
--      and insert them safely into the outbox for the authenticated wallet owner.
--   3. Ownership & Relational Hardening: Adds RPCs that validate that `user_id`, `wallet_id`, and `activity_id`
--      belong to the same authentic wallet owner.
--
-- Rollback:
--   drop function if exists public.telegram_claim_fenced_alerts(uuid, uuid, integer, integer);
--   drop function if exists public.telegram_mark_alert_delivered(uuid, integer);
--   drop function if exists public.telegram_mark_alert_failed(uuid, integer, text, integer);
--   drop function if exists public.telegram_release_claimed_alert(uuid, integer);
--   drop function if exists public.telegram_reconcile_outbox_alerts(uuid, uuid, text, integer);
--   alter table public.telegram_alert_deliveries drop column if exists claim_version;

-- 1. Add claim_version for fencing
alter table public.telegram_alert_deliveries
  add column if not exists claim_version integer not null default 0 check (claim_version >= 0);

-- 2. Fenced claim RPC: selects eligible deliveries, increments claim_version, and returns the new claim_version
create or replace function public.telegram_claim_fenced_alerts(
  _user_id uuid,
  _wallet_id uuid,
  _limit integer default 5,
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
     limit coalesce(_limit, 5)
     for update skip locked
  )
  update public.telegram_alert_deliveries d
     set status = 'processing',
         claim_version = d.claim_version + 1,
         leased_until = now() + v_lease_duration,
         updated_at = now()
    from claimable c
   where d.id = c.id
  returning d.*;
end;
$$;

revoke all on function public.telegram_claim_fenced_alerts(uuid, uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.telegram_claim_fenced_alerts(uuid, uuid, integer, integer) to service_role;

-- 3. Fenced Mark Delivered: Only succeeds if claim_version matches and status is 'processing'
create or replace function public.telegram_mark_alert_delivered(
  _activity_id uuid,
  _expected_claim_version integer
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_rows integer;
begin
  update public.telegram_alert_deliveries
     set status = 'delivered',
         leased_until = null,
         delivered_at = now(),
         updated_at = now()
   where activity_id = _activity_id
     and claim_version = _expected_claim_version
     and status = 'processing';

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

revoke all on function public.telegram_mark_alert_delivered(uuid, integer) from public, anon, authenticated;
grant execute on function public.telegram_mark_alert_delivered(uuid, integer) to service_role;

-- 4. Fenced Mark Failed: Only succeeds if claim_version matches and status is 'processing'
create or replace function public.telegram_mark_alert_failed(
  _activity_id uuid,
  _expected_claim_version integer,
  _error_reason text,
  _attempts integer
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_rows integer;
  v_is_permanently_failed boolean;
begin
  v_is_permanently_failed := coalesce(_attempts, 0) >= 3;

  update public.telegram_alert_deliveries
     set status = case when v_is_permanently_failed then 'failed' else 'pending' end,
         attempts = coalesce(_attempts, attempts + 1),
         leased_until = null,
         last_attempt_at = now(),
         last_error = substring(coalesce(_error_reason, 'unknown_error') from 1 for 200),
         updated_at = now()
   where activity_id = _activity_id
     and claim_version = _expected_claim_version
     and status = 'processing';

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

revoke all on function public.telegram_mark_alert_failed(uuid, integer, text, integer) from public, anon, authenticated;
grant execute on function public.telegram_mark_alert_failed(uuid, integer, text, integer) to service_role;

-- 5. Fenced Release Claimed Alert: Returns row to 'pending' without incrementing attempts
create or replace function public.telegram_release_claimed_alert(
  _activity_id uuid,
  _expected_claim_version integer
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_rows integer;
begin
  update public.telegram_alert_deliveries
     set status = 'pending',
         leased_until = null,
         updated_at = now()
   where activity_id = _activity_id
     and claim_version = _expected_claim_version
     and status = 'processing';

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

revoke all on function public.telegram_release_claimed_alert(uuid, integer) from public, anon, authenticated;
grant execute on function public.telegram_release_claimed_alert(uuid, integer) to service_role;

-- 6. Outbox Reconciliation RPC:
-- Finds eligible `wallet_activity` records for the wallet that have no outbox entry,
-- filtered strictly to activity created at or after the user linked Telegram (`telegram_links.linked_at`).
-- This ensures unlinked historical activity is NOT backfilled, while orphaned activities are safely recovered.
create or replace function public.telegram_reconcile_outbox_alerts(
  _user_id uuid,
  _wallet_id uuid,
  _chat_id text,
  _limit integer default 25
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  v_linked_at timestamptz;
  v_inserted_count integer;
begin
  if _user_id is null or _wallet_id is null or _chat_id is null then
    return 0;
  end if;

  -- 1. Verify that the user currently has this Telegram chat linked and obtain linked_at
  select linked_at
    into v_linked_at
    from public.telegram_links
   where user_id = _user_id
     and chat_id = _chat_id;

  if v_linked_at is null then
    return 0;
  end if;

  -- 2. Verify that wallet_id belongs to user_id
  if not exists (
    select 1
      from public.tracked_wallets
     where id = _wallet_id
       and user_id = _user_id
  ) then
    return 0;
  end if;

  -- 3. Insert orphaned activities that were created at or after linked_at and have no outbox row
  with candidates as (
    select a.id as activity_id
      from public.wallet_activity a
     where a.wallet_id = _wallet_id
       and a.user_id = _user_id
       and a.created_at >= v_linked_at
       and not exists (
         select 1
           from public.telegram_alert_deliveries d
          where d.activity_id = a.id
       )
     order by a.created_at asc
     limit coalesce(_limit, 25)
  ),
  inserted as (
    insert into public.telegram_alert_deliveries (
      user_id,
      wallet_id,
      activity_id,
      chat_id,
      status,
      attempts
    )
    select _user_id,
           _wallet_id,
           c.activity_id,
           _chat_id,
           'pending',
           0
      from candidates c
    on conflict (activity_id) do nothing
    returning id
  )
  select count(*) into v_inserted_count from inserted;

  return v_inserted_count;
end;
$$;

revoke all on function public.telegram_reconcile_outbox_alerts(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.telegram_reconcile_outbox_alerts(uuid, uuid, text, integer) to service_role;
