-- ============================================================================
-- scratch/verify-migrations-e2e.sql
--
-- Deterministic end-to-end verification of the CADELYT billing + RLS database
-- invariants introduced by migrations 0000, 0006, 0007 and 0008.
--
-- SCOPE (all assertions run in ONE transaction that ends in ROLLBACK):
--   1. Preflight: required tables/functions/trigger/columns exist, and
--      billing + telegram-linking procedures are NOT executable by
--      anon/authenticated (AGENTS.md security invariant).
--   2. First settlement: insert invoice -> billing_apply_invoice_payment
--      -> 'applied', invoice paid, entitlement extended, signature ledgered.
--   3. Repeated settlement of the same invoice/signature -> 'already_applied'
--      with current_period_end UNCHANGED (no double extension).
--   4. Replay: same signature on a second invoice is rejected by the RPC as
--      P0003, and a direct duplicate ledger insert is rejected as 23505.
--   5. Cross-user settlement is rejected inside the transaction as P0001 and
--      writes nothing.
--   6. RLS: an authenticated non-owner sees zero invoice rows, cannot read the
--      signature ledger, cannot write invoices, and cannot execute the
--      settlement RPC (SQLSTATE 42501); anon sees zero invoice rows and is
--      denied settlement execution (42501).
--
-- WHAT THIS SCRIPT IS NOT:
--   A single SQL connection cannot prove concurrent-settlement behaviour.
--   Concurrency (two independent sessions racing one invoice) is covered by
--   scripts/verify-disposable-db.ts (tests G and the outbox claim tests).
--
-- REQUIREMENTS:
--   * PostgreSQL 15+ with migrations 0000-0017 applied (0000, 0006, 0007 and
--     0008 are the ones this script asserts against).
--   * Supabase-shaped environment: roles anon / authenticated / service_role,
--     schema auth with table auth.users and function auth.uid().
--   * Run as a privileged role (postgres / supabase_admin) that may
--     SET ROLE authenticated and anon. On a disposable or staging database
--     ONLY. Never run against production without review.
--
-- USAGE:
--   psql "$DATABASE_URL" -f scratch/verify-migrations-e2e.sql
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scratch/verify-migrations-e2e.sql
--
-- EXIT STATUS:
--   psql returns non-zero at the first failed assertion (ON_ERROR_STOP below).
--   A clean run prints one PASS notice per check and exits 0. Every row this
--   script writes is discarded by the final ROLLBACK.
-- ============================================================================

\set ON_ERROR_STOP on
\pset pager off

BEGIN;

-- ----------------------------------------------------------------------------
-- 0. Preflight: the database must be in the state the migrations promise.
--    This also proves 0006's invoices_touch trigger really resolves to the
--    public.touch_updated_at() function created by 0000.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_failures text[] := ARRAY[]::text[];
  v_fn_billing constant text :=
    'public.billing_apply_invoice_payment(uuid,uuid,text,bigint,timestamptz,integer)';
  v_fn_link constant text := 'public.telegram_consume_and_link(text,text)';
  v_fn_consume constant text := 'public.telegram_consume_link_token(text)';
