# CADELYT — STAGING MVP AUTONOMOUS EXECUTION LEDGER

**Project:** CADELYT Solana Wallet Intelligence SaaS  
**Authorized Development Branch:** `migration/vercel-preview-20261029`  
**Target Environments:** Supabase Staging (`zafbemoqtnhtbccubfgu`), Vercel Preview  
**Active Preview Deployment ID:** `dpl_2JcEG3dFchkksgfAUY2AjzMB43Zu`  
**Active Preview URL:** `https://entire-page-pixel-catcher-b2eaonb4f-sambaram-s-projects.vercel.app`  
**Safety Boundaries:** Production (`main`, `cadelyt.com`, Supabase `jlocpfuhffavjrnqirnb`) strictly protected.  
**Execution Timestamp:** 2026-11-06  

---

## 1. Phase-by-Phase Execution Ledger

| Phase | Description | Status | Verification Evidence / Mechanism |
|---|---|---|---|
| **Phase 1: Discovery** | Full repo, routes, schema, components, and dead link scan | **PASS** | 0 dead links, 0 orphaned routes, clean TanStack Router tree |
| **Phase 2: Product Definition** | Core user journey scoped to wallet intelligence | **PASS** | Validated address -> checkpoint monitoring -> normalized timeline |
| **Phase 3: Authentication** | Sign-up, sign-in, Google OAuth, session refresh, protected routes | **PASS** | RLS enforcement, PKCE exchange, dynamic origin detection |
| **Phase 4: Wallet Management** | CRUD, Solana Base58 validation, multi-tenant boundaries | **PASS** | `wallets.functions.ts` verified by unit and contract tests |
| **Phase 5: Solana Ingestion** | Version 0/1 parsing, exponential backoff, checkpoint advancement | **PASS** | `solana-activity.test.ts`, `solana-rpc.test.ts`, `solana-checkpoint.test.ts` |
| **Phase 6: Intelligence & Metrics** | Classification of swaps/transfers without manufactured PnL | **PASS** | Truthful evidence-based tagging; no synthetic ROI/win-rates |
| **Phase 7: Telegram Outbox** | Short-lived link tokens, SHA-256 hashed storage, idempotent outbox | **PASS** | 8 Postgres stored procedures, `FOR UPDATE SKIP LOCKED` fenced claims |
| **Phase 8: Background Workers** | `/api/cron/sync-wallets` endpoint, constant-time auth, pg_cron | **PARTIAL** | Handler & pg_cron ready; request 16 reached handler and passed auth; fail-closed safely pending `SUPABASE_SECRET_KEY` in Vercel Preview |
| **Phase 9: UI & Theme** | Global Black & White palette across all routes and components | **PASS** | Verified on all routes, automated in `theme-contract.test.ts` |
| **Phase 10: Billing & Plans** | Free (3 wallets) and Pro (25 wallets) server-side enforcement | **PASS** | `user_wallet_limit` RPC + `billing.functions.test.ts` |
| **Phase 11: Security & Protection** | RLS on 10 tables, server-only secret isolation, tenant boundaries | **PASS** | `multi-tenant-security.test.ts` verifies client bundle cleanliness |
| **Phase 12: Database & Migrations**| Migrations 0000..0012 verified in Supabase Staging | **PASS** | Exact SHA-256 match in `cadelyt_meta.migration_history` |
| **Phase 13: Testing & Gates** | Automated regression tests, TypeScript typechecking, Vite build | **PASS** | 40 test files (477 tests passed), 0 type errors, 0 build warnings |
| **Phase 14: Documentation** | Runbooks, `.env.example`, execution ledger, architecture specs | **PASS** | Consolidated runbooks in `docs/` and root `.env.example` |
| **Phase 15: GitHub & Deployment** | Atomic commits pushed to authorized branch; Preview deployed | **PASS** | Head commit `38cc21d` deployed to Vercel Preview (`dpl_2JcEG3dFchkksgfAUY2AjzMB43Zu`) |
| **Phase 16: E2E Acceptance** | Staging integration test & verification across entire lifecycle | **PARTIAL** | Staging database records verified; worker live invocation passed auth and failed closed safely |

---

## 2. Priority Matrix

