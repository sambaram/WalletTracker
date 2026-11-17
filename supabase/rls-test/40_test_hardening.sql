-- ===========================================================================
-- 40_test_hardening.sql — regression tests for migration 0003 (KF1 + KF2)
-- ===========================================================================
-- Run AFTER 02_test_helpers.sql and AFTER migration 0003 is applied.
-- Independently runnable: test.begin_file() resets results and re-seeds.
--
-- Every case asserts an ACTUAL value, affected-row count or resulting database
-- state. Nothing here passes merely because a statement executed.
--
-- Coverage map:
--   H1x  KF1 - cross-user limit disclosure via the client-accessible functions
--   H2x  KF1 - EXECUTE grants / SECURITY DEFINER / PUBLIC exposure
--   H3x  KF2 - ownership forgery through INSERT (trigger authorization)
--   H4x  own-user operations still work, and limits still enforced
--   H5x  KF2b - legitimate service_role workflow preserved
--   H6x  anon gains nothing
--   H7x  RLS, constraints, cascades unchanged

select test.begin_file('40_test_hardening');

-- ===========================================================================
-- H1 — KF1: cross-user limit disclosure (the finding itself)
-- ===========================================================================
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();

-- The compat function keeps its old signature so no app change is needed, but
-- asking for another user must now yield NULL rather than that user's limit.
select test.expect_eq('H1a',
  'A calling user_wallet_limit(B) returns NULL (no cross-user disclosure)',
  $$select coalesce(public.user_wallet_limit('22222222-2222-2222-2222-222222222222'::uuid)::text,'<NULL>')$$,
  '<NULL>');

-- A's own limit is still correct (free plan = 3, 0000:17).
select test.expect_eq('H1b', 'A calling user_wallet_limit(A) still returns 3',
  $$select public.user_wallet_limit('11111111-1111-1111-1111-111111111111'::uuid)::text$$,
  '3');

-- The new self-only entry point ignores arguments entirely.
select test.expect_eq('H1c', 'current_wallet_limit() returns A''s own limit (3)',
  'select public.current_wallet_limit()::text', '3');

-- A NULL argument must not be a way to probe; it resolves to self.
select test.expect_eq('H1d', 'A calling user_wallet_limit(NULL) returns A''s own limit',
  'select public.user_wallet_limit(null)::text', '3');

-- A user with no subscription falls back to the free plan, not to someone else's.
select test.expect_eq('H1e', 'Unknown user id yields NULL, never the free-plan default',
  $$select coalesce(public.user_wallet_limit('99999999-9999-9999-9999-999999999999'::uuid)::text,'<NULL>')$$,
  '<NULL>');

-- The privileged lookup is not callable by an authenticated user.
select test.expect_denied('H1f',
  'authenticated cannot execute service_user_wallet_limit (privileged-only)',
  $$select public.service_user_wallet_limit('22222222-2222-2222-2222-222222222222'::uuid)$$,
  '42501');

-- No authenticated identity => no disclosure at all (not even your own).
select test.as_authenticated_without_claims();
select test.assert_role_authenticated();
select test.expect_eq('H1g', 'Authenticated with no claims gets NULL, not the free default',
  'select coalesce(public.current_wallet_limit()::text,''<NULL>'')', '<NULL>');
select test.expect_eq('H1h', 'Authenticated with no claims gets NULL from the compat function',
  $$select coalesce(public.user_wallet_limit('22222222-2222-2222-2222-222222222222'::uuid)::text,'<NULL>')$$,
  '<NULL>');

-- ===========================================================================
-- H2 — KF1: grants / SECURITY DEFINER / PUBLIC exposure
-- ===========================================================================
-- Read the catalog directly: PUBLIC must hold no EXECUTE on any of these, and
-- the privileged lookup must not be reachable by anon/authenticated.
-- aclitem is an internal type with no addressable columns, so the check is
-- written against its text rendering. The PUBLIC grantee is rendered as "=X/".
select test.expect_eq('H2a',
  'No function in public is EXECUTE-able by PUBLIC (no "=X/" ACL entry)',
  $$select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and exists (select 1 from unnest(p.proacl) aci
                    where aci::text like '=X%')$$,
  '0');

