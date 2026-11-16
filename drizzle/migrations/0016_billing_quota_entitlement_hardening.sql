-- Migration 0016: billing quota + entitlement hardening
--
-- STATUS: PREPARED, NOT APPLIED. Do not run against production, staging, or any
-- remote database without review. No migration is executed by this repository's
-- test suite; every assertion below is verified statically.
--
-- Depends on:
--   0000_migration.sql                          (plans, subscriptions, tracked_wallets,
--                                                tracked_wallets_limit trigger)
--   0003_harden_wallet_limit_and_owner_guard.sql (service_user_wallet_limit,
--                                                enforce_wallet_limit, grants/revokes)
--
-- Historical migrations 0000-0015 are NOT edited. src/lib/migration-manifest.ts
-- pins their SHA-256 digests as immutable, so a defect in an applied migration is
-- corrected by a new migration - the same convention used for 0003-0005.
--
-- ===========================================================================
-- BILLING-06 (P2): expired Pro kept the Pro wallet quota in the database
-- ===========================================================================
-- 0003 defines service_user_wallet_limit() as:
--
--     ... where s.user_id = _user and s.status in ('active', 'trialing')
--
-- It never compares `current_period_end` with `now()`. A subscription row still
-- marked `active` after its paid period elapsed therefore kept the Pro limit (25)
-- at the database layer, indefinitely, while `evaluateUserEntitlement()` in
-- src/lib/billing.functions.ts had already dropped the same user back to Free (3).
-- The database is the enforcement point for quota, so the server-side downgrade
-- was cosmetic.
--
-- Fix: entitlement must be bounded by a valid, unexpired period end.
-- `current_period_end is null` is treated as "no proven paid time" (Free), not as
-- lifetime Pro - the same fail-closed decision the application makes.
--
-- ===========================================================================
-- BILLING-05 (P2): concurrent inserts could exceed the plan limit
-- ===========================================================================
-- 0003 defines enforce_wallet_limit() as "count the rows, then let the INSERT
-- proceed". Under READ COMMITTED, two concurrent inserts each see
-- count = limit - 1 and both commit, so a Free user (limit 3) could reach 4+.
-- `select count(*) ... for update` cannot fix this: FOR UPDATE is rejected with
-- aggregate functions ("FOR UPDATE is not allowed with aggregate functions").
--
-- Fix: serialise the quota decision per user with a transaction-scoped advisory
-- lock taken *before* the count. The lock is released automatically on COMMIT or
-- ROLLBACK, so a failed insert cannot leak it. The count and the limit are then
-- both read from a state no concurrent insert can invalidate, because the
-- competing insert waits on the lock until this transaction ends.
--
-- Signature, return type and SECURITY DEFINER/search_path are unchanged, so the
-- 0003 grants/revokes continue to apply. They are re-stated below anyway so this
-- file is self-contained and idempotent.
--
-- Rollback: re-apply the 0003 bodies for both functions.
--   psql -f drizzle/migrations/0003_harden_wallet_limit_and_owner_guard.sql

-- ===========================================================================
-- 1. BILLING-06: plan limit bounded by current_period_end
-- ===========================================================================
create or replace function public.service_user_wallet_limit(_user uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.wallet_limit
       from subscriptions s
       join plans p on p.id = s.plan_id
      where s.user_id = _user
        and s.status in ('active', 'trialing')
        -- BILLING-06: a lapsed or unprovable paid period must not hold Pro.
        and s.current_period_end is not null
        and s.current_period_end > now()),
    (select wallet_limit from plans where id = 'free')
  );
$$;

comment on function public.service_user_wallet_limit(uuid) is
  'INTERNAL privileged plan-limit lookup for an arbitrary user id. SECURITY DEFINER, '
  'EXECUTE restricted to service_role. Never expose to anon/authenticated. '
  'Since 0016 a subscription grants its plan limit only while status is '
  'active/trialing AND current_period_end is set and in the future.';

-- ===========================================================================
-- 2. BILLING-05: serialise the quota check per user
-- ===========================================================================
create or replace function public.enforce_wallet_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_limit integer;
begin
  -- Serialise quota checks for this user until the current transaction ends.
  -- hashtextextended() is immutable and non-cryptographic, which is appropriate
  -- for a lock key; the fixed salt namespaces it away from unrelated locks.
  perform pg_advisory_xact_lock(
    hashtextextended('cadelyt.tracked_wallets.limit:' || new.user_id::text, 0)
  );

  -- Read the limit *after* acquiring the lock. The count below then cannot be
  -- invalidated by a concurrent insert: that insert is blocked on the lock.
  v_limit := public.service_user_wallet_limit(new.user_id);

  if (select count(*) from public.tracked_wallets where user_id = new.user_id) >= v_limit then
    raise exception 'WALLET_LIMIT_REACHED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

comment on function public.enforce_wallet_limit() is
  'Rejects a tracked_wallets INSERT that would exceed the plan limit. Serialised '
  'per user with a transaction-scoped advisory lock so concurrent inserts cannot '
  'exceed the limit. Raises P0001 WALLET_LIMIT_REACHED.';

-- ===========================================================================
-- 3. Grants - restate 0003's constraints (no behaviour change)
-- ===========================================================================
-- Function signatures are unchanged, so the 0003 ACLs should already be correct.
-- Re-stating them makes this migration safe on a database where 0003 was skipped
-- or partially applied, and guarantees the privileged lookup is never left
-- callable by anon/authenticated.
revoke all on function public.service_user_wallet_limit(uuid) from public, anon, authenticated, service_role;
revoke all on function public.enforce_wallet_limit()          from public, anon, authenticated, service_role;

grant execute on function public.service_user_wallet_limit(uuid) to service_role;
grant execute on function public.enforce_wallet_limit()          to service_role;

-- Both client-facing entry points delegate to service_user_wallet_limit() and
-- stay self-only (identity from auth.uid(), never an argument).
revoke all on function public.current_wallet_limit()  from public, anon, authenticated, service_role;
revoke all on function public.user_wallet_limit(uuid) from public, anon, authenticated, service_role;

grant execute on function public.current_wallet_limit()  to authenticated;
grant execute on function public.user_wallet_limit(uuid) to authenticated;

-- (0003 is `create or replace` throughout and is safe to re-run.)
--
-- Re-runnability: `create or replace function` + idempotent grants only.
--
-- Review before applying. Do NOT run against production without review.
