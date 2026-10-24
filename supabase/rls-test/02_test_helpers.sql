-- ===========================================================================
-- 02_test_helpers.sql — auth contexts, role guards, assertion primitives
-- ===========================================================================
-- Design principles:
--
-- 1. ROLE/CLAIM PERSISTENCE (review finding CB-2)
--    set_config(name, value, is_local => true) applies only for the current
--    TRANSACTION. psql sends each statement as its own implicit transaction, so
--    is_local=true reverts IMMEDIATELY and the next statement would run as the
--    session role (a superuser) — silently bypassing RLS entirely.
--    Therefore every context helper below uses is_local => FALSE (session scope)
--    and an explicit reset is available. We do NOT wrap the suite in one
--    transaction, because fixtures and the intentional cascade/delete tests
--    require their effects to persist.
--
-- 2. EFFECTIVE ROLE IS ASSERTED BEFORE EVERY RLS ASSERTION (CB-2)
--    test.assert_role_authenticated() / assert_role_anon() fail loudly if the
--    session is a superuser or the table owner, which would invalidate results.
--
-- 3. EXPECTED DENIAL MUST BE SPECIFIC (CB-3)
--    test.expect_denied() takes an expected SQLSTATE and only passes on an exact
--    match. A different SQLSTATE is a FAILED assertion with diagnostics.

create schema if not exists test;

-- The tests impersonate `authenticated` / `anon` via set_config('role', ...).
-- A session running as those roles still needs to CALL the helper functions, so
-- the schema and its functions must be reachable by them. Without this the very
-- first `select test.assert_role_authenticated()` fails with
--   ERROR: permission denied for schema test
--
-- This grants EXECUTE on the test harness only. It does not widen access to any
-- application table; the schema holds assertions and bookkeeping exclusively.
grant usage on schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;
alter default privileges in schema test
  grant execute on functions to anon, authenticated, service_role;

create table if not exists test.results (
  id          serial primary key,
  case_id     text not null,
  description text not null,
  expectation text not null,
  observed    text not null,
  passed      boolean not null,
  detail      text
);

-- Extra column for known-finding outcomes (H-2): 'reproduced' | 'not_reproduced'
-- | 'errored'. Kept separate from `passed` so a reproduced vulnerability is
-- never reported as an ordinary passing security control.
create table if not exists test.known_findings (
  id         serial primary key,
  case_id    text not null,
  title      text not null,
  outcome    text not null,
  evidence   text,
  constraint test_known_findings_outcome_check
    check (outcome in ('reproduced', 'not_reproduced', 'errored'))
);

-- The shim/real distinction required by H-1.
create table if not exists test.env_facts (
  key   text primary key,
  value text not null
);

create or replace function test.reset() returns void
language plpgsql as $$
begin
  truncate test.results restart identity;
  truncate test.known_findings restart identity;
end $$;

create or replace function test.record(
  _case text, _desc text, _expected text, _observed text, _passed boolean, _detail text default null
) returns void
language plpgsql as $$
begin
  insert into test.results (case_id, description, expectation, observed, passed, detail)
  values (_case, _desc, _expected, _observed, _passed, _detail);
end $$;

create or replace function test.record_known_finding(
  _case text, _title text, _outcome text, _evidence text default null
) returns void
language plpgsql as $$
begin
  if _outcome not in ('reproduced','not_reproduced','errored') then
    raise exception 'invalid known-finding outcome: %', _outcome;
  end if;
  insert into test.known_findings (case_id, title, outcome, evidence)
  values (_case, _title, _outcome, _evidence);
end $$;

-- ===========================================================================
-- Auth contexts — SESSION-SCOPED (is_local => false). See CB-2 note above.
-- ===========================================================================