select test.expect_eq('H2b', 'service_user_wallet_limit is not executable by anon',
  $$select has_function_privilege('anon','public.service_user_wallet_limit(uuid)','EXECUTE')::text$$,
  'false');
select test.expect_eq('H2c', 'service_user_wallet_limit is not executable by authenticated',
  $$select has_function_privilege('authenticated','public.service_user_wallet_limit(uuid)','EXECUTE')::text$$,
  'false');
select test.expect_eq('H2d', 'service_user_wallet_limit IS executable by service_role',
  $$select has_function_privilege('service_role','public.service_user_wallet_limit(uuid)','EXECUTE')::text$$,
  'true');
select test.expect_eq('H2e', 'user_wallet_limit stays executable by authenticated (app depends on it)',
  $$select has_function_privilege('authenticated','public.user_wallet_limit(uuid)','EXECUTE')::text$$,
  'true');
select test.expect_eq('H2f', 'user_wallet_limit is NOT executable by anon',
  $$select has_function_privilege('anon','public.user_wallet_limit(uuid)','EXECUTE')::text$$,
  'false');

-- SECURITY DEFINER functions must PIN search_path (no caller-influenced lookup).
--
-- UPDATED for migration 0005: the property is "search_path is explicitly set",
-- not "it equals public". 0005 tightened wallet_activity_set_owner() to
-- pg_catalog with fully qualified references, which is a STRICTER setting.
-- Asserting a literal 'public' would have failed a correct hardening change.
select test.expect_eq('H2g',
  'All SECURITY DEFINER functions in public pin an explicit search_path',
  $$select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
       and not exists (
         select 1 from unnest(coalesce(p.proconfig, array[]::text[])) c
          where c like 'search_path=%'
       )$$,
  '0');
-- And the tightened setting specifically: the trigger must NOT fall back to a
-- writable schema such as public.
select test.expect_eq('H2g2',
  'Owner trigger pins search_path to pg_catalog only (0005)',
  $$select coalesce(array_to_string(p.proconfig, ','), '<unset>')
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'wallet_activity_set_owner'$$,
  'search_path=pg_catalog');
select test.expect_eq('H2h', 'Limit lookup and owner trigger are still SECURITY DEFINER',
  $$select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
       and p.proname in ('user_wallet_limit','current_wallet_limit',
                         'service_user_wallet_limit','wallet_activity_set_owner')$$,
  '4');

-- ===========================================================================
-- H3 — KF2: identity/ownership forgery
-- ===========================================================================
-- ORDERING (verified against this server, not assumed): a BEFORE ROW trigger on
-- INSERT runs BEFORE the RLS WITH CHECK. A rejected write therefore surfaces the
-- TRIGGER's error (P0003 WALLET_NOT_OWNED, CONTEXT shows
-- wallet_activity_set_owner) rather than the policy's 42501. Receiving P0003
-- here is the evidence that the KF2 guard is now actively enforcing.
select test.as_authenticated_without_claims();
select test.assert_role_authenticated();
select test.expect_denied('H3a',
  'No-identity authenticated INSERT is rejected by the owner trigger (P0003)',
  $$insert into public.wallet_activity (wallet_id, user_id, address, signature, status)
    values ('aaaaaaaa-0000-0000-0000-00000000000a',
            '11111111-1111-1111-1111-111111111111',
            test.addr(1), repeat('Q', 64), 'success')$$,
  'P0003');

-- Nothing was written.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_eq('H3b', 'H3a left no row behind',
  $$select count(*)::text from public.wallet_activity where signature = repeat('Q', 64)$$,
  '0');

-- A forging user_id=B while targeting B's wallet is still refused end-to-end.
select test.expect_denied('H3c', 'A cannot insert into B''s wallet even with forged user_id',
  $$insert into public.wallet_activity (wallet_id, user_id, address, signature, status)
    values ('bbbbbbbb-0000-0000-0000-00000000000b',
            '22222222-2222-2222-2222-222222222222',
            test.addr(2), repeat('R', 64), 'success')$$,
  'P0003');
select test.expect_eq('H3d', 'H3c left no row behind',
  $$select count(*)::text from public.wallet_activity where signature = repeat('R', 64)$$,
  '0');

