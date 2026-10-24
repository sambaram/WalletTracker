-- Migration 0003: security hardening for KF1 and KF2
--
-- Findings addressed (both reproduced in the isolated runtime suite):
--
--   KF1  public.user_wallet_limit(_user uuid) is SECURITY DEFINER, takes an
--        arbitrary user id, and performs NO check that the caller is that user.
--        Because function EXECUTE is granted to PUBLIC by default, even `anon`
--        could read another user's plan limit.
--
--   KF2  public.wallet_activity_set_owner() gated its ownership check with
--        `if auth.uid() is not null and owner <> auth.uid()`. The `is not null`
--        short-circuit SKIPS the comparison entirely when no JWT identity is
--        present, so the trigger itself enforced nothing in that case; only the
--        RLS INSERT policy happened to block the write.
--        A naive fix ("reject whenever auth.uid() is null") is WRONG: it breaks
--        the legitimate service-role/cron ingestion path, which has no JWT.
--
-- NOT a finding: KF2b. Under `service_role`, cron, and migrations auth.uid() is
-- NULL and writing user_id from the parent wallet is the intended ingestion
-- path (0001:79-83; src/lib/activity.functions.ts upserts with the RLS-scoped
-- client). That behaviour is deliberately PRESERVED.
--
-- Rollback:
--   drop function if exists public.service_user_wallet_limit(uuid);
--   drop function if exists public.current_wallet_limit();
--   -- then restore 0000:63-68 / 0001:70-89 bodies and grants.
--
-- Review before applying. Do NOT run against production without review.

-- ===========================================================================
-- 1. Privileged, INTERNAL limit lookup (service_role only)
-- ===========================================================================
-- This is the SECURITY DEFINER read that may legitimately inspect an arbitrary
-- user: trigger enforcement and trusted server-side work. It is CALLABLE only by
-- service_role (see grants), so KF1's disclosure surface is gone while the
-- privileged workflow is unchanged.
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
        and s.status in ('active', 'trialing')),
    (select wallet_limit from plans where id = 'free')
  );
$$;

comment on function public.service_user_wallet_limit(uuid) is
  'INTERNAL privileged plan-limit lookup for an arbitrary user id. SECURITY DEFINER, '
  'EXECUTE restricted to service_role. Never expose to anon/authenticated.';

-- ===========================================================================
-- 2. Client-facing, SELF-ONLY limit lookup
-- ===========================================================================
-- KF1 fix. Identity comes from the trusted execution context (auth.uid()), never
-- from an argument. Returns NULL when there is no authenticated identity.
create or replace function public.current_wallet_limit()
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    -- No trusted identity: disclose nothing.
    return null;
  end if;
  -- Delegates to the privileged helper; `me` is server-derived, not caller-chosen.
  return public.service_user_wallet_limit(me);
end;
$$;

comment on function public.current_wallet_limit() is
  'Plan wallet limit for the authenticated caller (auth.uid()). Returns NULL when '
  'there is no authenticated identity. Safe for anon/authenticated.';

