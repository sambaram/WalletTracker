# CADELYT — MVP Release Checklist

**Release Candidate Target:** `candidate/mvp-remediation-r1` (Commit: `609a2ca`)  
**Target Environment:** Vercel Preview & Supabase Staging (`zafbemoqtnhtbccubfgu`)  
**Production Isolation:** 100% Isolated (Zero modifications permitted to Production `jlocpfuhffavjrnqirnb`)  
**Release Readiness:** APPROVED FOR CONTROLLED CLOSED BETA  

---

## 1. Pre-Release Verification Gates

- [x] **Full Unit Test Suite:** 800 / 800 unit tests passing (100% across 60 test files).
- [x] **TypeScript Validation:** `npx tsc --noEmit` exits 0 with zero errors.
- [x] **Production Bundle Build:** `npm run build` succeeds, generating both client static assets and SSR Nitro Vercel serverless function bundles.
- [x] **Database Migration Hash Integrity:** `auditMigrationsDirectory()` validates all 16 migrations (0000 through 0015) against `MIGRATION_MANIFEST` sha256 checksums with 0 discrepancies.
- [x] **Safe Migration Runner Assertions:** Post-migration schema verification passes 76/76 contract tests.
- [x] **PostgreSQL 17 Decompiler Compatibility:** Regex for `tracked_wallets_cron_fairness_idx` permits optional `ASC` keyword.
- [x] **Zero Secrets in Git:** Audited all commits and diffs; no API keys, credentials, or secrets committed.

---

## 2. Core Functional Contract Audits

### A. Transaction Truthfulness
- [x] Missing transaction body maps to `unknown`, never false `success`.
- [x] Empty error payloads `{}` map to `unknown`.
- [x] Observed-only third-party failed transactions display `"Reverted · External"` with secondary outline badge, not alarming user failures.
- [x] Genuine Solana errors (InstructionError, InsufficientFunds, Custom errors) remain strictly `failed`.

### B. Distributed Cron Lease (Migration 0015)
- [x] `cron_locks` table created with RLS enabled, public access revoked, service_role execution only.
- [x] Atomic acquisition with owner fencing: `acquire_cron_lease(p_lease_key, p_owner_token, p_ttl_seconds)`.
- [x] Owner-scoped release: `release_cron_lease(p_lease_key, p_owner_token)`.
- [x] Automatic crash recovery: Expired lease (`locked_until < now()`) can be acquired by next worker without manual intervention.
- [x] Backward-compatible fallback: Gracefully falls back to 0014 advisory lock if 0015 is absent.

### C. Billing & Payment Settlement
- [x] Strict invariant: A transaction signature alone NEVER proves payment.
- [x] On-chain verification enforces: recipient address == treasury, lamports >= required amount, asset == native SOL only.
- [x] Replay protection: Submitting an already-settled signature on a different invoice is rejected (`already_used`).
- [x] Idempotent retries: Submitting the same signature on its own invoice returns `already_settled` without duplicate write.
- [x] Inconclusive handling: Transport/RPC failures return retryable inconclusive, never fabricated success.

### D. Multi-Tenant Isolation & Quota Enforcement
- [x] Tracked wallet ownership enforced by auth middleware and RLS (`auth.uid() = user_id`).
- [x] Free Tier: 3 wallets maximum.
- [x] Pro Pilot Tier: 25 wallets maximum.
- [x] 3-tier defense: Client UI check -> Server function check (`addWallet`) -> Database trigger (`enforce_wallet_limit()` raising `WALLET_LIMIT_REACHED`).

---

## 3. Platform & Infrastructure Prerequisites

- [x] **Vercel Cron Platform Constraint:** `vercel.json` specifies `*/5 * * * *`. Vercel Hobby tier permits only 1 invocation per day (`0 0 * * *`). Upgrading to Vercel Pro is required for 5-minute production cron, or use the external GitHub Actions workflow (`.github/workflows/preview-wallet-sync-cron.yml`).
- [x] **Supabase RPC Grant Enforcement:** Verified all SECURITY DEFINER functions have `SET search_path = public, pg_catalog` and execution restricted strictly to `service_role` (with client read entry points granted to `authenticated`).
