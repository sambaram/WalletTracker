-- Migration 0005: fix two review findings against 0004
--
-- 0004 is already applied in the isolated test database, so it is NOT edited.
-- This migration corrects the following, verified defects:
--
-- FINDING F1 (functional defect, currently masked)
--   public.wallet_activity_set_owner() is SECURITY DEFINER and calls
--   public.is_trusted_writer_session(), which is SECURITY INVOKER. EXECUTE on an
--   INVOKER callee is checked against the DEFINER, so the trigger function's
--   OWNER must hold EXECUTE on the helper.
--
--   0004 revoked the helper from public/anon/authenticated/service_role but never
--   granted it to the trigger's owner. It happens to work only because BOTH
--   functions are currently owned by the superuser `supabase_admin`, and a
--   superuser bypasses ACL checks entirely - verified: has_function_privilege()
--   still returned true for the owner even after REVOKE.
--
--   Reproduced with a non-superuser owner (scratch probe, since removed):
--       ERROR:  42501: permission denied for function probe_helper
--       CONTEXT:  SQL function "probe_definer" statement 1
--       LOCATION:  aclcheck_error, aclchk.c:3655
--
--   Consequence if ownership ever diverges (a non-superuser applies the
--   migration, or ownership is transferred during a restore): every INSERT into
--   wallet_activity would fail with 42501 for all callers, and a test that treats
--   "insert rejected" as "boundary enforced" would MISREPORT that failure as
--   success. That is exactly the failure mode this migration removes.
--
-- FINDING F2 (hardening, not currently exploitable)
--   wallet_activity_set_owner() used `search_path = public`, and referenced
--   auth.uid() UNQUALIFIED. It resolved only through the implicit pg_catalog
--   search. Verified: `authenticated` has no CREATE privilege on schema public
--   and a pg_temp shadow did not take effect in testing, so this was NOT
--   exploitable in this image - but relying on an implicit lookup inside a
--   SECURITY DEFINER function is needlessly fragile.
--
--   Fixed by pinning `search_path = pg_catalog` and schema-qualifying every
--   referenced object (public.*, auth.uid()). This matches the helper, which
--   already used pg_catalog.
--
-- DELIBERATELY NOT CHANGED
--   * The trust predicate (session_user based). It is not caller-controlled.
--   * No grant to PUBLIC / anon / authenticated / service_role on the helper.
--   * No role membership changes.
--   * The owner check for ordinary authenticated callers is preserved.
--
-- Rollback: re-apply 0004's wallet_activity_set_owner() (and optionally
--   revoke execute on public.is_trusted_writer_session() from the owner).
--
-- Review before applying. Do NOT run against production without review.

-- ===========================================================================
-- 1. Grant the helper to the ACTUAL owner of the trigger function
-- ===========================================================================
-- Idempotent and ownership-agnostic: the grant is issued to whoever currently
-- owns wallet_activity_set_owner(), so it keeps working if ownership moves.
-- EXECUTE is granted to that single role only - never to PUBLIC or a client role.
do $$
declare
  trigger_owner text;
begin
  select pg_get_userbyid(p.proowner) into trigger_owner
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'wallet_activity_set_owner';

  if trigger_owner is null then
    raise exception '0005: public.wallet_activity_set_owner() not found';
  end if;

  -- Minimum privilege required for the DEFINER function to call the INVOKER
  -- helper. This is the ONLY role that needs it.
  execute format('grant execute on function public.is_trusted_writer_session() to %I',
                 trigger_owner);

  raise notice '0005: granted EXECUTE on is_trusted_writer_session() to trigger owner %',
    trigger_owner;
end;
$$;

-- Re-assert that client roles still hold nothing on the helper. Idempotent.
revoke all on function public.is_trusted_writer_session()
  from public, anon, authenticated, service_role, authenticator;

-- ===========================================================================
-- 1b. Preflight: the owner must also be able to REACH the objects it uses
-- ===========================================================================
-- Section 2 pins search_path to pg_catalog and schema-qualifies every object,
-- which makes the DEFINER resolve public.* and auth.uid() by explicit name.
-- That requires USAGE on those schemas for the function owner. Verify now and
-- fail the migration rather than producing a trigger that errors at runtime.
do $$
declare
  trigger_owner text;
  missing text[] := '{}';
begin
  select pg_get_userbyid(p.proowner) into trigger_owner
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.proname = 'wallet_activity_set_owner';

  if not has_schema_privilege(trigger_owner, 'public', 'USAGE') then
    missing := missing || 'USAGE on public';
  end if;
  if not has_schema_privilege(trigger_owner, 'auth', 'USAGE') then
    missing := missing || 'USAGE on auth';
  end if;
  if not has_schema_privilege(trigger_owner, 'pg_catalog', 'USAGE') then
    missing := missing || 'USAGE on pg_catalog';
  end if;

  if array_length(missing, 1) is not null then
    raise exception '0005: function owner % lacks %',
      trigger_owner, array_to_string(missing, ', ');
  end if;

  raise notice '0005: owner % has USAGE on public, auth and pg_catalog', trigger_owner;
end;
$$;

-- ===========================================================================
-- 2. Harden search_path and fully qualify every reference
-- ===========================================================================
-- pg_catalog only, with explicit qualification of everything else, so no
-- caller-controlled schema (pg_temp, or a writable schema earlier in the path)
-- can influence name resolution inside this SECURITY DEFINER function.
create or replace function public.wallet_activity_set_owner()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  owner uuid;
  me    uuid;
  is_trusted boolean;
begin
  -- Explicitly qualified: auth is not on the search_path.
  me := auth.uid();

  -- Explicitly qualified: public is not on the search_path.
  is_trusted := public.is_trusted_writer_session();

  select w.user_id into owner
    from public.tracked_wallets w
   where w.id = new.wallet_id;

  if owner is null then
    raise exception 'WALLET_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Trusted session (service_role / admin) skips the ownership comparison.
  -- Everyone else must present a real identity equal to the wallet owner.
  if not is_trusted then
    if me is null then
      raise exception 'WALLET_NOT_OWNED' using errcode = 'P0003';
    end if;
    if owner <> me then
      raise exception 'WALLET_NOT_OWNED' using errcode = 'P0003';
    end if;
  end if;

  -- user_id is derived from the wallet, never trusted from the client.
  new.user_id := owner;
  return new;
end;
$$;