-- ===========================================================================
-- 3. Backward-compatible self-only _user form
-- ===========================================================================
-- The dashboard currently calls rpc('user_wallet_limit', { _user: <own id> })
-- (src/routes/_authenticated/dashboard.tsx:43). The signature is therefore KEPT
-- so no application change is required, but the argument is now only a
-- self-assertion: anything other than the caller's own id yields NULL.
--
-- Signature unchanged on purpose - pg_depend shows no dependents, and keeping it
-- avoids breaking the generated client types (src/integrations/supabase/types.ts).
create or replace function public.user_wallet_limit(_user uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    -- anon, or an authenticated session with no/claims-less JWT: disclose nothing.
    return null;
  end if;
  if _user is not null and _user <> me then
    -- KF1: refuse to describe another user, returning no value at all.
    return null;
  end if;
  return public.service_user_wallet_limit(me);
end;
$$;

comment on function public.user_wallet_limit(uuid) is
  'Self-only: returns the plan limit for auth.uid(). Any other _user returns NULL. '
  'Retained for backward compatibility; prefer current_wallet_limit().';

-- ===========================================================================
-- 4. Wallet-limit enforcement keeps using the PRIVILEGED lookup
-- ===========================================================================
-- Behaviour must not change: the limit is still evaluated for new.user_id, which
-- for an authenticated caller is pinned to auth.uid() by the RLS with-check.
-- Only the callee changed (user_wallet_limit -> service_user_wallet_limit).
create or replace function public.enforce_wallet_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (select count(*) from public.tracked_wallets where user_id = new.user_id)
       >= public.service_user_wallet_limit(new.user_id) then
    raise exception 'WALLET_LIMIT_REACHED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- ===========================================================================
-- 5. KF2: real authorization in the wallet_activity trigger
-- ===========================================================================
-- Replaces `if auth.uid() is not null and owner <> auth.uid()`.
--
-- Authorization is now explicit about WHO is acting:
--   * service_role is the trusted ingestion path (KF2b) and may write for any
--     wallet; user_id is still derived from the parent wallet, never trusted.
--   * Any other caller MUST present an identity AND be the wallet owner, so
--     `auth.uid() IS NULL` no longer means "trusted" on the trigger path: a
--     missing claim fails closed instead of silently skipping the check.
--
-- How the actor is identified.
--
-- Inside a SECURITY DEFINER function `current_user` is ALWAYS the definer, and
-- that does not change even via an invoker-side helper (verified: a SECURITY
-- INVOKER PL/pgSQL helper called from a definer function still reports the
-- definer). `session_user` is worse still: after SET ROLE it reports the
-- original login role, which on Supabase is a privileged bootstrap role - so
-- trusting it would treat every `SET ROLE authenticated` session as trusted.
--
-- The reliable signal is the 'role' GUC, which PostgreSQL sets to the current
-- SET ROLE target and reports as 'none' when no SET ROLE is in effect. Verified
-- to yield service_role / authenticated / anon / none exactly matching the
-- acting identity. An unprivileged caller cannot forge it: SET ROLE requires
-- membership in the target role.
--
-- Trusted actors (exactly two, both structural):
--
--   1. service_role - the documented ingestion path (KF2b). PostgREST switches
--      to it via SET ROLE, so the 'role' GUC reads 'service_role'. The GUC alone
--      is not taken on faith: the check also requires that the effective role
--      actually HOLDS the bypassrls attribute, which only service_role does.
--   2. NO SET ROLE in effect ('none') AND the session is a superuser - i.e. a
--      direct migration/DBA/fixture connection. A request always arrives via
--      SET ROLE authenticated|anon, so this branch is unreachable from a client.
--
-- Everything else - `authenticated`, `anon`, and any other role - must present a
-- real identity AND own the wallet.
create or replace function public.wallet_activity_set_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  owner uuid;
  me    uuid := auth.uid();
  role_guc text := current_setting('role', true);
  is_direct_superuser boolean :=
    coalesce(role_guc, 'none') = 'none'
    and coalesce((select rolsuper from pg_roles where rolname = session_user), false);
  -- service_role is the only role that carries BYPASSRLS in this schema, so the
  -- attribute corroborates the GUC rather than trusting the string alone.
  is_real_service_role boolean :=
    role_guc = 'service_role'
    and coalesce((select rolbypassrls from pg_roles where rolname = 'service_role'), false);
  is_trusted boolean := is_real_service_role or is_direct_superuser;
begin
  select w.user_id into owner
    from public.tracked_wallets w
   where w.id = new.wallet_id;

  if owner is null then
    raise exception 'WALLET_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- KF2 fix: authorize against the REAL acting identity.
  -- Only the documented service-role path bypasses the ownership comparison.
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

comment on function public.wallet_activity_set_owner() is
  'Force-derives wallet_activity.user_id from the parent wallet. Authorizes the real '
  'actor (service_role trusted; otherwise auth.uid() must be non-NULL and the owner).';

-- ===========================================================================
-- 6. Grants - remove the PUBLIC default, then grant explicitly
-- ===========================================================================
-- New functions receive EXECUTE for PUBLIC by default, and the pre-existing
-- functions carried `=X/...` in proacl. Revoke it for every function in this
-- set so the surface is exactly what is listed below.
-- IMPORTANT: this image (like Supabase) sets default privileges that grant
-- EXECUTE on new functions to anon/authenticated/service_role. Revoking from
-- PUBLIC alone therefore does NOT remove anon/authenticated - the explicit
-- per-role ACL entries survive. Revoke them by name, then grant back only what
-- is intended.
revoke all on function public.user_wallet_limit(uuid)         from public, anon, authenticated, service_role;
revoke all on function public.current_wallet_limit()          from public, anon, authenticated, service_role;
revoke all on function public.service_user_wallet_limit(uuid) from public, anon, authenticated, service_role;
revoke all on function public.enforce_wallet_limit()          from public, anon, authenticated, service_role;
revoke all on function public.touch_updated_at()              from public, anon, authenticated, service_role;
revoke all on function public.wallet_activity_set_owner()     from public, anon, authenticated, service_role;

-- Client-facing, self-only entry points.
grant execute on function public.current_wallet_limit()   to authenticated;
grant execute on function public.user_wallet_limit(uuid)  to authenticated;

-- Privileged, internal-only lookup. NOT granted to anon/authenticated.
grant execute on function public.service_user_wallet_limit(uuid) to service_role;

-- Trigger functions are never invoked directly by clients. Revoking PUBLIC does
-- not stop triggers firing (they run under the table owner), but it removes the
-- accidental "callable via PostgREST" surface.
grant execute on function public.enforce_wallet_limit()      to service_role;
grant execute on function public.wallet_activity_set_owner() to service_role;
grant execute on function public.touch_updated_at()          to service_role;