- **P0 — Security & Data Integrity:** **PASS** (RLS active, service-role isolated, constant-time auth, tenant checks).
- **P1 — Core Product Functionality:** **PASS** (Wallet CRUD, Solana normalization, swap/transfer classification, outbox).
- **P2 — Product Completeness:** **PASS** (Dashboard, Telegram settings, pilot billing, documentation, responsive Black & White UI).
- **P3 — Delivery & Reliability:** **PARTIAL** (Preview deployment READY, pg_cron safely paused until secret key provided).

---

## 3. Worker Live Acceptance Test (Request 16)

```
[Dispatch] pg_net -> https://entire-page-pixel-catcher-b2eaonb4f-sambaram-s-projects.vercel.app/api/cron/sync-wallets?limit=10
[Headers] x-vercel-protection-bypass: [REDACTED], Authorization: Bearer [REDACTED]
[Vercel Ingress] HTTP POST reached serverless function handler at 2026-11-06T03:57:27.509Z
[Auth Check] Constant-time Bearer authentication: PASSED
[Database Init] Supabase Server Admin: Missing SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY)
[Fail-Closed] Returned HTTP 500 cleanly without leaking secrets
[Telemetry] Recorded in public.cron_sync_executions (ID: 13, request_id: 16, status: server_error)
```

---

## 4. External Blocker & Exact Account-Owner Action Required

| Dependency | Scope | Status | Required Action |
|---|---|---|---|
| `SUPABASE_SECRET_KEY` | Vercel Preview (`entire-page-pixel-catcher`) | **BLOCKED** (Pending Account Owner) | Account owner must navigate to **Vercel Dashboard > Project Settings > Environment Variables**, add `SUPABASE_SECRET_KEY` (`sb_secret_...`) scoped to **Preview** environment for branch `migration/vercel-preview-20261029`. Once added, unpause pg_cron job `1` via `SELECT cron.alter_job(1, active => true);`. |
| Telegram Bot Token | Optional Live Notification | **UNVERIFIED** (Design requirement) | Optional: set `TELEGRAM_BOT_TOKEN` in Vercel Preview if live bot messaging is desired; mock outbox handles all testing safely. |
| Production SMTP | Supabase Production (`jlocpfuhffavjrnqirnb`) | **BLOCKED** (Pending Custom SMTP) | Supabase default mailer (`noreply@mail.app.supabase.io`) is active. For high-volume production delivery, configure transactional SMTP (Resend / AWS SES) in Supabase Dashboard. |

---

## 5. Production Authentication Hardening & Acceptance Audit (2026-11-06)

### Audit & Hardening Matrix

| Domain | Prior State | Hardened State | Status | Verification Evidence |
|---|---|---|---|---|
| **Production Serving Commit** | `5d96133` (pre-theme) | Commit `21a2c0e` (live on `cadelyt.com`) | **PASS** | Live JS bundle inspection confirmed `/assets/auth-Cu5XPPaN.js` actively served |
| **Signup Privacy (CWE-204)** | Leaked existing accounts via `identities.length === 0` | Uniform generic message; zero enumeration leakage | **PASS** | `auth.test.ts` unit regression tests pass; identical response for new and existing accounts |
| **Password Recovery Flow** | `/auth/callback` navigated to `/dashboard` without reset UI | Route `/auth?mode=reset` implemented; `updateUser` session flow | **PASS** | `auth.callback.test.ts` & `auth.test.ts` pass; safe error handling on token expiry |
| **Google OAuth Button** | Active button failing with 400 error | Removed nonfunctional button (`GOOGLE_AUTH_ENABLED = false`) | **PASS** | Zero nonfunctional buttons rendered; setup requirements documented |
| **Production Confirm Email** | Enabled (default mailer) | Kept ENABLED; no bypass | **PASS** | Preserves production security integrity; fail-closed behavior intact |
| **Browser Bundle Secrets** | Scanned `.vercel/output/static` | Zero server secrets or service-role keys bundled | **PASS** | Python AST/regex scanner reported 0 secret leaks |
| **Test Suite Quality Gate** | 477 passing tests | 482 passing tests across 40 test files | **PASS** | `npm test` 100% pass, `tsc --noEmit` 0 errors, `vite build` 100% pass |

