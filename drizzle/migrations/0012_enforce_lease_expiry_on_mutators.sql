-- Migration 0012: Enforce immediate lease expiry on outbox claim mutators
--
-- STATUS: PREPARED, NOT APPLIED. Do not run against production, staging, or any
-- remote database without review.
--
-- Depends on: 0010_outbox_reconciliation_and_fencing.sql (telegram_mark_alert_delivered,
--                                                         telegram_mark_alert_failed,
--                                                         telegram_release_claimed_alert).
--
-- Why this migration exists:
--   Task 2: Define and test expired-lease ownership.
--   Policy adopted: IMMEDIATE LEASE EXPIRY.
--   Once `leased_until < now()`, the worker's lease has lapsed. The worker cannot mutate
--   the row (mark delivered, mark failed, or release) EVEN IF no new worker has reclaimed
--   the row yet. This eliminates any ambiguity where a slow worker mutates a row after its
--   allotted lease time has expired.
--
-- Rollback:
--   -- Re-applies migration 0010 definitions of the three mutator functions.

-- 1. Fenced Mark Delivered: Requires claim_version match, status = 'processing', AND valid unexpired lease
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
     and status = 'processing'
     and (leased_until is null or leased_until >= now());

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

revoke all on function public.telegram_mark_alert_delivered(uuid, integer) from public, anon, authenticated;
grant execute on function public.telegram_mark_alert_delivered(uuid, integer) to service_role;

-- 2. Fenced Mark Failed: Requires claim_version match, status = 'processing', AND valid unexpired lease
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
     and status = 'processing'
     and (leased_until is null or leased_until >= now());

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

revoke all on function public.telegram_mark_alert_failed(uuid, integer, text, integer) from public, anon, authenticated;
grant execute on function public.telegram_mark_alert_failed(uuid, integer, text, integer) to service_role;

-- 3. Fenced Release Claimed Alert: Requires claim_version match, status = 'processing', AND valid unexpired lease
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
     and status = 'processing'
     and (leased_until is null or leased_until >= now());

  get diagnostics v_rows = row_count;
  return v_rows = 1;
end;
$$;

revoke all on function public.telegram_release_claimed_alert(uuid, integer) from public, anon, authenticated;
grant execute on function public.telegram_release_claimed_alert(uuid, integer) to service_role;
