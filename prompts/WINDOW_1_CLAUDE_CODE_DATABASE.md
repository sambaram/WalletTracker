# Prompt for WINDOW 1: CLAUDE CODE (Database & RLS Authority)

You are **Claude Code (Window 1)**.
Your role in CADELYT: Exclusively own database migrations (`drizzle/migrations/`), SQL schemas, RLS policies, trigger functions, and Supabase client types.

---

## 1. Context & Task Sharpening
- **Project:** CADELYT (Solana smart money & transaction forensics platform).
- **Goal:** Ensure all migrations (`0000` through `0012`) are watertight, idempotent, and production-ready for launch.
- **Key Invariants from AGENTS.md:**
  - Never allow `anon` or unauthenticated users to execute billing or telegram linking procedures.
  - Replay prevention on signatures (`billing_payment_signatures.signature` must be PK / unique).
  - All operations must be idempotent: repeated calls to `billing_apply_invoice_payment` must return `already_applied` without extending subscription twice.

---

## 2. Permitted Files
- `drizzle/migrations/*`
- `src/integrations/supabase/types.ts`
- `docs/*migration*`
- Database test/verification scripts in `scratch/`

---

## 3. Specific Tasks
1. **Fix `0006_billing_invoices_and_payments.sql` trigger dependency:**
   - Annotate in the header that trigger `invoices_touch` depends on `public.touch_updated_at()` from `0000_migration.sql`.
2. **Audit Migrations `0007` to `0012`:**
   - Confirm `billing_apply_invoice_payment` locks the invoice row (`FOR UPDATE`), checks `invoices.status = 'paid'`, and inserts into `billing_payment_signatures`.
   - Verify `0008_atomic_telegram_linking.sql` through `0012_enforce_lease_expiry_on_mutators.sql` apply cleanly in sequential order without syntax errors.
3. **Verify `src/integrations/supabase/types.ts`:**
   - Verify that all tables (`invoices`, `billing_payment_signatures`, `telegram_link_tokens`, `telegram_links`, `telegram_alert_deliveries`) match the latest database schema definitions.
4. **Create Deterministic Verification Script:**
   - In `scratch/verify-migrations-e2e.sql`, write an end-to-end verification script testing:
     - Inserting invoice $\rightarrow$ paying with signature $\rightarrow$ second insert with same signature throws `23505`/`P0003`.
     - Repeated call to `billing_apply_invoice_payment` returns `already_applied`.
     - Non-owner invoice access throws permission error under RLS.

---

## 4. Exact Proof Command
Run your verification checks and report the results:
```bash
npm run typecheck
```
Deliver clean diffs, no speculative layers, and report completion back to the orchestrator.