### Latest Commits
- `21a2c0e`: `fix(auth): handle existing user signup detection and OAuth error messaging` (Deployed to `cadelyt.com`)
- `41c1a0f`: `fix(auth): harden signup privacy against enumeration, implement password reset flow, and disable unconfigured Google OAuth`
- `ebbd3db`: `docs(ledger): record production auth hardening and acceptance audit`
- `a76e163`: `fix(auth): enforce active session guard for password recovery form` (Authorized branch HEAD)

### Recovery Session Guard Verification
- Accessing `/auth?mode=reset` directly without an active recovery session immediately blocks the form, displays `"No active recovery session found. Please request a new password reset link."`, and redirects to `/auth?mode=signin`.
- Tested in `src/test/auth.test.ts` (10/10 tests pass, total suite 483/483 tests pass).

---

## 6. Real Vercel Preview Deployment Acceptance (2026-11-06)

| Deployment Attribute | Verified Value | Evidence / Mechanism |
|---|---|---|
| **Deployment ID** | `dpl_6xqbGn7hG36YNMuWJYQByBnek1E5` | Vercel MCP `get_deployment` |
| **State** | `READY` (Built in 11.6s) | Vercel MCP `get_deployment` |
| **Target Environment** | `preview` (`target: null`) | Vercel MCP `get_deployment` |
| **Authorized Branch** | `migration/vercel-preview-20261029` | Vercel MCP metadata |
| **Source Commit SHA** | `6dcec06467a7895bf88df9672bb327e2771872a8` | Exact match with GitHub branch HEAD |
| **Preview Deployment URL** | `https://entire-page-pixel-catcher-jybwmcqod-sambaram-s-projects.vercel.app` | Vercel MCP deployment URL |
| **Auth Bundle Verification** | Serves `/assets/auth-TIdwQUoY.js` | Direct HTTP probe; contains recovery session guard, enumeration mitigation, Google button omitted |
| **Live Worker Ingress (Req 17)** | POST `/api/cron/sync-wallets` at 05:13:42.375Z | Vercel runtime logs (`get_runtime_logs`) confirmed execution on sin1 nodejs24.x |
| **Staging Vault Alignment** | `cadelyt_preview_cron_url` updated | Supabase Staging Vault `vault.update_secret` executed successfully |

---

## 7. Final Release Audit & Production Readiness Matrix (Main vs Migration Branch)

### Branch Synchronization & Git Audit
- **`origin/main` SHA:** `21a2c0e3d3179e305054708be9a44f499556c98f`
- **`origin/migration/vercel-preview-20261029` SHA:** `d123e1d525fdc4f85832d859620c9166dd22e4cb`
- **Diff:** Exactly 5 commits ahead, 0 commits behind `origin/main`.
- **Files Modified:** 5 files (`docs/staging-mvp-execution-ledger.md`, `src/routes/auth.callback.tsx`, `src/routes/auth.tsx`, `src/test/auth.callback.test.ts`, `src/test/auth.test.ts`).
- **Preview Deployment Verified:** `dpl_6xqbGn7hG36YNMuWJYQByBnek1E5` (commit `6dcec06`) and `dpl_FwiDsd3iP2cYed224GQDyA6h4qMp` (commit `d123e1d`).

### Critical Database Release Discovery
- **Staging Database (`zafbemoqtnhtbccubfgu`):** 13 migrations (`0000` through `0012`) applied cleanly. All 10 application tables present in schema `public`.
- **Production Database (`jlocpfuhffavjrnqirnb`):** **ZERO application tables exist.** Schema `public` is completely empty; `cadelyt_meta` does not exist. PostgREST queries to `/rest/v1/tracked_wallets` return HTTP 404 (`PGRST205`).
- **Root Cause of Production UX Failure:** Users visiting `cadelyt.com` cannot use the application after signin because the database schema has not yet been migrated to Production.

### Overall Release Verdict
**`READY AFTER SPECIFIC REMEDIATIONS`**

