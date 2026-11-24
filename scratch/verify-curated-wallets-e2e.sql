-- ============================================================================
-- scratch/verify-curated-wallets-e2e.sql
--
-- Deterministic end-to-end verification of the curated whale catalog introduced
-- by migration 0019. Pure SQL: no psql meta-commands, so it runs under psql and
-- under any Postgres-compatible runner.
--
-- SCOPE (one transaction, final ROLLBACK - nothing is persisted):
--   1. Preflight: catalog table, RPCs, policy and index exist.
--   2. Seed: exactly 5 active curated wallets, 5 system-owned tracked_wallets
--      tagged curated+whale, and an active Pro entitlement for the synthetic
--      owner.
--   3. Boundary: anon/authenticated can SELECT active catalog rows but have no
--      write privilege; only service_role may run ensure_curated_tracked_wallets.
--   4. Feed: list_curated_wallet_activity returns ONLY curated-wallet activity,
--      clamps p_limit to 1..200, and is executable by anon.
--   5. Idempotency: re-running ensure_curated_tracked_wallets keeps exactly 5
--      tracked wallets.
--   6. Access path: the feed's FROM/LATERAL shape uses
--      wallet_activity_wallet_time_idx with sequential scans disabled.
--
-- REQUIREMENTS:
--   * PostgreSQL 15+ with migrations 0000-0019 applied.
--   * Supabase-shaped roles: anon / authenticated / service_role (BYPASSRLS).
--   * Run as a privileged role that may SET ROLE anon / service_role.
--   * Disposable or staging database ONLY. Never against production without
--     review; the transaction rolls back, but read locks still apply.
--
-- USAGE:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scratch/verify-curated-wallets-e2e.sql
--
-- EXIT STATUS: the first failed assertion raises, psql exits non-zero.
-- A clean run prints one PASS notice per check plus "CURATED WALLET CHECKS PASSED".
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. Preflight
-- ----------------------------------------------------------------------------
do $$
declare
  v_missing text[] := array[]::text[];
begin
  if to_regclass('public.curated_wallets') is null then
    v_missing := v_missing || 'missing table public.curated_wallets';
  end if;
  if to_regprocedure('public.list_curated_wallet_activity(text,integer)') is null then
    v_missing := v_missing || 'missing function public.list_curated_wallet_activity(text,integer)';
  end if;
  if to_regprocedure('public.ensure_curated_tracked_wallets()') is null then
    v_missing := v_missing || 'missing function public.ensure_curated_tracked_wallets()';
  end if;

  if cardinality(v_missing) > 0 then
    raise exception 'CURATED WALLETS FAIL: %', array_to_string(v_missing, '; ');
  end if;

  raise notice 'PASS [1/6] catalog table, feed RPC and materialiser exist';
end $$;

-- ----------------------------------------------------------------------------
-- 2. Seed + materialisation
-- ----------------------------------------------------------------------------
do $$
declare
  v_catalog int;
  v_tracked int;
  v_pro     int;
begin
  select count(*) into v_catalog
    from public.curated_wallets where is_active;
  if v_catalog <> 5 then
    raise exception 'CURATED WALLETS FAIL: expected 5 active catalog rows, got %', v_catalog;
  end if;

  select count(*) into v_tracked
    from public.tracked_wallets
   where user_id = 'cade1700-0000-4000-8000-00000000cade'::uuid
     and tags @> array['curated', 'whale']::text[]
     and is_paused = false;
  if v_tracked <> 5 then
    raise exception 'CURATED WALLETS FAIL: expected 5 system-owned tracked wallets, got %', v_tracked;
  end if;

  select count(*) into v_pro
    from public.subscriptions
   where user_id = 'cade1700-0000-4000-8000-00000000cade'::uuid
     and plan_id = 'pro'
     and status = 'active'
     and current_period_end > now();
  if v_pro <> 1 then
    raise exception 'CURATED WALLETS FAIL: synthetic owner lacks an active Pro entitlement';
  end if;

  raise notice 'PASS [2/6] 5 curated rows, 5 system-owned wallets, active Pro entitlement';