-- And the reverse: targeting B's wallet while claiming A.
select test.expect_denied('H3e', 'A cannot claim ownership of B''s wallet via user_id',
  $$insert into public.wallet_activity (wallet_id, user_id, address, signature, status)
    values ('bbbbbbbb-0000-0000-0000-00000000000b',
            '11111111-1111-1111-1111-111111111111',
            test.addr(2), repeat('R', 65), 'success')$$,
  'P0003');

-- A CAN still write to their own wallet, and the stored user_id is derived from
-- the wallet rather than trusted (forged value is overwritten).
insert into public.wallet_activity (wallet_id, user_id, address, signature, status)
values ('aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
        '22222222-2222-2222-2222-222222222222'::uuid,   -- FORGED, must be ignored
        test.addr(1), repeat('F', 64), 'success');
select test.expect_eq('H3f', 'Own-wallet insert succeeds and forged user_id is overwritten with A',
  $$select user_id::text from public.wallet_activity where signature = repeat('F', 64)$$,
  '11111111-1111-1111-1111-111111111111');

-- B's data is untouched by any of the above.
select test.as_user('22222222-2222-2222-2222-222222222222');
select test.assert_role_authenticated();
select test.expect_eq('H3g', 'B''s activity is still exactly the seeded row',
  'select count(*)::text from public.wallet_activity', '1');
select test.expect_eq('H3h', 'B''s wallet label unchanged',
  $$select label from public.tracked_wallets where id = 'bbbbbbbb-0000-0000-0000-00000000000b'$$,
  'B wallet');

-- ---------------------------------------------------------------------------
-- H3i/H3j — the TRIGGER's own authorization, isolated from RLS.
-- A BYPASSRLS scratch role carries an `authenticated` identity, so the policy
-- cannot fire and the BEFORE-trigger is actually reached. This is the direct
-- proof that KF2's guard is no longer inert.
-- ---------------------------------------------------------------------------
-- Re-runnable: if a previous run left the scratch role behind, drop it cleanly.
-- `reset role` first so the session is the direct superuser connection again.
reset role;
do $do$
declare r record;
begin
  if exists (select 1 from pg_roles where rolname = 'rls_kf2_probe') then
    for r in select * from information_schema.role_table_grants
              where grantee = 'rls_kf2_probe' loop
      execute format('revoke all on table %I.%I from rls_kf2_probe', r.table_schema, r.table_name);
    end loop;
    for r in select p.oid::regprocedure as fn from pg_proc p
               join pg_namespace n on n.oid = p.pronamespace
              where n.nspname in ('auth','test','public')
                and has_function_privilege('rls_kf2_probe', p.oid, 'EXECUTE') loop
      execute format('revoke all on function %s from rls_kf2_probe', r.fn);
    end loop;
    revoke usage on schema auth   from rls_kf2_probe;
    revoke usage on schema test   from rls_kf2_probe;
    revoke usage on schema public from rls_kf2_probe;
    drop role rls_kf2_probe;
  end if;
end $do$;
create role rls_kf2_probe nologin bypassrls;
grant select, insert, delete on public.wallet_activity to rls_kf2_probe;
grant usage on schema public to rls_kf2_probe;
grant usage on schema auth to rls_kf2_probe;
grant execute on function auth.uid() to rls_kf2_probe;
grant usage on schema test to rls_kf2_probe;
grant execute on function test.addr(int) to rls_kf2_probe;

-- The scratch role exists only to make the INSERT reach the trigger. The
-- assertion helpers run as `authenticated` (which can write test.results), and
-- the probe context is re-entered inside each executed statement. Because
-- `SET ROLE` works there too, the helper switches to rls_kf2_probe, performs the
-- single INSERT, and switches back before returning.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();

-- No identity: the trigger itself must raise P0003 (not be skipped).
select test.expect_denied('H3i',
  'TRIGGER (RLS bypassed) rejects a no-identity INSERT with WALLET_NOT_OWNED',
  $$do $do$
    begin
      perform set_config('request.jwt.claim.sub', '', false);
      perform set_config('request.jwt.claims', '', false);
      perform set_config('role', 'rls_kf2_probe', false);
      -- If this INSERT succeeds, no error is raised and expect_denied records
      -- a FAILURE - which is exactly the desired signal.
      insert into public.wallet_activity (wallet_id, user_id, address, signature, status)
      values ('aaaaaaaa-0000-0000-0000-00000000000a',
              '11111111-1111-1111-1111-111111111111',
              test.addr(1), repeat('6', 64), 'success');
    end
  $do$;$$,
  'P0003');