-- Clears any inherited identity. Called at the start of every file and before
-- each context switch so nothing leaks between tests.
--
-- CRITICAL (verified from the pinned image):
--   The image's own auth.uid() is defined as
--       select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
--   i.e. it reads the SINGULAR GUC 'request.jwt.claim.sub' as a bare string.
--   PostgREST (and many Supabase docs) use the PLURAL 'request.jwt.claims' as a
--   JSON document. These are DIFFERENT settings.
--
--   An earlier revision set only the plural form, which would have made the
--   image's real auth.uid() return NULL for every test and failed the whole
--   suite spuriously. We therefore set BOTH:
--     * request.jwt.claim.sub / .role  -> read by this image's auth.uid()/auth.role()
--     * request.jwt.claims             -> JSON form, for portability/compat
create or replace function test.reset_context() returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claim.role', '', false);
  perform set_config('request.jwt.claim.email', '', false);
  perform set_config('request.jwt.claims', '', false);
  -- RESET ROLE returns to the session's original role (the superuser that
  -- connected). Avoids hardcoding a role name that may not exist (M-2).
  -- NOTE: bare `RESET ROLE` is a utility statement that PL/pgSQL cannot parse
  -- directly, so it must go through EXECUTE.
  execute 'reset role';
end $$;

create or replace function test.as_user(_sub uuid) returns void
language plpgsql as $$
begin
  perform test.reset_context();
  -- Singular GUCs: what this image's auth.uid()/auth.role() actually read.
  perform set_config('request.jwt.claim.sub', _sub::text, false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  -- Plural JSON form, kept for compatibility with PostgREST-style helpers.
  perform set_config('request.jwt.claims',
    json_build_object('sub', _sub::text, 'role', 'authenticated')::text, false);
  perform set_config('role', 'authenticated', false);
end $$;

-- Authenticated role but NO jwt claims at all. This is the decisive probe:
-- at 0001:84 the trigger's ownership guard is SKIPPED when auth.uid() is NULL,
-- so safety must then come from the RLS policy alone.
create or replace function test.as_authenticated_without_claims() returns void
language plpgsql as $$
begin
  perform test.reset_context();
  perform set_config('request.jwt.claims', '', false);
  perform set_config('role', 'authenticated', false);
end $$;

-- Authenticated with arbitrary raw claims text (H-1 edge cases).
--
-- The image's auth.uid() reads the SINGULAR 'request.jwt.claim.sub'. This helper
-- therefore parses the supplied JSON and mirrors 'sub' into the singular GUC, so
-- the edge cases genuinely exercise the image's real function rather than the
-- unused plural form. A non-JSON or absent 'sub' leaves it empty, which is
-- exactly the NULL-uid behaviour we want to observe.
create or replace function test.as_authenticated_with_claims(_claims text) returns void
language plpgsql as $$
declare parsed_sub text;
begin
  perform test.reset_context();
  perform set_config('request.jwt.claims', _claims, false);

  -- Best-effort parse. If _claims is not valid JSON, or has no 'sub', the
  -- singular GUC stays empty and auth.uid() should return NULL.
  begin
    parsed_sub := (_claims::json) ->> 'sub';
  exception when others then
    parsed_sub := null;
  end;

  if parsed_sub is not null then
    perform set_config('request.jwt.claim.sub', parsed_sub, false);
    perform set_config('request.jwt.claim.role', 'authenticated', false);
  end if;

  perform set_config('role', 'authenticated', false);
end $$;

create or replace function test.as_anon() returns void
language plpgsql as $$
begin
  perform test.reset_context();
  perform set_config('request.jwt.claims', '', false);
  perform set_config('role', 'anon', false);
end $$;

-- service_role: bypasses RLS. Used ONLY for fixture setup and privileged
-- verification, never as evidence that RLS works.
create or replace function test.as_service() returns void
language plpgsql as $$
begin
  perform test.reset_context();
  perform set_config('request.jwt.claims', '', false);
  perform set_config('role', 'service_role', false);
end $$;

-- ===========================================================================
-- Role guards (CB-2). These FAIL LOUDLY (raise) rather than merely recording,
-- because a wrong effective role makes every subsequent assertion meaningless.
-- ===========================================================================

create or replace function test.current_role() returns text
language sql stable as $$ select current_user $$;

create or replace function test.assert_role(_expected text) returns void
language plpgsql as $$
declare actual text;
begin
  actual := current_user;
  if actual is distinct from _expected then
    raise exception
      'ROLE GUARD FAILED: expected effective role "%" but session is "%". '
      'An RLS assertion would be invalid (a superuser/owner bypasses RLS).',
      _expected, actual
      using errcode = 'P0004';
  end if;
end $$;

create or replace function test.assert_role_authenticated() returns void
language plpgsql as $$ begin perform test.assert_role('authenticated'); end $$;

create or replace function test.assert_role_anon() returns void
language plpgsql as $$ begin perform test.assert_role('anon'); end $$;

-- Confirms the session is NOT a superuser, which is what makes RLS meaningful.
create or replace function test.assert_not_superuser() returns void
language plpgsql as $$
declare is_su boolean;
begin
  select rolsuper into is_su from pg_roles where rolname = current_user;
  if coalesce(is_su, false) then
    raise exception 'ROLE GUARD FAILED: % is a SUPERUSER; RLS is bypassed and this run proves nothing.',
      current_user using errcode = 'P0004';
  end if;
end $$;


-- ===========================================================================
-- Fixture address generator (validated against 0000:49)
-- ===========================================================================
-- 0000:49 enforces:  address ~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$'
-- 40 chars from a 58-char base58 alphabet (no 0/O/I/l) + 4 digits from
-- '1'..'9' = exactly 44 chars. Never emits a base58-forbidden character.
create or replace function test.addr(_n int) returns text
language sql immutable as $$
  with d(i) as (values (0),(1),(2),(3),(4),(5),(6),(7),(8),(9))
  select substr(
           'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz123456789',
           (_n % 58) + 1,
           40
         )
         || coalesce((
              select string_agg(
                       substr('123456789', (((_n / (9 ^ d.i))::int % 9) + 1), 1),
                       '' order by d.i desc
                     )
              from d where d.i < 4
            ), '1111')
$$;

create or replace function test.assert_addr_valid() returns void
language plpgsql as $$
declare bad int; sample text;
begin
  select count(*) into bad from (values (1),(2),(11),(12),(13),(14),(99),(1000)) v(n)
   where test.addr(n) !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$';
  sample := test.addr(1);
  if bad > 0 then
    raise exception 'HELPER ERROR: test.addr produced % invalid address(es)', bad;
  end if;
  raise notice 'test.addr() validated: length=44, matches 0000:49 (e.g. %)', sample;
end $$;

-- ===========================================================================
-- Assertion primitives
-- ===========================================================================

-- Asserts a statement is BLOCKED with an EXACT expected SQLSTATE (CB-3).
--
-- Unlike the previous version, an error whose SQLSTATE differs from
-- _expect_sqlstate is recorded as FAILED, not passed. This prevents a test
-- from "passing" because of an unrelated error (e.g. a typo raising
-- undefined_column, or a NOT NULL violation).
--
-- _expect_sqlstate is the 5-char code, e.g. '42501' (insufficient_privilege),
-- '23505' (unique_violation), '23514' (check_violation), 'P0003'.
create or replace function test.expect_denied(
  _case text, _desc text, _sql text, _expect_sqlstate text
) returns void
language plpgsql as $$
declare err_state text; err_msg text;
begin
  begin
    execute _sql;
    -- Reaching here means the statement SUCCEEDED when it should have failed.
    perform test.record(_case, _desc, 'SQLSTATE ' || _expect_sqlstate,
      'STATEMENT SUCCEEDED', false,
      'Security failure: operation was permitted when it should have been blocked.');
  exception
    when others then
      err_state := SQLSTATE;
      err_msg := SQLERRM;
      if err_state = _expect_sqlstate then
        perform test.record(_case, _desc, 'SQLSTATE ' || _expect_sqlstate,
          'SQLSTATE ' || err_state, true, err_msg);
      else
        -- Wrong failure reason: this is a FAILED assertion, not a pass.
        perform test.record(_case, _desc, 'SQLSTATE ' || _expect_sqlstate,
          'SQLSTATE ' || err_state, false,
          'Wrong SQLSTATE. Expected ' || _expect_sqlstate || ' but got ' || err_state
          || ': ' || err_msg);
      end if;
  end;
end $$;

-- Asserts a statement returns ZERO rows (RLS filtering, not an error).
create or replace function test.expect_zero_rows(
  _case text, _desc text, _sql text
) returns void
language plpgsql as $$
declare n bigint;
begin
  execute 'select count(*) from (' || _sql || ') t' into n;
  perform test.record(_case, _desc, 'ZERO ROWS', n || ' row(s)', n = 0,
    case when n = 0 then null
         else 'Security failure: rows were visible across the ownership boundary.' end);
end $$;

-- ===========================================================================
-- Preflight (M-1, CB-2): fail EARLY if roles or privileges are wrong.
-- Run this once per session before any test file.
-- ===========================================================================
create or replace function test.preflight() returns void
language plpgsql as $$
declare missing text; is_su boolean; hostname_txt text;
begin
  -- Required roles. If absent, every policy/grant referencing them is invalid.
  select string_agg(r.expected, ', ') into missing
    from (values ('anon'), ('authenticated'), ('service_role')) r(expected)
   where not exists (select 1 from pg_roles p where p.rolname = r.expected);
  if missing is not null then
    raise exception 'PREFLIGHT FAILED: required role(s) missing: %. Run 00_prereq_check.sql and 01_auth_shim.sql if needed.', missing
      using errcode = 'P0005';
  end if;

  -- auth.uid() must exist or no policy can be evaluated.
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'auth' and p.proname = 'uid'
  ) then
    raise exception 'PREFLIGHT FAILED: auth.uid() does not exist. Run 00_prereq_check.sql, then 01_auth_shim.sql if the verdict said ABSENT.'
      using errcode = 'P0005';
  end if;

  -- gen_random_uuid() is used by 0000:36 and 0001:14.
  if not exists (select 1 from pg_proc where proname = 'gen_random_uuid') then
    raise exception 'PREFLIGHT FAILED: gen_random_uuid() missing.' using errcode = 'P0005';
  end if;

  -- Record facts for the summary, including whether auth.uid() is the platform's
  -- own implementation or a shim. 01_auth_shim.sql sets 'shim'; we default to
  -- 'present' only when the function exists and was not marked as a shim.
  select rolsuper into is_su from pg_roles where rolname = current_user;
  insert into test.env_facts (key, value) values
    ('connected_as', current_user),
    ('connected_as_superuser', coalesce(is_su, false)::text),
    ('server_version', current_setting('server_version'))
  on conflict (key) do update set value = excluded.value;

  -- Only set auth_uid_source if the shim did not already label it.
  if not exists (select 1 from test.env_facts where key = 'auth_uid_source') then
    insert into test.env_facts (key, value) values ('auth_uid_source', 'present')
    on conflict (key) do update set value = excluded.value;
  end if;

  raise notice 'PREFLIGHT OK: roles present, auth.uid() available, connected as % (superuser=%)',
    current_user, coalesce(is_su, false);
