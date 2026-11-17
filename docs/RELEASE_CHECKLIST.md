# CADELYT — MVP Release Checklist

**Release Candidate Target:** `candidate/mvp-remediation-r1` (Commit: `ed34072`)  
**Target Environment:** Vercel Preview & Supabase Staging (`zafbemoqtnhtbccubfgu`)  
**Production Isolation:** 100% Isolated (Zero modifications permitted to Production `jlocpfuhffavjrnqirnb`)  
**Release Readiness:** APPROVED FOR CONTROLLED STAGING VERIFICATION  

---

## 1. Pre-Release Verification Gates

- [x] **Full Non-Integration Test Suite:** 841 / 841 tests passing (100% across 62 test files).
- [x] **Disposable PostgreSQL 17 Integration Tests:** 12 / 12 scenarios passing (100% in `safe-migration-runner.integration.test.ts`).
- [x] **TypeScript Validation:** `npx tsc --noEmit` exits 0 with zero errors.
- [x] **Production Bundle Build:** `npm run build` succeeds, generating both client static assets and SSR Nitro Vercel serverless function bundles.
- [x] **Database Migration Hash Integrity:** `auditMigrationsDirectory()` validates all 18 migrations (0000 through 0017) against `MIGRATION_MANIFEST` sha256 checksums with 0 discrepancies.
- [x] **Safe Migration Runner Assertions:** Post-migration schema verification passes all contract tests.
- [x] **PostgreSQL 17 Decompiler Compatibility:** Regex for `tracked_wallets_cron_fairness_idx` permits optional `ASC` keyword.
- [x] **Zero Secrets in Git:** Audited all commits and diffs; no API keys, credentials, or secrets committed.

---

## 2. Core Functional Contract Audits

### A. Transaction Truthfulness
- [x] Missing transaction body maps to `unknown`, never false `success`.
- [x] Empty error payloads `{}` map to `unknown`.
- [x] Observed-only third-party failed transactions display `"Reverted · External"` with secondary outline badge, not alarming user failures.
- [x] Genuine Solana errors (InstructionError, InsufficientFunds, Custom errors) remain strictly `failed`.

### B. Distributed Cron Lease (Migration 0015 & Fail-Closed Boundary)
- [x] `cron_locks` table created with RLS enabled, public access revoked, service_role execution only.
- [x] Atomic acquisition with owner fencing: `acquire_cron_lease(p_lease_key, p_owner_token, p_ttl_seconds)`.
- [x] Owner-scoped release: `release_cron_lease(p_lease_key, p_owner_token)`.
- [x] Automatic crash recovery: Expired lease (`locked_until < now()`) can be acquired by next worker without manual intervention.
- [x] Pool-safe fail-closed boundary: Legacy Migration 0014 advisory lock fallback has been completely removed because session-level advisory locks across separate PostgREST HTTP calls are unsafe under connection poolers (pgBouncer/Supavisor). Missing or failing lease RPC strictly fails closed with `503 lease_unavailable`.
- [x] Acquisition timeout & fencing: 5-second timeout on RPC calls, 30-second heartbeat renewal, abort signal cancellation, and `isLeaseStale` fencing.

### C. Billing & Payment Settlement (Migration 0016 & Cline Financial Integrity)
- [x] Strict invariant: A transaction signature alone NEVER proves payment.
- [x] Mainnet RPC cluster pinning (FIN-01): `verifySolanaPayment()` enforces `assertMainnetRpc()` comparing the active node's `getGenesisHash` against `MAINNET_BETA_GENESIS_HASH`. Worthless devnet/testnet transactions are unconditionally rejected before evaluating transfer contents.
- [x] On-chain verification enforces: recipient address == treasury, lamports >= required amount, asset == native SOL only.
- [x] Replay protection: Submitting an already-settled signature on a different invoice is rejected (`already_used`).
- [x] Fail-closed on ledger errors: If checking or writing to `billing_payment_signatures` fails or is ambiguous, the settlement fails closed rather than allowing unverified access.
- [x] Idempotent retries: Submitting the same signature on its own invoice returns `already_settled` without duplicate write.
- [x] Inconclusive handling: Transport/RPC failures return retryable inconclusive, never fabricated success.
- [x] DB-level quota enforcement (Migration 0016): `enforce_wallet_limit()` trigger checks unexpired active Pro subscription in `subscriptions` table; expired Pro accounts strictly cannot exceed the Free tier limit (3 wallets).

### D. Service-Role Activity Ingestion & Multi-Tenant Isolation (Migration 0017)
- [x] Tracked wallet ownership enforced by auth middleware and RLS (`auth.uid() = user_id`).
- [x] Migration 0017 authorizes trusted service-role background activity ingestion via a 5-point session check (`session_user`, `current_user`, `current_setting('role', true)`, JWT role claim, `auth.uid()`).
- [x] `wallet_activity_set_owner` trigger automatically derives `user_id` from `tracked_wallets` for trusted service-role inserts without weakening tenant RLS.
- [x] Tenant scoping via `createTenantScopedAdminClient` ensures that even service-role queries are restricted to the target wallet/user.
- [x] Free Tier: 3 wallets maximum.
- [x] Pro Pilot Tier: 25 wallets maximum.
- [x] 3-tier defense: Client UI check -> Server function check (`addWallet`) -> Database trigger (`enforce_wallet_limit()` raising `WALLET_LIMIT_REACHED`).

---

## 3. Platform & Infrastructure Prerequisites

- [x] **Vercel Cron Platform Constraint:** `vercel.json` specifies `*/5 * * * *`. Vercel Hobby tier permits only 1 invocation per day (`0 0 * * *`). Upgrading to Vercel Pro is required for 5-minute production cron, or use the external GitHub Actions workflow (`.github/workflows/preview-wallet-sync-cron.yml`).
- [x] **Supabase RPC Grant Enforcement:** Verified all SECURITY DEFINER functions have `SET search_path = public, pg_catalog` and execution restricted strictly to `service_role` (with client read entry points granted to `authenticated`).