-- A real identity that is NOT the owner: trigger must also raise P0003.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.expect_denied('H3j',
  'TRIGGER (RLS bypassed) rejects a non-owner write with WALLET_NOT_OWNED',
  $$do $do$
    begin
      perform set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
      perform set_config('role', 'rls_kf2_probe', false);
      insert into public.wallet_activity (wallet_id, user_id, address, signature, status)
      values ('aaaaaaaa-0000-0000-0000-00000000000a',
              '11111111-1111-1111-1111-111111111111',
              test.addr(1), repeat('7', 64), 'success');
    end
  $do$;$$,
  'P0003');
select test.expect_eq('H3k', 'H3i/H3j wrote nothing',
  $$select count(*)::text from public.wallet_activity
     where signature in (repeat('6', 64), repeat('7', 64))$$, '0');

-- Teardown of the scratch role.
reset role;
do $do$
declare r record;
begin
  for r in select * from information_schema.role_table_grants
            where grantee = 'rls_kf2_probe' loop
    execute format('revoke all on table %I.%I from rls_kf2_probe', r.table_schema, r.table_name);
  end loop;
  revoke all on function test.addr(int) from rls_kf2_probe;
  revoke all on function auth.uid() from rls_kf2_probe;
  revoke usage on schema auth from rls_kf2_probe;
  revoke usage on schema test from rls_kf2_probe;
  revoke usage on schema public from rls_kf2_probe;
  drop role rls_kf2_probe;
end $do$;
select test.reset_context();

-- ===========================================================================
-- H4 — legitimate own-user operations and limit enforcement still work
-- ===========================================================================
select test.as_user('33333333-3333-3333-3333-333333333333');
select test.assert_role_authenticated();
select test.expect_eq('H4a', 'C still sees their own 3 wallets', 
  'select count(*)::text from public.tracked_wallets', '3');
select test.expect_eq('H4b', 'C''s own limit is still 3 (enforcement callee changed, not the rule)',
  'select public.current_wallet_limit()::text', '3');

-- Limit enforcement must still fire at 3 (P0001 from the trigger, which now
-- calls service_user_wallet_limit instead of user_wallet_limit).
select test.expect_denied('H4c', '4th wallet for C is still rejected at the free limit (P0001)',
  $$insert into public.tracked_wallets (user_id, address)
    values ('33333333-3333-3333-3333-333333333333', test.addr(15))$$,
  'P0001');
select test.expect_eq('H4d', 'Rejected insert left C at 3 wallets',
  'select count(*)::text from public.tracked_wallets', '3');

-- A legitimate own-wallet CRUD path keeps working end to end.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
update public.tracked_wallets set label = 'A renamed' where id = 'aaaaaaaa-0000-0000-0000-00000000000a';
select test.expect_eq('H4e', 'A can still UPDATE their own wallet label',
  $$select label from public.tracked_wallets where id = 'aaaaaaaa-0000-0000-0000-00000000000a'$$,
  'A renamed');

-- A cross-user UPDATE still affects zero rows (RLS unchanged by this migration).
select test.expect_denied('H4f', 'A UPDATE of B''s wallet still affects zero rows',
  $$do $do$
    declare n int;
    begin
      update public.tracked_wallets set label = 'hijacked'
       where user_id = '22222222-2222-2222-2222-222222222222';
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'RLS_FAILURE: modified % row(s)', n using errcode = 'P0003';
      end if;
      raise exception 'EXPECTED_ZERO_ROWS_UPDATED' using errcode = 'P0003';
    end
  $do$;$$,
  'P0003');
select test.expect_eq('H4g', 'A cannot read B''s wallets (RLS unchanged)',
  $$select count(*)::text from public.tracked_wallets
     where user_id = '22222222-2222-2222-2222-222222222222'$$, '0');