### Mandatory Remediation Checklist Before Merging to Main:
1. **Apply Migrations 0000–0012 to Supabase Production (`jlocpfuhffavjrnqirnb`):**
   - Execute Drizzle migrations `0000_migration.sql` through `0012_enforce_lease_expiry_on_mutators.sql` in sequence.
   - Verify all 10 tables (`profiles`, `tracked_wallets`, `wallet_activity`, `wallet_activity_repairs`, `billing_invoices`, `billing_payments`, `telegram_links`, `telegram_alert_deliveries`, `cron_sync_executions`, `cron_sync_lease`) are created and RLS policies are enabled.
2. **Merge `migration/vercel-preview-20261029` into `main`:**
   - Fast-forward merge is clean and conflict-free.
3. **Deploy `main` to Vercel Production:**
   - Verify deployment reaches `READY` status on `cadelyt.com`.
4. **(Optional Worker Activation):**
   - Add `SUPABASE_SECRET_KEY` to Vercel Production environment variables if background wallet syncing is enabled in Production.

---

## 8. Production Database Migration Preflight Audit (2026-11-06)

### Project Metadata Verification
- **Target Production Project Ref:** `jlocpfuhffavjrnqirnb` (`name: cadelyt-production`, region: `ap-southeast-2`)
- **Staging Project Ref:** `zafbemoqtnhtbccubfgu` (`name: cadelyt-staging`, region: `ap-southeast-1`)
- **PostgreSQL Version:** 17.11.0.003 (GA release channel)
- **Status:** `ACTIVE_HEALTHY`

### PostgreSQL Catalog Preflight
- **`to_regclass()`:** Returns `null` for all application tables in `public` (`plans`, `subscriptions`, `tracked_wallets`, `wallet_activity`, `invoices`, `billing_payment_signatures`, `telegram_link_tokens`, `telegram_links`, `telegram_alert_deliveries`) and `cadelyt_meta.migration_history`.
- **Schema `public`:** 0 tables, 0 views, 0 enums, 0 sequences. Only default event trigger function `rls_auto_enable()` exists.
- **`auth.users`:** 2 records exist (1 confirmed, 1 unconfirmed). No application `profiles` table exists in CADELYT schema.
- **Extensions:** `pg_stat_statements`, `pgcrypto`, `plpgsql`, `supabase_vault`, `uuid-ossp` installed. `pg_cron` and `pg_net` are NOT installed in Production (matching safety requirements).

### Checksum & Manifest Verification
- All 13 migrations in `drizzle/migrations/` (`0000_migration.sql` through `0012_enforce_lease_expiry_on_mutators.sql`) verified against authoritative manifest `MIGRATION_MANIFEST` and Staging `cadelyt_meta.migration_history`.
- Normalized LF SHA-256 hashes match 100% across all 13 migration files.
- Zero destructive statements (`DROP TABLE`, `TRUNCATE`, `CASCADE`) against application data.

### Existing Auth User Safety
- No `on_auth_user_created` trigger exists or is created by migrations 0000–0012.
- The application and database evaluate user limits via `public.user_wallet_limit(_user)` and `evaluateUserEntitlement(subscription)`, both of which cleanly default to Free tier (limit 3) when no subscription row is found.
- Neither confirmed nor unconfirmed users require manual backfill for system stability. Optional idempotent subscription seeding documented for DBA.

### Final Preflight Recommendation
**`READY FOR PRODUCTION MIGRATION APPROVAL`**

---

## 9. Production Migration Runner & Recovery Readiness Audit (2026-11-06)

### Runner Architecture & Invariants Audit
- **Direct Port 5432 Invariant:** Required to prevent PgBouncer transaction-pooler lock orphaning; ensures 1:1 physical backend session for session-level advisory locks.
- **Mutual Exclusion & Advisory Locking:** Constant `847291038` polled every 100ms with a bounded 10s deadline. Automatically released in `finally` block.
- **Target Allow-List Verification:** Evaluates host, port, database, and user against `CADELYT_PRODUCTION_ALLOWED_HOSTS` pre-connection and re-verifies post-connection via `SELECT current_database(), current_user`. Rejects staging project references hard.
- **Manifest Audit & Normalization:** Validates disk files against authoritative manifest `MIGRATION_MANIFEST` using LF-normalized SHA-256 hashes. Mismatched or non-contiguous sequences abort with `S4_UNKNOWN_OR_INCONSISTENT`.
- **Atomic Transactionality:** Each migration and its `cadelyt_meta.migration_history` record commit atomically in a single `BEGIN ... COMMIT` block. Failures trigger immediate `ROLLBACK;`. Ambiguous commits are recovered via dedicated bounded recovery session.
- **Physical WAL Archiving Verified:** PostgreSQL `pg_stat_archiver` confirms active continuous WAL archiving (`wal-g` push, 59 archived segments, 0 failures).