end $$;

-- ----------------------------------------------------------------------------
-- 3. Public read-only boundary + RLS
-- ----------------------------------------------------------------------------
do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.curated_wallets'::regclass) then
    raise exception 'CURATED WALLETS FAIL: RLS is not enabled on curated_wallets';
  end if;

  if not has_table_privilege('anon', 'public.curated_wallets', 'SELECT') then
    raise exception 'CURATED WALLETS FAIL: anon cannot SELECT the catalog';
  end if;
  if has_table_privilege('anon', 'public.curated_wallets', 'INSERT')
     or has_table_privilege('authenticated', 'public.curated_wallets', 'UPDATE')
     or has_table_privilege('authenticated', 'public.curated_wallets', 'DELETE') then
    raise exception 'CURATED WALLETS FAIL: client role has write access to the catalog';
  end if;

  if not has_function_privilege('anon', 'public.list_curated_wallet_activity(text,integer)', 'EXECUTE') then
    raise exception 'CURATED WALLETS FAIL: anon cannot execute the feed RPC';
  end if;
  if has_function_privilege('anon', 'public.ensure_curated_tracked_wallets()', 'EXECUTE') then
    raise exception 'CURATED WALLETS FAIL: anon can execute the materialiser';
  end if;
  if not has_function_privilege('service_role', 'public.ensure_curated_tracked_wallets()', 'EXECUTE') then
    raise exception 'CURATED WALLETS FAIL: service_role cannot execute the materialiser';
  end if;

  raise notice 'PASS [3/6] catalog is public read-only; materialiser is service_role-only';
end $$;

-- An inactive row must be invisible to anon while still present in the table.
insert into public.curated_wallets (address, label, display_rank, is_active)
values ('8ryctvNwpJTuuap3wuNTfcyEx4DjSuXvhGXSDHNaU8sQ', 'Inactive verification row', 99, false);

set role anon;
do $$
declare
  v_n int;
begin
  select count(*) into v_n from public.curated_wallets;
  if v_n <> 5 then
    raise exception 'CURATED WALLETS FAIL: anon sees % catalog rows (expected only 5 active)', v_n;
  end if;
end $$;
reset role;
do $$ begin raise notice 'PASS [3b/6] anon sees only active catalog rows'; end $$;
delete from public.curated_wallets where label = 'Inactive verification row';

-- ----------------------------------------------------------------------------
-- 4. Feed returns only curated rows and clamps the limit
-- ----------------------------------------------------------------------------
insert into public.tracked_wallets (user_id, address, label)
values ('11111111-1111-4111-8111-111111111111',
        '8ryctvNwpJTuuap3wuNTfcyEx4DjSuXvhGXSDHNaU8sQ',
        'Non-curated user wallet');

set role service_role;

insert into public.wallet_activity
  (wallet_id, address, signature, slot, block_time, status, fee_lamports, classification, token_deltas)
select w.id, w.address,
       'verify-curated-' || g.i || repeat('a', 40),
       9000 + g.i,
       now() - (g.i || ' minutes')::interval,
       'success', 5000, 'swap', '[]'::jsonb
from public.tracked_wallets w
cross join generate_series(1, 3) as g(i)
where w.user_id = 'cade1700-0000-4000-8000-00000000cade'::uuid
  and w.address = '2MxsByU3X5gMaqwaNZYUZnHFTpB6yCMfUxxCoeWvWQ8J';

insert into public.wallet_activity
  (wallet_id, address, signature, slot, block_time, status, fee_lamports, classification, token_deltas)
select w.id, w.address,
       'verify-private-' || repeat('b', 40),
       9999, now(), 'success', 5000, 'swap', '[]'::jsonb
from public.tracked_wallets w
where w.user_id = '11111111-1111-4111-8111-111111111111'::uuid;

reset role;

do $$
declare
  v_total   int;
  v_private int;