end $$;

-- ===========================================================================
-- Per-file entry point. Makes every test file independently runnable and
-- idempotent (H-4, M-2): resets results, resets the auth context, and
-- re-seeds fixtures from a clean slate.
-- ===========================================================================
create or replace function test.begin_file(_name text) returns void
language plpgsql as $$
begin
  perform test.reset();
  perform test.reset_context();
  perform test.seed_fixtures();
  raise notice '=== running % ===', _name;
end $$;

-- ===========================================================================
-- Fixture seeding — moved here from 03_fixtures.sql so every test file can
-- guarantee a known starting state (H-4, M-2). Runs with elevated privileges,
-- then restores the session context.
-- ===========================================================================
create or replace function test.seed_fixtures() returns void
language plpgsql as $$
begin
  -- Must run privileged: RLS would block cross-user setup otherwise.
  -- RESET ROLE is a utility statement; PL/pgSQL requires EXECUTE.
  execute 'reset role';

  -- Validate the address generator before using it.
  perform test.assert_addr_valid();

  -- Deterministic clean slate. CASCADE also clears wallet_activity via the FK.
  truncate table public.wallet_activity, public.tracked_wallets, public.subscriptions
    restart identity cascade;

  -- User A: 1 wallet, 1 activity.
  insert into public.tracked_wallets (id, user_id, address, label)
  values ('aaaaaaaa-0000-0000-0000-00000000000a'::uuid,
          '11111111-1111-1111-1111-111111111111'::uuid, test.addr(1), 'A wallet');
  insert into public.wallet_activity (wallet_id, address, signature, status, fee_lamports)
  values ('aaaaaaaa-0000-0000-0000-00000000000a'::uuid, test.addr(1),
          repeat('A', 64), 'success', 5000);

  -- User B: 1 wallet, 1 activity, and a subscription row so T13 hides something.
  insert into public.tracked_wallets (id, user_id, address, label)
  values ('bbbbbbbb-0000-0000-0000-00000000000b'::uuid,
          '22222222-2222-2222-2222-222222222222'::uuid, test.addr(2), 'B wallet');
  insert into public.wallet_activity (wallet_id, address, signature, status, fee_lamports)
  values ('bbbbbbbb-0000-0000-0000-00000000000b'::uuid, test.addr(2),
          repeat('B', 64), 'success', 6000);
  insert into public.subscriptions (user_id, plan_id, status)
  values ('22222222-2222-2222-2222-222222222222'::uuid, 'free', 'active')
  on conflict (user_id) do nothing;

  -- User C: 3 wallets, which is exactly the 'free' plan limit (0000:17).
  insert into public.tracked_wallets (id, user_id, address, label) values
    ('cccccccc-0000-0000-0000-000000000001'::uuid, '33333333-3333-3333-3333-333333333333', test.addr(11), 'C1'),
    ('cccccccc-0000-0000-0000-000000000002'::uuid, '33333333-3333-3333-3333-333333333333', test.addr(12), 'C2'),
    ('cccccccc-0000-0000-0000-000000000003'::uuid, '33333333-3333-3333-3333-333333333333', test.addr(13), 'C3');

  -- Restore a neutral context; callers set their own identity afterwards.
  perform test.reset_context();
