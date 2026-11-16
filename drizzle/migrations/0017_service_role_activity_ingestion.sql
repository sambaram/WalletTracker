-- 0017_service_role_activity_ingestion.sql
--
-- PURPOSE: Harden the service_role trust boundary and enable legitimate
-- server-side activity ingestion (cron sync, live activity notifications)
-- via PostgREST connections while preserving strict ownership validation
-- and preventing privilege escalation or cross-user writes.

-- 1. Re-authorize the service_role trust boundary
-- PostgREST connects as non-superuser 'authenticator' and switches to
-- 'service_role' via SET LOCAL ROLE. A legitimate service-role request
-- is verified by its signed JWT claim ('request.jwt.claim.role' = 'service_role')
-- with null auth.uid().
create or replace function public.is_trusted_writer_session()
returns boolean
language sql
stable
security invoker
set search_path = pg_catalog
as $$
  select
    -- (a) direct connection as service_role
    session_user::text = 'service_role'
    -- (b) direct superuser connection acting as service_role or un-roled (DBA/fixtures/migrations)
    or (
      coalesce((select rolsuper from pg_roles where rolname = session_user), false)
      and coalesce(current_setting('role', true), 'service_role') in ('service_role', 'none')
    )
    -- (c) PostgREST service_role connection: connection is authenticator, role is service_role,
    --     JWT claim role is verified service_role, and no user id is claimed.
    or (
      session_user::text = 'authenticator'
      and current_user::text = 'service_role'
      and current_setting('role', true) = 'service_role'
      and nullif(current_setting('request.jwt.claim.role', true), '') = 'service_role'
      and auth.uid() is null
    );
$$;

-- 2. Re-apply wallet_activity_set_owner trigger function with updated trust evaluation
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
  me := auth.uid();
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

-- Grants
revoke all on function public.is_trusted_writer_session() from public, anon, authenticated;
grant execute on function public.is_trusted_writer_session() to service_role;

revoke all on function public.wallet_activity_set_owner() from public, anon, authenticated;
grant execute on function public.wallet_activity_set_owner() to service_role;

comment on function public.is_trusted_writer_session() is
  'Evaluates whether the caller session is an authenticated service_role or privileged worker.';
comment on function public.wallet_activity_set_owner() is
  'Force-derives wallet_activity.user_id from the parent wallet. Authorizes real owner or verified service_role.';
