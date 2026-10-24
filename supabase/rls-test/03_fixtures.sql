-- ===========================================================================
-- 03_fixtures.sql — seed a known starting state
-- ===========================================================================
-- Fixture seeding now lives in test.seed_fixtures() (02_test_helpers.sql) so
-- that every test file can guarantee the same starting state and can be run
-- independently (review findings H-4, M-2).
--
-- This file is a thin, explicit entry point. Each test file calls
-- test.begin_file(), which invokes the same seeding routine, so running this
-- file is optional — but it is useful to confirm fixtures alone.
--
-- NOTE ON PRIVILEGES: seeding must run as a role that bypasses RLS; otherwise
-- user B's rows could not be created while acting as user A. seed_fixtures()
-- starts with RESET ROLE for exactly that reason. No security assertion is
-- drawn from a privileged result.

-- Fail early if roles / auth.uid() are missing (M-1).
select test.preflight();

-- Seed from a clean slate and report what was created.
select test.seed_fixtures();

-- Verify the seeded state using a PRIVILEGED read, so this check does not
-- depend on RLS being correct (which is what the suite is here to test).
reset role;
select
  (select count(*) from public.tracked_wallets)     as wallets_total,
  (select count(*) from public.wallet_activity)     as activity_total,
  (select count(*) from public.subscriptions)       as subscriptions_total,
  (select count(*) from public.tracked_wallets
    where address !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$') as invalid_addresses;

do $$
declare w int; a int; s int; bad int;
begin
  select count(*) into w from public.tracked_wallets;
  select count(*) into a from public.wallet_activity;
  select count(*) into s from public.subscriptions;
  select count(*) into bad from public.tracked_wallets
    where address !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$';

  if w <> 5 then raise exception 'FIXTURE ERROR: expected 5 wallets (A1+B1+C3), found %', w; end if;
  if a <> 2 then raise exception 'FIXTURE ERROR: expected 2 activity rows, found %', a; end if;
  if s <> 1 then raise exception 'FIXTURE ERROR: expected 1 subscription row, found %', s; end if;
  if bad <> 0 then raise exception 'FIXTURE ERROR: % address(es) violate 0000:49', bad; end if;

  raise notice 'Fixtures verified (privileged read): wallets=%, activity=%, subscriptions=%', w, a, s;
end $$;

-- Leave the session in a neutral context.
select test.reset_context();