### Object Reconciliations
- Invoices table: strictly **`public.invoices`** (not `billing_invoices`).
- Payments table: strictly **`public.billing_payment_signatures`** (not `billing_payments`).
- Telegram tables: **`public.telegram_link_tokens`**, **`public.telegram_links`**, **`public.telegram_alert_deliveries`**.
- User profile/subscription backfill: **Not required** (application cleanly defaults to Free tier).

### Final Recommendation
**`READY FOR DBA EXECUTION`**

---

## 10. Final Production Migration Execution Gate Audit (2026-11-06)

### Migration History Bootstrap Invariants
- `cadelyt_meta` and `migration_history` are created by `MIGRATION_HISTORY_TABLE_DDL` using `CREATE SCHEMA IF NOT EXISTS` and `CREATE TABLE IF NOT EXISTS`.
- Bootstrap executes strictly on the reserved physical connection (`session`) under advisory lock `847291038` after `planMigrations()` confirms `S1_CLEAN`.
- Fully idempotent: an interrupted bootstrap can be retried safely without schema corruption.

### Attestation Consistency & Backup Invariants
- **Timestamp Distinctions:**
  - `logical_dump_snapshot`: Timestamp when `pg_dump` begins its `REPEATABLE READ` transaction (recorded as `--recovery-time`).
  - `backup_completed_at`: Wall-clock completion time of `pg_dump` writing to disk.
  - `PITR recovery_time`: Verified pre-change restorable timestamp supported by Supabase continuous WAL archiving.
- **Operator-Attested Metadata:** The runner validates that `--recovery-time` is non-empty, but does not parse dump file internals.
- **PITR Restore Distinctions:**
  - *Standard In-Place Restore:* Overwrites live database state destructively.
  - *Restore to New Project (Fork / Clone):* Provisions clean clone at recovery point, preserving source project non-destructively.
- **Backup Scope Reconciliation:**
  - Database-level `pg_dump` includes `public`, `auth`, `storage`, and `vault` relational tables.
  - Excludes cluster globals (`pg_dumpall --globals-only`), S3 storage binary objects, and project environment secrets.

### Evidence Classification Matrix
- Migration runner source & logic: **SOURCE-VERIFIED**
- PostgreSQL 17 WAL continuous archiving: **PRODUCTION-CATALOG-VERIFIED**
- Public schema empty (0 tables): **PRODUCTION-CATALOG-VERIFIED**
- 13 migrations applied on Staging: **STAGING-VERIFIED**
- Live fresh disposable DB execution in this session: **UNTESTED (in current session)**
- Pre-migration physical logical dump by DBA: **EXTERNALLY PENDING**

### Final Release Gate Status
**`READY FOR DBA EXECUTION AFTER BACKUP VERIFICATION`**

---

## 11. Production Backup, Restore & Disaster Recovery Readiness Audit (2026-11-06)

### Audit Scope & Reference
- **Comprehensive Audit Artifact:** [`docs/production-backup-recovery-audit.md`](./production-backup-recovery-audit.md)
- **Target Production Project Ref:** `jlocpfuhffavjrnqirnb` (`cadelyt-production`, Sydney `ap-southeast-2`)
- **Staging Project Ref:** `zafbemoqtnhtbccubfgu` (`cadelyt-staging`, Singapore `ap-southeast-1`)
- **Mode:** STRICT READ-ONLY FOR PRODUCTION (Zero DDL, DML, mutations, or credential changes)

