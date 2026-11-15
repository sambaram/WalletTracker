-- 0014_cron_sync_advisory_lock.sql
--
-- PURPOSE: single-flight protection for the scheduled sync run.
--
-- Without this, two overlapping triggers of GET/POST /api/cron/sync-wallets
-- (platform cron plus a manual invocation, a retry, or an external scheduler)
-- both select the same wallet batch and process it concurrently. That spends
-- RPC quota twice on the same wallets and races their checkpoint writes.
--
-- try_cron_sync_lock  -> true  when this session acquired the lock
--                     -> false when another session already holds it
-- The endpoint maps false to HTTP 409 and performs no RPC calls and no writes.
--
-- release_cron_sync_lock releases it. A session that dies without releasing
-- loses the lock automatically when PostgreSQL ends the session, so a crashed
-- run can never deadlock the scheduler permanently.
--
-- SECURITY: callable by service_role only. These are coordination helpers, not
-- a security boundary, and they must not be exposed to anon/authenticated.

create or replace function public.try_cron_sync_lock(p_lock_key bigint)
returns boolean
language sql
security definer
set search_path = public
as $$
  select pg_try_advisory_lock(p_lock_key);
$$;

create or replace function public.release_cron_sync_lock(p_lock_key bigint)
returns boolean
language sql
security definer
set search_path = public
as $$
  select pg_advisory_unlock(p_lock_key);
$$;

revoke all on function public.try_cron_sync_lock(bigint) from public, anon, authenticated;
revoke all on function public.release_cron_sync_lock(bigint) from public, anon, authenticated;
grant execute on function public.try_cron_sync_lock(bigint) to service_role;
grant execute on function public.release_cron_sync_lock(bigint) to service_role;

comment on function public.try_cron_sync_lock(bigint) is
  'Single-flight lease for the scheduled wallet sync run. service_role only.';
comment on function public.release_cron_sync_lock(bigint) is
  'Releases the scheduled sync lease. service_role only.';