end $$;

-- ===========================================================================
-- Report a known finding truthfully (H-2).
-- A reproduced vulnerability is NEVER an ordinary pass. It is recorded in
-- test.known_findings with outcome 'reproduced' and printed in its own section.
-- ===========================================================================
create or replace function test.report_known_finding(
  _case text, _title text, _probe_sql text, _vulnerable_when text
) returns void
language plpgsql as $$
declare v text;
begin
  begin
    execute _probe_sql into v;
    if v = _vulnerable_when then
      perform test.record_known_finding(_case, _title, 'reproduced',
        'probe returned ' || coalesce(v,'<null>') || ' (vulnerable value)');
    else
      perform test.record_known_finding(_case, _title, 'not_reproduced',
        'probe returned ' || coalesce(v,'<null>') || ', expected vulnerable value ' || _vulnerable_when);
    end if;
  exception when others then
    perform test.record_known_finding(_case, _title, 'errored', SQLSTATE || ': ' || SQLERRM);
  end;
end $$;

-- ===========================================================================
-- Summary (H-2). Separates three distinct things:
--   * passed security controls
--   * FAILED assertions (raise -> non-zero exit)
--   * REPRODUCED known findings, which are NOT passes
-- ===========================================================================
create or replace function test.summary() returns void
language plpgsql as $$
declare
  total int; passed int; failed int;
  kf_total int; kf_reproduced int; kf_other int;
  uid_source text;