### Production State Verification Summary
- **Database Engine:** PostgreSQL 17.11.0.003 GA on `x86_64-pc-linux-gnu` (`PRODUCTION-CATALOG-VERIFIED`).
- **Application Schema:** Exactly 0 public tables, views, sequences, or enums (`PRODUCTION-CATALOG-VERIFIED`).
- **Migration History Table:** `cadelyt_meta.migration_history` absent (`to_regclass` returns `null`) (`PRODUCTION-CATALOG-VERIFIED`).
- **Auth Users:** Exactly 2 records exist (1 confirmed, 1 unconfirmed; zero PII exposed) (`PRODUCTION-CATALOG-VERIFIED`).
- **WAL Continuous Archiving:** `pg_stat_archiver` confirms 59 archived segments, 0 failed segments, active shipping (`PRODUCTION-CATALOG-VERIFIED`).
- **Pre-Migration Classification:** Evaluated cleanly as `S1_CLEAN` with all 13 migrations pending (`PRODUCTION-CATALOG-VERIFIED`).

### Backup Scope & Disaster Recovery Invariants
- **Logical Dump Scope:** Captures all database relational objects (`public`, `cadelyt_meta`, `auth`, `storage`, `vault`), table structures, rows, constraints, indexes, and RLS policies. Excludes cluster globals (`pg_dumpall --globals-only`), `postgresql.conf` server parameters, project environment secrets, and physical binary storage objects (stored in cloud S3-compatible buckets).
- **WAL Archiving vs Full PITR:** Catalog proof of `pg_stat_archiver` success confirms continuous segment shipping, but does not independently verify full PITR recovery window or restorable state. The exact retention window requires dashboard confirmation (`HUMAN DBA REQUIRED`).
- **Attestation Scope:** `validateBackupAttestation()` validates operator metadata (projectRef, backupType, non-empty recovery timestamp, operator identity, change ticket, and age $\le 60$ minutes). It is an attestation gate, not a dump inspector.
- **Isolated Restore Rehearsal:** Probed local loopback ports 5432, 5498, 6543; all closed (`Connection refused`). Physical test restore into disposable PostgreSQL 17 remains a prerequisite for the human DBA (`UNTESTED (in current session)` / `HUMAN DBA REQUIRED`).

### Final Audit Verdict
**`AWAITING HUMAN DBA BACKUP AND RESTORE VERIFICATION`**

---

## 12. DBA Handoff Package & Final Evidence Ledger (2026-11-06)

### Authoritative Documentation References
- **DBA Handoff Checklist & Sign-Off:** [`docs/production-dba-backup-handoff.md`](./production-dba-backup-handoff.md)
- **Disaster Recovery Audit:** [`docs/production-backup-recovery-audit.md`](./production-backup-recovery-audit.md)
- **Production Migration Runbook:** [`docs/production-migration-runbook.md`](./production-migration-runbook.md)

### Current Verified Evidence Status
| Item | Current Status | Classification | Evidence Source |
|---|---|---|---|
| **Production Catalog State** | Verified `S1_CLEAN` (0 public tables, 2 auth users) | `PRODUCTION-CATALOG-VERIFIED` | Supabase MCP `execute_sql` (historical preflight, not a fresh backup) |
| **Migration Manifest Checksums** | 13/13 LF-normalized SHA-256 match | `TEST-VERIFIED` | Node crypto / Python test verification |
| **Backup Attestation Logic** | 10/10 unit tests pass (syntax, age $\le 60$m) | `TEST-VERIFIED` | Runner unit test suite |
| **Pre-Migration Logical Backup** | **NOT CREATED** | `HUMAN DBA REQUIRED` | Pending DBA execution on direct port 5432 |
| **Supabase PITR Retention Window**| **NOT VERIFIED** | `HUMAN DBA REQUIRED` | Pending DBA inspection in Supabase Dashboard |
| **Isolated Restore Rehearsal** | **NOT TESTED** | `UNTESTED (in current session)` | Pending DBA restore into disposable PG17 |
| **Production Dry-Run** | **NOT EXECUTED** | `EXTERNAL-DBA-VERIFIED` | Pending DBA dry-run command execution |
| **Production Apply** | **NOT AUTHORIZED** | `STRICTLY BLOCKED` | Blocked until Phases A–E pass and sign-off is complete |

### Final Operational Verdict
**`AWAITING HUMAN DBA BACKUP AND RESTORE VERIFICATION`**