-- ===========================================================================
-- H5 — KF2b: the legitimate service_role workflow is preserved
-- ===========================================================================
select test.as_service();
select test.expect_eq('H5a', 'service_role can still execute the privileged limit lookup',
  $$select public.service_user_wallet_limit('22222222-2222-2222-2222-222222222222'::uuid)::text$$,
  '3');

-- Ingest a row for B's wallet exactly as the server-side/cron path would:
-- no JWT identity at all. This MUST succeed.
insert into public.wallet_activity (wallet_id, address, signature, status)
values ('bbbbbbbb-0000-0000-0000-00000000000b'::uuid, test.addr(2), repeat('V', 64), 'success');
select test.expect_eq('H5b', 'service_role INSERT (no JWT) succeeds and derives B as owner',
  $$select user_id::text from public.wallet_activity where signature = repeat('V', 64)$$,
  '22222222-2222-2222-2222-222222222222');

select test.expect_eq('H5c', 'service_role INSERT is visible to B under RLS',
  $$select count(*)::text from public.wallet_activity where signature = repeat('V', 64)$$, '1');

-- Row accounting at this point (verified, not assumed):
--   seed                 = 2  (A's 'A' row, B's 'B' row)
--   H3f own-wallet insert= 1  ('F' row, owned by A)
--   H5b service_role     = 1  ('V' row, owned by B)
--   total                = 4
select test.expect_eq('H5d0', 'Before cleanup: seed(2) + H3f(1) + H5b service_role(1) = 4',
  'select count(*)::text from public.wallet_activity', '4');
delete from public.wallet_activity where signature = repeat('V', 64);
select test.expect_eq('H5d', 'Service-role row removed, leaving seed(2) + H3f(1) = 3',
  'select count(*)::text from public.wallet_activity', '3');
select test.expect_eq('H5d2', 'The V row is gone',
  $$select count(*)::text from public.wallet_activity where signature = repeat('V', 64)$$, '0');