begin
  -- Columns MUST be table-qualified: the local variables `passed`/`failed`
  -- collide with test.results.passed and PL/pgSQL rejects the bare name
  -- ("column reference \"passed\" is ambiguous").
  select count(*),
         count(*) filter (where r.passed),
         count(*) filter (where not r.passed)
    into total, passed, failed from test.results r;

  select count(*),
         count(*) filter (where outcome = 'reproduced'),
         count(*) filter (where outcome <> 'reproduced')
    into kf_total, kf_reproduced, kf_other from test.known_findings;

  select value into uid_source from test.env_facts where key = 'auth_uid_source';

  raise notice '';
  raise notice '=========================================================';
  raise notice ' CADELYT RLS TEST SUMMARY';
  raise notice ' assertions: total=%  passed=%  failed=%', total, passed, failed;
  raise notice ' known findings: total=%  REPRODUCED=%  other=%', kf_total, kf_reproduced, kf_other;
  raise notice ' auth.uid() source: %', coalesce(uid_source, 'unknown');
  raise notice '=========================================================';

  if kf_total > 0 then
    raise notice '';
    raise notice 'KNOWN FINDINGS (these are NOT security passes):';
    raise notice '%', (
      select string_agg(
        case outcome
          when 'reproduced' then '  [REPRODUCED - VULNERABLE] '
          when 'not_reproduced' then '  [no longer reproduced]   '
          else '  [TEST ERRORED]           '
        end || case_id || ': ' || title || '  -- ' || coalesce(evidence,''),
        E'\n' order by id)
      from test.known_findings);
  end if;

  if uid_source = 'shim' then
    raise notice '';
    raise notice 'NOTE: results were produced against a request.jwt.claims SHIM,';
    raise notice '      not real Supabase auth. Report them as shim-validated only.';
  end if;

  if failed > 0 then
    raise notice '';
    raise notice 'FAILED ASSERTIONS:';
    raise notice '%', (
      select string_agg(case_id || ': ' || description
             || ' | expected ' || expectation || ' | observed ' || observed
             || coalesce(' | ' || detail, ''), E'\n' order by id)
      -- Table-qualified: `passed` is also a local variable, and an unqualified
      -- reference raises "column reference \"passed\" is ambiguous" - which masked
      -- the real failure list behind a confusing error.
      from test.results r where not r.passed);
    raise exception 'RLS TEST SUITE FAILED: % of % assertions did not pass', failed, total;
  end if;

  raise notice '';
  raise notice 'All % assertions passed.', total;
  if kf_reproduced > 0 then
    raise notice '% known finding(s) remain REPRODUCED and require a decision.', kf_reproduced;
  end if;
