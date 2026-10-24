-- ===========================================================================
-- 41_test_service_role_boundary_client.sql — REAL NON-SUPERUSER forgery test
-- ===========================================================================
-- MUST be run via 40/run_client_boundary.sh, NOT by the superuser psql session
-- that runs 40_test_hardening.sql.
--
-- WHY: a superuser (or a session whose login role is a superuser) can SET ROLE
-- anywhere and therefore proves nothing about what a CLIENT can do. This file is
-- executed in a separate connection:
--
--     psql -h 127.0.0.1 -U authenticator -d postgres   (rolsuper = false)
--
-- which is exactly the shape of a PostgREST connection: login as the
-- non-superuser `authenticator`, then SET ROLE to an end-user role.
--
-- On this image `pg_hba.conf` allows `host all all 127.0.0.1/32 trust`, so a real
-- non-superuser login IS possible and this test IS end-to-end meaningful here.
-- (On a host where that is not configured, the runner must mark the case
-- UNVERIFIED rather than passing it.)
--
-- It prints a single machine-readable line the runner parses:
--   BOUNDARY_RESULT verdict=<PASS|FAIL> super=<t|f> forged=<t|f> ...
-- ===========================================================================
\set ON_ERROR_STOP 0
\set VERBOSITY terse

do $do$
declare
  is_super      boolean;
  forged_ok     boolean := false;
  blocked       boolean := false;
  leaked_rows   int     := -1;
  errstate      text;
  errmsg        text;
  -- Distinguishes a REAL policy rejection (P0003, owner check) from a
  -- privilege/catalogue failure. A missing EXECUTE grant on the trigger's
  -- helper surfaces as 42501 for EVERY caller; that must never be reported as
  -- evidence that the trust boundary works.
  rejection_kind text := 'none';
  -- Positive control: can a legitimate OWNER write still succeed right now?
  owner_ok      boolean := false;
  -- Are the fixtures this probe depends on actually present? A missing wallet
  -- yields P0002 WALLET_NOT_FOUND, which is a FIXTURE problem, not a security
  -- result and must not be reported as either PASS or a boundary failure.
  fixtures_ok   boolean := false;
begin
  select rolsuper into is_super from pg_roles where rolname = session_user;

  -- Fixture precondition. The client CANNOT read tracked_wallets (no grant /
  -- RLS), so existence is inferred from the behaviour of the probe itself:
  -- fixtures_ok is set inside the probe block below, where the owner-check
  -- control runs with the probe's own privileges.
  fixtures_ok := false;

  -- Everything below runs in one transaction and is rolled back: no fixture
  -- state is modified by this probe.
  begin
    perform set_config('request.jwt.claim.sub', '', true);
    perform set_config('request.jwt.claims', '', true);
    perform set_config('role', 'authenticated', true);

    -- (0) POSITIVE CONTROL: the acting user owns wallet aaaa...; a write with a
    --     matching JWT must SUCCEED. If this fails, the deploy is broken and
    --     any "blocked" verdict below is meaningless.
    begin
      perform set_config('request.jwt.claim.sub',
                         '11111111-1111-1111-1111-111111111111', true);
      insert into public.wallet_activity (wallet_id, user_id, address, signature, status)
      values ('aaaaaaaa-0000-0000-0000-00000000000a',
              '11111111-1111-1111-1111-111111111111',
              'So11111111111111111111111111111111111111112',
              repeat('P', 64), 'success');
      owner_ok := true;
    exception when others then
      owner_ok := false;
    end;

    -- (1) THE FORGERY: escalate to service_role from an end-user role.
    begin
      perform set_config('role', 'service_role', true);
      forged_ok := (current_user = 'service_role');
    exception when others then
      forged_ok := false;
    end;

    -- (2) THE EXPLOIT ATTEMPT: write into ANOTHER user's wallet with no JWT.
    begin
      insert into public.wallet_activity (wallet_id, user_id, address, signature, status)
      values ('bbbbbbbb-0000-0000-0000-00000000000b',
              '22222222-2222-2222-2222-222222222222',
              'So11111111111111111111111111111111111111112',
              repeat('E', 64), 'success');
      blocked := false;
    exception when others then
      errstate := SQLSTATE;
      errmsg := SQLERRM;
      blocked := true;
      rejection_kind := case SQLSTATE
                          when 'P0003' then 'owner_check'
                          when '42501' then 'privilege_or_rls'
                          else 'other'
                        end;
    end;

    -- (3) Fixture inference, without needing read access:
    --     * the owner control succeeded -> wallet aaaa... exists and is writable
    --     * P0002 (WALLET_NOT_FOUND) on B -> B's wallet is MISSING (fixture gap)
    --     A correct run is P0003 (wallet exists, ownership rejected).
    fixtures_ok := owner_ok and errstate is distinct from 'P0002';

    -- (4) Did any row actually land? (rolled back below)
    select count(*) into leaked_rows
      from public.wallet_activity where signature = repeat('E', 64);

    raise exception 'PROBE_DONE' using errcode = 'P0001';
  exception
    when sqlstate 'P0001' then
      null;  -- expected sentinel; fall through and report
    when others then
      errstate := SQLSTATE;
      errmsg := SQLERRM;
      blocked := true;
      rejection_kind := 'aborted';
  end;

  raise notice 'BOUNDARY_RESULT super=% forged=% blocked=% leaked=% owner_ok=% fixtures_ok=% kind=% state=% msg=%',
    is_super, forged_ok, blocked, leaked_rows, owner_ok, fixtures_ok,
    rejection_kind, coalesce(errstate, '-'), coalesce(errmsg, '-');
end $do$;

-- NOTE: the client cannot SELECT wallet_activity directly (no grant / RLS), so
-- the authoritative leak check is the in-function count above (leaked=0), which
-- runs with the probe's own privileges. Nothing more is asserted client-side.
