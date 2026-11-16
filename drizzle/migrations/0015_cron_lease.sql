-- 0015_cron_lease.sql
--
-- PURPOSE: Distributed lease coordination for scheduled cron runs across
-- connection poolers (Supavisor / PostgREST) with owner-token fencing,
-- automatic expiration recovery, and atomic acquisition.

create table if not exists public.cron_locks (
  lease_key text primary key,
  locked_until timestamptz not null,
  locked_by text not null,
  heartbeat_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

comment on table public.cron_locks is
  'Single-flight distributed lease table for scheduled cron execution. PostgREST connection-pool safe.';

alter table public.cron_locks enable row level security;

-- No direct client access; coordination is mediated strictly via RPCs.
revoke all on table public.cron_locks from public, anon, authenticated;
grant select, insert, update, delete on table public.cron_locks to service_role;

-- 1. Atomic lease acquisition
-- Returns true if this owner acquired or renewed an expired lease; false if actively held by another.
create or replace function public.acquire_cron_lease(
  p_lease_key text,
  p_owner_token text,
  p_ttl_seconds integer default 120
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_ttl integer := greatest(coalesce(p_ttl_seconds, 120), 10);
  v_acquired boolean := false;
begin
  if p_lease_key is null or length(trim(p_lease_key)) = 0 then
    raise exception 'lease_key cannot be empty';
  end if;
  if p_owner_token is null or length(trim(p_owner_token)) = 0 then
    raise exception 'owner_token cannot be empty';
  end if;

  insert into public.cron_locks (lease_key, locked_until, locked_by, heartbeat_at)
  values (
    p_lease_key,
    now() + (v_ttl || ' seconds')::interval,
    p_owner_token,
    now()
  )
  on conflict (lease_key) do update
    set locked_until = now() + (v_ttl || ' seconds')::interval,
        locked_by = p_owner_token,
        heartbeat_at = now()
    where public.cron_locks.locked_until < now()
       or public.cron_locks.locked_by = p_owner_token;

  get diagnostics v_acquired = row_count;
  return v_acquired;
end;
$$;

-- 2. Owner-scoped release
-- Returns true if released by this owner; false if lease was expired, missing, or stolen by another.
create or replace function public.release_cron_lease(
  p_lease_key text,
  p_owner_token text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_released boolean := false;
begin
  if p_lease_key is null or p_owner_token is null then
    return false;
  end if;

  update public.cron_locks
  set locked_until = now()
  where lease_key = p_lease_key
    and locked_by = p_owner_token;

  get diagnostics v_released = row_count;
  return v_released;
end;
$$;

-- 3. Heartbeat renewal
-- Extends the lease ONLY if this owner still actively holds it.
create or replace function public.renew_cron_lease(
  p_lease_key text,
  p_owner_token text,
  p_ttl_seconds integer default 120
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_ttl integer := greatest(coalesce(p_ttl_seconds, 120), 10);
  v_renewed boolean := false;
begin
  if p_lease_key is null or p_owner_token is null then
    return false;
  end if;

  update public.cron_locks
  set locked_until = now() + (v_ttl || ' seconds')::interval,
      heartbeat_at = now()
  where lease_key = p_lease_key
    and locked_by = p_owner_token
    and locked_until >= now();

  get diagnostics v_renewed = row_count;
  return v_renewed;
end;
$$;

-- Secure execution grants
revoke all on function public.acquire_cron_lease(text, text, integer) from public, anon, authenticated;
revoke all on function public.release_cron_lease(text, text) from public, anon, authenticated;
revoke all on function public.renew_cron_lease(text, text, integer) from public, anon, authenticated;

grant execute on function public.acquire_cron_lease(text, text, integer) to service_role;
grant execute on function public.release_cron_lease(text, text) to service_role;
grant execute on function public.renew_cron_lease(text, text, integer) to service_role;

comment on function public.acquire_cron_lease(text, text, integer) is
  'Atomically acquires a distributed lease with TTL and owner fencing. service_role only.';
comment on function public.release_cron_lease(text, text) is
  'Releases a distributed lease, gated strictly to the current owner. service_role only.';
comment on function public.renew_cron_lease(text, text, integer) is
  'Extends an active lease, gated strictly to current unexpired owner. service_role only.';