end $$;

-- Prints the raw result tables for evidence.
create or replace function test.dump_results() returns void
language plpgsql as $$
begin
  raise notice 'results table has % row(s); query test.results and test.known_findings directly for full detail.',
    (select count(*) from test.results);
end $$;

-- Asserts a scalar equality.
create or replace function test.expect_eq(
  _case text, _desc text, _sql text, _expected text
) returns void
language plpgsql as $$
declare v text;
begin
  execute _sql into v;
  perform test.record(_case, _desc, _expected, coalesce(v, '<null>'),
    coalesce(v,'') = _expected, null);
end $$;

-- Asserts a row-count equality via a simple count, avoiding nested-subquery
-- string glue where a direct count is clearer (M-3).
create or replace function test.expect_count(
  _case text, _desc text, _table text, _where text, _expected int
) returns void
language plpgsql as $$
declare n bigint;
begin
  execute format('select count(*) from %s where %s', _table, _where) into n;
  perform test.record(_case, _desc, _expected::text, n::text, n = _expected, null);
end $$;


-- ===========================================================================
-- Final grant sweep.
--
-- The tests run as `authenticated` / `anon`, so every helper must be callable
-- by those roles. Granting up-front only covers functions that already existed
-- at that moment, so we re-grant after all definitions. Without this the suite
-- fails immediately with "permission denied for schema test".
-- ===========================================================================
grant usage on schema test to anon, authenticated, service_role;
grant execute on all functions in schema test to anon, authenticated, service_role;

-- The result tables are read/written only by the helpers (SECURITY INVOKER),
-- so the impersonated roles need table access too.
grant select, insert, update on all tables in schema test to anon, authenticated, service_role;
grant usage, select on all sequences in schema test to anon, authenticated, service_role;