BEGIN
  IF to_regclass('public.plans') IS NULL THEN
    v_failures := v_failures || 'missing table public.plans (migration 0000)';
  END IF;
  IF to_regclass('public.subscriptions') IS NULL THEN
    v_failures := v_failures || 'missing table public.subscriptions (migration 0000)';
  END IF;
  IF to_regclass('public.invoices') IS NULL THEN
    v_failures := v_failures || 'missing table public.invoices (migration 0006)';
  END IF;
  IF to_regclass('public.billing_payment_signatures') IS NULL THEN
    v_failures := v_failures || 'missing table public.billing_payment_signatures (migration 0007)';
  END IF;

  IF to_regprocedure('public.touch_updated_at()') IS NULL THEN
    v_failures := v_failures || 'missing function public.touch_updated_at() (migration 0000)';
  ELSIF NOT EXISTS (
    SELECT 1
      FROM pg_trigger t
      JOIN pg_proc p ON p.oid = t.tgfoid
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE t.tgrelid = to_regclass('public.invoices')
       AND t.tgname = 'invoices_touch'
       AND NOT t.tgisinternal
       AND n.nspname = 'public'
       AND p.proname = 'touch_updated_at'
  ) THEN
    v_failures := v_failures ||
      'trigger invoices_touch is missing or does not execute public.touch_updated_at()';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'invoices'
       AND column_name = 'settlement_status'
  ) THEN
    v_failures := v_failures || 'missing column public.invoices.settlement_status (migration 0007)';
  END IF;

  IF to_regrole('anon') IS NULL OR to_regrole('authenticated') IS NULL THEN
    v_failures := v_failures || 'roles anon/authenticated are missing (Supabase environment required)';
  END IF;

  -- RLS must actually be enabled; the isolation assertions below depend on it.
  IF NOT EXISTS (
    SELECT 1 FROM pg_class
     WHERE oid = to_regclass('public.invoices')
       AND relrowsecurity
  ) THEN
    v_failures := v_failures || 'RLS is not enabled on public.invoices';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_class
     WHERE oid = to_regclass('public.billing_payment_signatures')
       AND relrowsecurity
  ) THEN
    v_failures := v_failures || 'RLS is not enabled on public.billing_payment_signatures';
  END IF;

  IF to_regprocedure(v_fn_billing) IS NULL THEN
    v_failures := v_failures || 'missing function ' || v_fn_billing || ' (migration 0007)';
  ELSE
    IF to_regrole('anon') IS NOT NULL
       AND has_function_privilege('anon', v_fn_billing, 'EXECUTE') THEN
      v_failures := v_failures || 'anon must NOT have EXECUTE on billing_apply_invoice_payment';
    END IF;
    IF to_regrole('authenticated') IS NOT NULL
       AND has_function_privilege('authenticated', v_fn_billing, 'EXECUTE') THEN
      v_failures := v_failures || 'authenticated must NOT have EXECUTE on billing_apply_invoice_payment';
    END IF;
    IF to_regrole('service_role') IS NOT NULL
       AND NOT has_function_privilege('service_role', v_fn_billing, 'EXECUTE') THEN
      v_failures := v_failures || 'service_role MUST have EXECUTE on billing_apply_invoice_payment';
    END IF;
  END IF;

  -- Telegram linking procedures must also stay service_role-only.
  IF to_regprocedure(v_fn_link) IS NOT NULL THEN
    IF to_regrole('anon') IS NOT NULL
       AND has_function_privilege('anon', v_fn_link, 'EXECUTE') THEN
      v_failures := v_failures || 'anon must NOT have EXECUTE on telegram_consume_and_link';
    END IF;
    IF to_regrole('authenticated') IS NOT NULL
       AND has_function_privilege('authenticated', v_fn_link, 'EXECUTE') THEN
      v_failures := v_failures || 'authenticated must NOT have EXECUTE on telegram_consume_and_link';
    END IF;
  END IF;
  IF to_regprocedure(v_fn_consume) IS NOT NULL THEN
    IF to_regrole('anon') IS NOT NULL
       AND has_function_privilege('anon', v_fn_consume, 'EXECUTE') THEN
      v_failures := v_failures || 'anon must NOT have EXECUTE on telegram_consume_link_token';
    END IF;
    IF to_regrole('authenticated') IS NOT NULL
       AND has_function_privilege('authenticated', v_fn_consume, 'EXECUTE') THEN
      v_failures := v_failures || 'authenticated must NOT have EXECUTE on telegram_consume_link_token';
    END IF;
  END IF;

  IF array_length(v_failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION 'PREFLIGHT FAILED:%',
      E'\n  - ' || array_to_string(v_failures, E'\n  - ');
  END IF;

  RAISE NOTICE 'PREFLIGHT PASS: billing tables, invoices_touch -> touch_updated_at(), settlement_status, and service_role-only grants are present.';
END $$;

-- ----------------------------------------------------------------------------
-- Fixtures. Fixed identifiers keep the run reproducible; the final ROLLBACK
-- discards them. The DELETE statements only remove fixture-shaped rows left by
-- an earlier aborted run of this script so a re-run starts from a clean state.
-- (auth.users is mocked as (id, email) in the disposable harness and accepts
-- the same minimal insert on Supabase.)
-- ----------------------------------------------------------------------------
INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-4111-8111-111111111111', 'window1-verify-a@cadelyt.invalid'),
  ('22222222-2222-4222-8222-222222222222', 'window1-verify-b@cadelyt.invalid')
ON CONFLICT DO NOTHING;

DELETE FROM public.billing_payment_signatures
 WHERE user_id IN (
   '11111111-1111-4111-8111-111111111111',
   '22222222-2222-4222-8222-222222222222'
 );
DELETE FROM public.invoices
 WHERE user_id IN (
   '11111111-1111-4111-8111-111111111111',
   '22222222-2222-4222-8222-222222222222'
 );
DELETE FROM public.subscriptions
 WHERE user_id IN (
   '11111111-1111-4111-8111-111111111111',
   '22222222-2222-4222-8222-222222222222'
 );

-- ----------------------------------------------------------------------------
-- 1. Insert invoice -> settle with signature -> invoice paid, entitlement
--    extended, signature allocated exactly once.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_invoice_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_user_a    uuid := '11111111-1111-4111-8111-111111111111';
  v_sig1      text := '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc';
  v_recipient text := 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw';
  v_result    text;
  v_status    text;
  v_settle    text;
  v_period    timestamptz;
BEGIN
  INSERT INTO public.invoices
    (id, user_id, plan_id, amount_lamports, recipient_address, status, expires_at)
  VALUES
    (v_invoice_a, v_user_a, 'pro', 100000000, v_recipient, 'pending', now() + interval '1 hour');

  v_result := public.billing_apply_invoice_payment(
    v_invoice_a, v_user_a, v_sig1, 100000000, now(), 30);

  IF v_result <> 'applied' THEN
    RAISE EXCEPTION 'TEST 1 FAILED: expected ''applied'', got %', v_result;
  END IF;

  SELECT i.status, i.settlement_status
    INTO v_status, v_settle
    FROM public.invoices i
   WHERE i.id = v_invoice_a;

  IF v_status <> 'paid' THEN
    RAISE EXCEPTION 'TEST 1 FAILED: invoice status %, expected paid', v_status;
  END IF;
  IF v_settle <> 'applied' THEN
    RAISE EXCEPTION 'TEST 1 FAILED: settlement_status %, expected applied', v_settle;
  END IF;

  SELECT s.current_period_end
    INTO v_period
    FROM public.subscriptions s
   WHERE s.user_id = v_user_a;

  IF v_period IS NULL OR v_period <= now() THEN
    RAISE EXCEPTION 'TEST 1 FAILED: subscription.current_period_end was not extended into the future';
  END IF;

  IF (SELECT count(*) FROM public.billing_payment_signatures WHERE signature = v_sig1) <> 1 THEN
    RAISE EXCEPTION 'TEST 1 FAILED: expected exactly one signature ledger row, found %',
      (SELECT count(*) FROM public.billing_payment_signatures WHERE signature = v_sig1);
  END IF;

  RAISE NOTICE 'PASS 1: settlement applied; invoice paid; entitlement extended; signature ledgered once.';
END $$;

-- ----------------------------------------------------------------------------
-- 2. Repeat the exact same settlement -> already_applied, no double extension.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_invoice_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_user_a    uuid := '11111111-1111-4111-8111-111111111111';
  v_sig1      text := '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc';
  v_before    timestamptz;
  v_after     timestamptz;
  v_result    text;
BEGIN
  SELECT s.current_period_end
    INTO v_before
    FROM public.subscriptions s
   WHERE s.user_id = v_user_a;

  v_result := public.billing_apply_invoice_payment(
    v_invoice_a, v_user_a, v_sig1, 100000000, now(), 30);

  SELECT s.current_period_end
    INTO v_after
    FROM public.subscriptions s
   WHERE s.user_id = v_user_a;

  IF v_result <> 'already_applied' THEN
    RAISE EXCEPTION 'TEST 2 FAILED: expected ''already_applied'', got %', v_result;
  END IF;
  IF v_after IS DISTINCT FROM v_before THEN
    RAISE EXCEPTION 'TEST 2 FAILED: repeated settlement extended current_period_end (% -> %)',
      v_before, v_after;
  END IF;
  IF (SELECT count(*) FROM public.billing_payment_signatures WHERE signature = v_sig1) <> 1 THEN
    RAISE EXCEPTION 'TEST 2 FAILED: repeated settlement changed the signature ledger row count';
  END IF;

  RAISE NOTICE 'PASS 2: repeated settlement returned already_applied without double-extending.';
END $$;

-- ----------------------------------------------------------------------------
-- 3. Replay defence: the same signature cannot settle a second invoice.
--    RPC path must surface P0003; a direct duplicate ledger insert must hit
--    the PRIMARY KEY and surface 23505. Neither may leave partial writes.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_invoice_b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
  v_user_a    uuid := '11111111-1111-4111-8111-111111111111';
  v_sig1      text := '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc';
  v_recipient text := 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw';
  v_status    text;
  v_payment_signature text;
BEGIN
  INSERT INTO public.invoices
    (id, user_id, plan_id, amount_lamports, recipient_address, status, expires_at)
  VALUES
    (v_invoice_b, v_user_a, 'pro', 100000000, v_recipient, 'pending', now() + interval '1 hour');

  BEGIN
    PERFORM public.billing_apply_invoice_payment(
      v_invoice_b, v_user_a, v_sig1, 100000000, now(), 30);
    RAISE EXCEPTION 'TEST 3 FAILED: replay with an already-used signature was accepted';
  EXCEPTION
    WHEN SQLSTATE 'P0003' THEN
      NULL; -- expected: signature already used
  END;

  SELECT i.status, i.payment_signature
    INTO v_status, v_payment_signature
    FROM public.invoices i
   WHERE i.id = v_invoice_b;

  IF v_status <> 'pending' OR v_payment_signature IS NOT NULL THEN
    RAISE EXCEPTION 'TEST 3 FAILED: replayed invoice was mutated (status=%, signature=%)',
      v_status, v_payment_signature;
  END IF;
  IF EXISTS (SELECT 1 FROM public.billing_payment_signatures WHERE invoice_id = v_invoice_b) THEN
    RAISE EXCEPTION 'TEST 3 FAILED: replay allocated a ledger row to the second invoice';
  END IF;

  BEGIN
    INSERT INTO public.billing_payment_signatures
      (signature, invoice_id, user_id, recipient_address, amount_lamports)
    VALUES
      (v_sig1, v_invoice_b, v_user_a, v_recipient, 100000000);
    RAISE EXCEPTION 'TEST 3 FAILED: duplicate signature insert was accepted';
  EXCEPTION
    WHEN unique_violation THEN
      NULL; -- expected: 23505 on billing_payment_signatures_pkey
  END;

  RAISE NOTICE 'PASS 3: signature replay rejected (P0003 via RPC, 23505 on direct insert); no partial writes.';
END $$;

-- ----------------------------------------------------------------------------
-- 4. Ownership: a different user cannot settle another user's invoice.
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_invoice_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_user_b    uuid := '22222222-2222-4222-8222-222222222222';
  v_sig2      text := '4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofMTSgmtUVbvR83WYQRNbgpuDQToNyp53YBLbPnYHWHLvVz6';
BEGIN
  BEGIN
    PERFORM public.billing_apply_invoice_payment(
      v_invoice_a, v_user_b, v_sig2, 100000000, now(), 30);
    RAISE EXCEPTION 'TEST 4 FAILED: cross-user settlement was accepted';
  EXCEPTION
    WHEN SQLSTATE 'P0001' THEN
      NULL; -- expected: invoice does not belong to user
  END;

  IF EXISTS (SELECT 1 FROM public.billing_payment_signatures WHERE signature = v_sig2) THEN
    RAISE EXCEPTION 'TEST 4 FAILED: cross-user attempt wrote to the signature ledger';
  END IF;

  RAISE NOTICE 'PASS 4: cross-user settlement rejected with P0001 and wrote nothing.';
END $$;

-- ----------------------------------------------------------------------------
-- 5. RLS as user B (authenticated): cannot see user A's invoice, cannot read
--    the signature ledger, cannot write invoices, cannot execute settlement.
--    Authenticate by shimming the PostgREST JWT claims read by auth.uid().
-- ----------------------------------------------------------------------------
SELECT set_config('request.jwt.claim.sub',
                  '22222222-2222-4222-8222-222222222222', true);
SELECT set_config('request.jwt.claims',
                  '{"sub":"22222222-2222-4222-8222-222222222222","role":"authenticated","aud":"authenticated"}',
                  true);

SET LOCAL ROLE authenticated;

DO $$
DECLARE
  v_count integer;
BEGIN
  SELECT count(*) INTO v_count
    FROM public.invoices
   WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';

  IF v_count <> 0 THEN
    RAISE EXCEPTION 'TEST 5 FAILED: RLS exposed another user''s invoice (% rows)', v_count;
  END IF;

  BEGIN
    UPDATE public.invoices
       SET status = 'expired'
     WHERE id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
    RAISE EXCEPTION 'TEST 5 FAILED: non-owner UPDATE on public.invoices was accepted';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- expected: 42501 (no client UPDATE grant; policy is USING false)
  END;

  BEGIN
    PERFORM count(*) FROM public.billing_payment_signatures;
    RAISE EXCEPTION 'TEST 5 FAILED: authenticated could read the signature ledger';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- expected: 42501 (no SELECT grant for authenticated)
  END;

  BEGIN
    PERFORM public.billing_apply_invoice_payment(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      '22222222-2222-4222-8222-222222222222',
      '4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofMTSgmtUVbvR83WYQRNbgpuDQToNyp53YBLbPnYHWHLvVz6',
      100000000, now(), 30);
    RAISE EXCEPTION 'TEST 5 FAILED: authenticated executed billing_apply_invoice_payment';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- expected: 42501 (EXECUTE revoked)
  END;

  RAISE NOTICE 'PASS 5: non-owner rows hidden by RLS; ledger reads, invoice writes and settlement RPC denied (42501).';
END $$;

RESET ROLE;

-- ----------------------------------------------------------------------------
-- 6. anon: sees zero invoice rows (denied outright on schemas without default
--    grants) and cannot execute settlement.
-- ----------------------------------------------------------------------------
SET LOCAL ROLE anon;

DO $$
DECLARE
  v_count integer;
BEGIN
  BEGIN
    SELECT count(*) INTO v_count FROM public.invoices;
    IF v_count <> 0 THEN
      RAISE EXCEPTION 'TEST 6 FAILED: anon read % invoice rows', v_count;
    END IF;
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- expected on schemas where anon holds no SELECT grant
  END;

  BEGIN
    PERFORM public.billing_apply_invoice_payment(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      '11111111-1111-4111-8111-111111111111',
      '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc',
      100000000, now(), 30);
    RAISE EXCEPTION 'TEST 6 FAILED: anon executed billing_apply_invoice_payment';
  EXCEPTION
    WHEN insufficient_privilege THEN
      NULL; -- expected: 42501
  END;

  RAISE NOTICE 'PASS 6: anon sees zero invoice rows and cannot execute settlement (42501).';
END $$;

RESET ROLE;

-- ----------------------------------------------------------------------------
-- Discard every fixture and mutation. Nothing from this run survives.
-- ----------------------------------------------------------------------------
ROLLBACK;

\echo 'ALL CHECKS PASSED: billing settlement idempotency, signature replay prevention, ownership, and RLS invariants verified. Transaction rolled back.'
