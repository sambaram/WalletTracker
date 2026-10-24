-- Migration 0004: close the service_role trust-boundary hole left by 0003
--
-- FINDING (reproduced against the isolated image with a REAL non-superuser
-- login, not a superuser session):
--
--   0003 authorized the trusted path with
--       role_guc = 'service_role' AND service_role.rolbypassrls
--   The second conjunct is a CONSTANT (service_role really does have bypassrls),
--   so the predicate reduced to "is the caller-controlled 'role' GUC equal to
--   the string 'service_role'".
--
--   On this image `authenticator` is a MEMBER of `service_role`
--   (pg_auth_members: authenticator -> service_role), and PostgREST-visible
--   roles are reachable from it. Measured as psql -h 127.0.0.1 -U authenticator
--   (rolsuper = f), inside SET LOCAL ROLE authenticated:
--       set_config('role','service_role', true)
--       -> current_user = service_role, role GUC = 'service_role'
--       -> INSERT into ANOTHER USER's wallet SUCCEEDED
--   so an ordinary request path could forge the trusted identity and write
--   cross-user rows. This is a genuine privilege escalation, not a test artifact.
--
--   Measured supporting facts:
--     * A forged SET ROLE confers the real privileges of that role: after the
--       forgery the client could SELECT a table granted only to service_role.
--       Grant-based gating alone is therefore NOT a sufficient boundary.
--     * `current_user` is rewritten by SET ROLE / set_config('role', ...), and
--       inside a SECURITY DEFINER function it is always the function owner.
--       A SECURITY INVOKER helper does not help either (verified).
--     * `session_user` is the ONLY attribute the forgery cannot change:
--       it stayed 'authenticator' throughout.
--
-- FIX: trust must be bound to the ORIGINAL authenticated principal
-- (session_user), which a client connection can never set. `service_role` is not
-- a login role, so a legitimate service-role request is either
--   (a) a direct session as service_role, or
--   (b) an admin/superuser connection that did SET ROLE service_role
--       (cron, migrations, server-side jobs).
-- Both have a session_user that is service_role itself or a role that can
-- really reach it. A PostgREST client has session_user = authenticator, which is
-- exactly the case we must reject.
--
-- NOT a regression of KF2b: legitimate service_role / cron inserts still work
-- (see 40_test_hardening.sql H5 and the new H8 cases).
--
-- Rollback: re-apply 0003's definition of wallet_activity_set_owner().
--
-- Review before applying. Do NOT run against production without review.

-- ===========================================================================
-- 1. A stable, non-forgeable notion of "trusted privileged session"
-- ===========================================================================
-- SECURITY INVOKER so it is evaluated with the CALLER's privileges, and it reads
-- session_user (never current_user, which SET ROLE rewrites). It exposes no
-- data, only a boolean, and is not executable by client roles.
create or replace function public.is_trusted_writer_session()
returns boolean
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select
    -- (a) the CONNECTION itself is service_role (a trusted server-side job that
    --     logs straight in as service_role).
    session_user::text = 'service_role'
    -- (b) a superuser connection that explicitly switched to service_role
    --     (cron / migrations / server-side jobs).
    or (
      coalesce((select rolsuper from pg_roles where rolname = session_user), false)
      and current_setting('role', true) = 'service_role'
    )
    -- (c) a superuser connection with no SET ROLE at all (direct DBA/fixtures).
    or (
      coalesce((select rolsuper from pg_roles where rolname = session_user), false)
      and coalesce(current_setting('role', true), 'none') = 'none'
    );
$$;

revoke all on function public.is_trusted_writer_session() from public, anon, authenticated, service_role;

-- ===========================================================================
-- 2. Re-authorize the wallet_activity owner trigger
-- ===========================================================================
-- Same shape as 0003, but the trusted decision now comes from
-- is_trusted_writer_session() (session-bound) instead of the 'role' GUC.
--
-- IMPORTANT: the helper is SECURITY INVOKER and the trigger is SECURITY
-- DEFINER, so the helper's EXECUTE must be available to the DEFINER
-- (supabase_admin owns this function). It is not granted to client roles.
create or replace function public.wallet_activity_set_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  owner uuid;
  me    uuid := auth.uid();
  is_trusted boolean := public.is_trusted_writer_session();
begin
  select w.user_id into owner
    from public.tracked_wallets w
   where w.id = new.wallet_id;

  if owner is null then
    raise exception 'WALLET_NOT_FOUND' using errcode = 'P0002';
  end if;

  -- Only a genuinely privileged SESSION bypasses the ownership comparison.
  -- A forged `role` GUC no longer qualifies, because session_user is unchanged.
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
  'Force-derives wallet_activity.user_id from the parent wallet. Trusted (service_role / '
  'admin session) is decided from session_user, never from a caller-settable GUC.';

-- The helper must remain executable by the definer. Re-assert the revoke so a
-- re-run of 0003 cannot leave it client-callable.
revoke all on function public.is_trusted_writer_session() from public, anon, authenticated, service_role;