-- The privileged lookup is protected by GRANT, not by a runtime string check:
-- an authenticated session cannot reach it. (The 'role' GUC is only consulted by
-- the trigger to recognize the trusted service-role path; it never elevates a
-- caller's privileges, because it cannot change current_user.)
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_denied('H5e', 'Authenticated cannot execute the service_role-only lookup',
  $$select public.service_user_wallet_limit('22222222-2222-2222-2222-222222222222'::uuid)$$,
  '42501');

-- ...and the KF1 identity logic keys on auth.uid(), not on the role claim: a
-- session whose claims say `role: service_role` but whose sub is A still only
-- ever gets A's own limit for B's id.
select test.as_authenticated_with_claims(
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"service_role"}');
select test.assert_role_authenticated();
select test.expect_eq('H5f', 'A with a forged service_role role claim still cannot read B''s limit',
  $$select coalesce(public.user_wallet_limit('22222222-2222-2222-2222-222222222222'::uuid)::text,'<NULL>')$$,
  '<NULL>');

-- ===========================================================================
-- H6 — anon gains nothing
-- ===========================================================================
select test.as_anon();
select test.assert_role_anon();

-- anon previously could call user_wallet_limit and read any limit (KF1 via
-- PUBLIC EXECUTE). Both entry points must now be PERMISSION-DENIED (42501):
-- these are pure GRANT failures and no trigger is involved.
select test.expect_denied('H6a', 'anon cannot execute user_wallet_limit at all',
  $$select public.user_wallet_limit('22222222-2222-2222-2222-222222222222'::uuid)$$,
  '42501');
select test.expect_denied('H6b', 'anon cannot execute current_wallet_limit',
  'select public.current_wallet_limit()', '42501');
select test.expect_denied('H6c', 'anon cannot execute the privileged lookup',
  $$select public.service_user_wallet_limit('22222222-2222-2222-2222-222222222222'::uuid)$$,
  '42501');

-- RLS still hides everything from anon.
--
-- CERT-10 CORRECTION: these two cases used to call `expect_zero_rows`, which
-- asserts "the query succeeded and returned no rows". That was WRONG for `anon`
-- here: the grants only give SELECT to `authenticated`, so `anon` never even
-- reaches RLS - PostgreSQL rejects the statement with 42501 (insufficient
-- privilege) at the privilege check. The security outcome (anon sees nothing) was
-- always correct; only the expectation was. Verified on PostgreSQL 17.11:
--   information_schema shows no anon grant on either table, and
--   `set role anon; select ... from public.tracked_wallets` -> SQLSTATE 42501.
-- Do NOT "fix" this by granting anon SELECT: denial at the grant layer is the
-- stronger control and is what the product intends.
select test.expect_denied('H6d', 'anon cannot SELECT tracked_wallets (no grant -> 42501)',
  'select * from public.tracked_wallets', '42501');
select test.expect_denied('H6e', 'anon cannot SELECT wallet_activity (no grant -> 42501)',
  'select * from public.wallet_activity', '42501');

-- REGRESSION (CERT-10): pin the exact grant shape so this class of mistake cannot
-- silently return. If someone later grants anon SELECT on either table, this case
-- fails loudly and the H6d/H6e expectations above must be revisited deliberately.
select test.record('H6g', 'anon holds NO select privilege on tracked_wallets or wallet_activity',
  '0 anon grants',
  (select count(*)::text || ' anon grants'
     from information_schema.role_table_grants
    where table_schema = 'public'
      and grantee = 'anon'
      and table_name in ('tracked_wallets', 'wallet_activity')
      and privilege_type = 'SELECT'),
  (select count(*)
     from information_schema.role_table_grants
    where table_schema = 'public'
      and grantee = 'anon'
      and table_name in ('tracked_wallets', 'wallet_activity')
      and privilege_type = 'SELECT') = 0);

select test.expect_denied('H6f', 'anon cannot INSERT wallet_activity (no anon grant -> 42501)',
  $$insert into public.wallet_activity (wallet_id, address, signature)
    values ('aaaaaaaa-0000-0000-0000-00000000000a', test.addr(1), repeat('Z', 64))$$,
  '42501');

-- ===========================================================================
-- H7 — constraints, FK cascade and RLS are unchanged by the hardening
-- ===========================================================================
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_denied('H7a', 'Duplicate (wallet_id, signature) still rejected (23505)',
  $$insert into public.wallet_activity (wallet_id, address, signature, status)
    values ('aaaaaaaa-0000-0000-0000-00000000000a', test.addr(1), repeat('A', 64), 'success')$$,
  '23505');
select test.expect_denied('H7b', 'Invalid status still rejected (23514)',
  $$insert into public.wallet_activity (wallet_id, address, signature, status)
    values ('aaaaaaaa-0000-0000-0000-00000000000a', test.addr(1), repeat('Y', 64), 'bogus')$$,
  '23514');
select test.expect_denied('H7c', 'Too-short signature still rejected (23514)',
  $$insert into public.wallet_activity (wallet_id, address, signature)
    values ('aaaaaaaa-0000-0000-0000-00000000000a', test.addr(1), 'short')$$,
  '23514');
select test.expect_denied('H7d', 'Non-existent wallet still rejected with WALLET_NOT_FOUND (P0002)',
  $$insert into public.wallet_activity (wallet_id, address, signature)
    values (gen_random_uuid(), test.addr(99), repeat('K', 64))$$,
  'P0002');

-- Append-only for users is unchanged (enforcement via RLS: zero rows).
-- CERT-10 (same class): `authenticated` holds only INSERT,SELECT on
-- wallet_activity, so an UPDATE never reaches the append-only RLS policy - it is
-- rejected earlier by the privilege check with 42501. The security outcome
-- (activity is immutable for users) is unchanged; only the expected SQLSTATE was
-- wrong. Verified: role_table_grants shows authenticated={INSERT,SELECT}.
select test.expect_denied('H7e', 'Owner UPDATE of own activity is refused (no UPDATE grant -> 42501)',
  $$do $do$
    declare n int;
    begin
      update public.wallet_activity set status = 'failed'
       where wallet_id = 'aaaaaaaa-0000-0000-0000-00000000000a';
      get diagnostics n = row_count;
      if n <> 0 then
        raise exception 'APPEND_ONLY_FAILURE: owner modified % row(s)', n using errcode = 'P0003';
      end if;
      raise exception 'EXPECTED_ZERO_ROWS_UPDATED' using errcode = 'P0003';
    end
  $do$;$$,
  '42501');

-- FK cascade intact: deleting B's wallet removes exactly B's activity.
select test.as_user('22222222-2222-2222-2222-222222222222');
select test.assert_role_authenticated();
select test.expect_eq('H7f', 'B has 1 activity row before cascade test',
  'select count(*)::text from public.wallet_activity', '1');
delete from public.tracked_wallets where id = 'bbbbbbbb-0000-0000-0000-00000000000b'::uuid;
select test.expect_eq('H7g', 'Deleting B''s wallet still cascades away B''s activity',
  'select count(*)::text from public.wallet_activity', '0');

select test.as_service();
select test.expect_count('H7h', 'Cascade removed only B''s rows; A''s activity survives',
  'public.wallet_activity', $$wallet_id = 'aaaaaaaa-0000-0000-0000-00000000000a'$$, 2);

-- ===========================================================================
-- H8 — service_role TRUST BOUNDARY (migration 0004)
-- ===========================================================================
-- Background: 0003 trusted the `role` GUC. That is caller-settable, and on this
-- image `authenticator` is a MEMBER of `service_role`, so a real non-superuser
-- client could do `set_config('role','service_role')` and write cross-user rows.
-- 0004 re-binds trust to `session_user`, which SET ROLE cannot change.
--
-- H8a-H8c prove the PROPERTY of the trust helper. H8d is the decisive test: it
-- runs in a SEPARATE, REAL, NON-SUPERUSER session (psql -h 127.0.0.1 -U
-- authenticator over TCP, rolsuper = false) and is driven by run_suite.sh,
-- because a superuser session cannot demonstrate what a client can do.

-- The helper must not be callable by client roles at all.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_denied('H8a', 'is_trusted_writer_session is not callable by authenticated',
  'select public.is_trusted_writer_session()', '42501');
select test.as_anon();
select test.assert_role_anon();
select test.expect_denied('H8b', 'is_trusted_writer_session is not callable by anon',
  'select public.is_trusted_writer_session()', '42501');

-- A forged role GUC inside an authenticated session must NOT flip the trigger's
-- decision. This runs as the `authenticated` DB role, so it demonstrates the
-- predicate behaves, but it is NOT by itself proof about a real client --
-- 41_test_service_role_boundary_client.sql / run_client_boundary.sh is the
-- end-to-end, non-superuser evidence.
--
-- IMPORTANT LIMITATION (measured, not assumed):
-- This whole suite runs in a session whose session_user is a SUPERUSER
-- (supabase_admin). Under 0004, a superuser connection is legitimately trusted,
-- so forging the role GUC *from this session* is NOT a meaningful attack
-- simulation: it would be trusted because of session_user, not because of the
-- forged GUC. An assertion here therefore cannot prove the boundary either way.
--
-- What this case DOES establish is the property that matters and is checkable
-- from here: the trust decision ignores the GUC for a non-superuser caller.
-- That is covered by H8d below, which requires a real non-superuser session.
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
select test.expect_eq('H8c',
  'Suite session is a superuser, so GUC forgery here is trusted by session_user (not by the GUC)',
  $$select (select rolsuper from pg_roles where rolname = session_user)::text$$,
  'true');
\echo '*** H8c is NOT evidence about client behaviour; see run_client_boundary.sh (H8d). ***'

-- Legitimate service_role path still works (KF2b preserved by 0004).
select test.as_service();
insert into public.wallet_activity (wallet_id, address, signature, status)
values ('aaaaaaaa-0000-0000-0000-00000000000a', test.addr(1), repeat('G', 64), 'success');
select test.expect_eq('H8e', 'Legitimate service_role INSERT still succeeds',
  $$select count(*)::text from public.wallet_activity where signature = repeat('G', 64)$$, '1');
delete from public.wallet_activity where signature = repeat('G', 64);

-- ---------------------------------------------------------------------------
-- H8f-H8h — migration 0005: the DEFINER trigger must actually be able to CALL
-- its INVOKER helper.
--
-- This is the failure mode that would masquerade as a secure boundary: if the
-- trigger function's owner lacks EXECUTE on is_trusted_writer_session(), EVERY
-- insert fails with 42501 for every caller, and a test that only checks
-- "the cross-user write was rejected" would read that as success.
-- These cases assert the POSITIVE capability explicitly.
-- ---------------------------------------------------------------------------
select test.expect_eq('H8f',
  'Trigger owner holds EXECUTE on the helper it calls (0005)',
  $$select has_function_privilege(
      (select pg_get_userbyid(p.proowner)
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'wallet_activity_set_owner'),
      'public.is_trusted_writer_session()', 'EXECUTE')::text$$,
  'true');

select test.expect_eq('H8g',
  'No untrusted client role holds EXECUTE on the trust helper',
  $$select count(*)::text from (values ('anon'),('authenticated'),('authenticator')) r(rolname)
     where has_function_privilege(r.rolname,'public.is_trusted_writer_session()','EXECUTE')$$,
  '0');

select test.expect_eq('H8g_service',
  'Trusted service_role holds EXECUTE on the trust helper',
  $$select has_function_privilege('service_role','public.is_trusted_writer_session()','EXECUTE')::text$$,
  'true');

select test.expect_eq('H8h',
  'Both trust-boundary functions pin search_path (no implicit resolution)',
  $$select count(*)::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('is_trusted_writer_session','wallet_activity_set_owner')
       and coalesce(p.proconfig, array[]::text[]) @> array['search_path=pg_catalog']$$,
  '2');

-- A legitimate OWNER write must also still succeed (proves the helper call path
-- works for the ordinary caller, not only for service_role).
select test.as_user('11111111-1111-1111-1111-111111111111');
select test.assert_role_authenticated();
insert into public.wallet_activity (wallet_id, user_id, address, signature, status)
values ('aaaaaaaa-0000-0000-0000-00000000000a',
        '11111111-1111-1111-1111-111111111111',
        test.addr(1), repeat('H', 64), 'success');
select test.expect_eq('H8i', 'Legitimate authenticated owner INSERT still succeeds',
  $$select count(*)::text from public.wallet_activity where signature = repeat('H', 64)$$, '1');
-- Clean up as service_role: wallet_activity is append-only for `authenticated`,
-- so a user-context DELETE would silently affect zero rows.
select test.as_service();
delete from public.wallet_activity where signature = repeat('H', 64);
select test.expect_eq('H8j', 'H8i test row cleaned up',
  $$select count(*)::text from public.wallet_activity where signature = repeat('H', 64)$$, '0');

-- ---------------------------------------------------------------------------
-- H8d — REAL non-superuser client test: RECORDED, NOT RE-EXECUTED HERE.
-- run_client_boundary.sh runs 41_test_service_role_boundary_client.sql in a
-- separate `psql -h 127.0.0.1 -U authenticator` connection (rolsuper = f). Its
-- verdict is written to test.env_facts as 'client_boundary_verdict' so the
-- summary reports it honestly. If that step has not been run, the verdict is
-- 'unverified' and this file does NOT claim the boundary is proven.
-- ---------------------------------------------------------------------------
-- H8d records the verdict truthfully. 'unverified' is recorded as a NON-PASSING
-- assertion so an unrun client test can never be mistaken for a green result.
-- Run run_client_boundary.sh first and then this file for a full PASS.
select test.record(
  'H8d',
  'Real non-superuser client boundary verdict (requires run_client_boundary.sh)',
  'PASS',
  coalesce((select value from test.env_facts where key = 'client_boundary_verdict'), 'unverified'),
  coalesce((select value from test.env_facts where key = 'client_boundary_verdict'), 'unverified') = 'PASS',
  coalesce((select value from test.env_facts where key = 'client_boundary_evidence'),
           'runner has not been executed against this database')
);
select case coalesce((select value from test.env_facts where key = 'client_boundary_verdict'), 'unverified')
         when 'PASS' then 'H8d: real non-superuser client WAS blocked (verified end-to-end).'
         when 'FAIL' then 'H8d: *** VULNERABLE *** a real non-superuser client forged service_role.'
         else 'H8d: UNVERIFIED - run supabase/rls-test/run_client_boundary.sh to test end-to-end.'
       end as client_boundary_status;

-- ===========================================================================
-- Evidence + summary (test.summary raises on any failed assertion)
-- ===========================================================================
\echo 'Hardening regression evidence:'
select case_id, description, expectation, observed, passed, detail
from test.results order by id;

select test.summary();