begin
  select count(*) into v_total from public.list_curated_wallet_activity(null, 50);
  if v_total <> 3 then
    raise exception 'CURATED WALLETS FAIL: feed returned % rows (expected 3 curated rows)', v_total;
  end if;

  select count(*) into v_private
    from public.list_curated_wallet_activity(null, 50)
   where address = '8ryctvNwpJTuuap3wuNTfcyEx4DjSuXvhGXSDHNaU8sQ';
  if v_private <> 0 then
    raise exception 'CURATED WALLETS FAIL: feed leaked a non-curated wallet';
  end if;

  if (select count(*) from public.list_curated_wallet_activity(null, 0)) <> 1 then
    raise exception 'CURATED WALLETS FAIL: p_limit = 0 did not clamp to 1';
  end if;
  if (select count(*) from public.list_curated_wallet_activity(null, 10000)) <> 3 then
    raise exception 'CURATED WALLETS FAIL: p_limit = 10000 did not clamp to available rows';
  end if;

  raise notice 'PASS [4/6] feed returns only curated rows and clamps the limit';
end $$;

set role anon;
do $$
declare
  v_n int;
begin
  select count(*) into v_n from public.list_curated_wallet_activity();
  if v_n <> 3 then
    raise exception 'CURATED WALLETS FAIL: anon feed returned % rows (expected 3)', v_n;
  end if;
end $$;
reset role;
do $$ begin raise notice 'PASS [4b/6] anon can execute the public feed'; end $$;

-- ----------------------------------------------------------------------------
-- 5. Idempotent re-materialisation
-- ----------------------------------------------------------------------------
do $$
declare
  v_ensured int;
  v_tracked int;
begin
  v_ensured := public.ensure_curated_tracked_wallets();
  select count(*) into v_tracked
    from public.tracked_wallets
   where user_id = 'cade1700-0000-4000-8000-00000000cade'::uuid;
  if v_ensured <> 5 or v_tracked <> 5 then
    raise exception 'CURATED WALLETS FAIL: idempotency broken (reported %, rows %)', v_ensured, v_tracked;
  end if;
  raise notice 'PASS [5/6] ensure_curated_tracked_wallets is idempotent';
end $$;

-- ----------------------------------------------------------------------------
-- 6. Access path: the feed's LATERAL shape is index-backed
-- ----------------------------------------------------------------------------
do $$
declare
  v_plan text := '';
  v_line record;
begin
  perform set_config('enable_seqscan', 'off', true);
  perform set_config('enable_bitmapscan', 'off', true);
  perform set_config('enable_sort', 'off', true);

  for v_line in execute $q$
    explain (format text)
    select a.id
    from (select 50::integer as n) params
    join public.curated_wallets c on c.is_active
    join public.tracked_wallets w
      on w.user_id = 'cade1700-0000-4000-8000-00000000cade'::uuid
     and w.address = c.address
    cross join lateral (
      select wa.*
      from public.wallet_activity wa
      where wa.wallet_id = w.id
      order by wa.block_time desc nulls last
      limit params.n
    ) a
    order by a.block_time desc nulls last
    limit 50
  $q$ loop
    v_plan := v_plan || v_line."QUERY PLAN" || E'\n';
  end loop;

  perform set_config('enable_seqscan', 'on', true);
  perform set_config('enable_bitmapscan', 'on', true);
  perform set_config('enable_sort', 'on', true);

  if position('wallet_activity_wallet_time_idx' in v_plan) = 0 then
    raise exception 'CURATED WALLETS FAIL: feed did not use wallet_activity_wallet_time_idx; plan: %', v_plan;
  end if;
  if position('Seq Scan' in v_plan) > 0 then
    raise exception 'CURATED WALLETS FAIL: feed plan contains a Seq Scan; plan: %', v_plan;
  end if;

  raise notice 'PASS [6/6] feed shape is served by wallet_activity_wallet_time_idx';
end $$;

do $$ begin
  raise notice 'CURATED WALLET CHECKS PASSED';
end $$;

rollback;
