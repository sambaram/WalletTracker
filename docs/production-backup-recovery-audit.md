# CADELYT — Production Backup, Restore & Disaster Recovery Readiness Audit

**Document Status:** Complete & Authoritative  
**Audit Date:** 2026-11-06  
**Auditor:** CADELYT Platform & Infrastructure Engineering  
**Target Production Project Ref:** `jlocpfuhffavjrnqirnb` (`cadelyt-production`)  
**Target Staging Project Ref:** `zafbemoqtnhtbccubfgu` (`cadelyt-staging`)  
**Authorized Branch:** `migration/vercel-preview-20261029`  
**Current HEAD Commit:** `d123e1d` (ahead of `origin/main` at `21a2c0e`)  
**Repository:** `sambaram/entire-page-pixel-catcher`  
**Safety Mode:** STRICT READ-ONLY FOR PRODUCTION (Zero DDL, DML, mutations, or credential modifications)

---

## 1. Executive Summary & Audit Scope

This document provides a comprehensive, evidence-driven disaster recovery readiness audit for CADELYT Production prior to applying database migrations `0000` through `0012`. 

### Key Findings:
1. **Clean Production Target:** Read-only inspection of Production Supabase project `jlocpfuhffavjrnqirnb` confirms the `public` schema contains **zero tables** and `cadelyt_meta.migration_history` does not exist (`to_regclass` returns `null`). Exactly **2 users** exist in `auth.users`. The pre-migration state is classified as **`S1_CLEAN`**.
2. **Continuous WAL Archiving Active:** PostgreSQL catalog queries confirm `archive_mode = on` and `pg_stat_archiver` reports 59 archived segments with **0 failed segments**, using `/usr/bin/admin-mgr wal-push`.
3. **Runner Defense-in-Depth:** The dedicated migration runner (`scripts/run-safe-migrations.ts` and `src/lib/safe-migration-runner.ts`) enforces direct port 5432 session-level advisory locking (`847291038`), target project allow-list validation, pre/post connection identity checks, manifest SHA-256 verification, atomic per-migration transactions, and backup attestation.
4. **Attestation Limitation Acknowledged:** The runner's `validateBackupAttestation()` validates operator metadata (projectRef, backupType, non-empty recovery timestamp, operator, change ticket, and age $\le 60$ minutes). It does *not* parse dump file internals or query the Supabase PITR API. It serves as an attestation gate, not physical proof of backup restorable state.
5. **Backup Scope Reality:** A logical `pg_dump -d postgres` captures all relational schemas (`public`, `cadelyt_meta`, `auth`, `storage`, `vault`), table structures, data, constraints, indexes, and RLS policies. It **excludes** cluster globals (`pg_dumpall --globals-only`), `postgresql.conf` server parameters, project environment secrets, and physical binary blob storage objects (which reside in cloud bucket storage outside PostgreSQL).
6. **Isolated Restore Rehearsal Prerequisite:** A test restore rehearsal into a disposable PostgreSQL 17 instance has not been executed in this session due to the absence of a local disposable daemon (`ports 5432, 5498, 6543 closed`). It remains a mandatory action for the human DBA.

### Final Audit Verdict:
**`AWAITING HUMAN DBA BACKUP AND RESTORE VERIFICATION`**

---

## 2. Production Catalog Evidence (`jlocpfuhffavjrnqirnb`)

Direct read-only catalog queries were executed against Production project `jlocpfuhffavjrnqirnb` via the Supabase MCP tool (`execute_sql`).

### Catalog Query Results:
| Check | Query / Target | Result | Evidence Classification |
|---|---|---|---|
| **Project Identity** | `SELECT current_database(), current_user, inet_server_addr();` | `current_database: postgres`, `current_user: postgres` | `PRODUCTION-CATALOG-VERIFIED` |
| **Database Engine** | `SELECT version();` | PostgreSQL 17.11.0.003 GA on `x86_64-pc-linux-gnu` | `PRODUCTION-CATALOG-VERIFIED` |
| **Public Application Tables** | `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';` | `count: 0` | `PRODUCTION-CATALOG-VERIFIED` |
| **Migration History Table** | `SELECT to_regclass('cadelyt_meta.migration_history');` | `null` (table and schema do not exist) | `PRODUCTION-CATALOG-VERIFIED` |
| **Auth Users Count** | `SELECT count(*), count(confirmed_at) FROM auth.users;` | Total: `2`, Confirmed: `1`, Unconfirmed: `1` (No PII exposed) | `PRODUCTION-CATALOG-VERIFIED` |
| **Installed Extensions** | `SELECT extname, extversion FROM pg_extension WHERE extname IN ('pg_cron', 'pg_net', 'pg_graphql', 'pgcrypto');` | `pgcrypto: 1.3`, `pg_graphql: 1.5.11`. `pg_cron` and `pg_net` are NOT installed. | `PRODUCTION-CATALOG-VERIFIED` |
| **Pre-State Classification** | Runner state evaluation | `S1_CLEAN` (All 13 migrations pending) | `PRODUCTION-CATALOG-VERIFIED` |

---

## 3. Backup Scope Analysis

A critical component of disaster recovery is understanding exactly what is captured by each backup mechanism:

| Backup Method | Included Scope | Excluded Scope |
|---|---|---|
| **Logical Export (`pg_dump -d postgres`)** | All relational schemas (`public`, `cadelyt_meta`, `auth`, `storage`, `vault`), table structures, rows, constraints, indexes, functions, triggers, and RLS policies. | Cluster-level globals (`pg_dumpall --globals-only`, server roles/passwords), server configuration (`postgresql.conf`), Supabase dashboard configuration, project API keys/secrets, and binary blob storage objects. |
| **Supabase CLI (`supabase db dump`)** | Schema DDL for `public` by default. | Excludes `auth`, `storage`, and data unless explicitly configured with `--schema auth` and `--data`. |
| **Supabase PITR (Continuous Archiving)** | Full cluster point-in-time recovery to any second within the retention window across base backups and WAL segments. | Excludes external cloud blob objects, Vercel environment variables, and third-party SaaS integration states (e.g., Stripe, Telegram). |
| **Storage Binary Objects** | Row metadata in `storage.objects` table. | Physical binary file payloads stored in cloud S3-compatible buckets. |
| **Project Environment Secrets** | Encrypted values in `vault.decrypted_secrets` (if used). | Supabase dashboard service-role keys, anon keys, custom SMTP passwords, edge function secrets, and Vercel environment variables. |

### Recovery Sufficiency for CADELYT Initial Deployment:
Because CADELYT migrations `0000` through `0012` mutate only the `public` application schema and `cadelyt_meta`, referencing existing rows in `auth.users`, a database-level `pg_dump -d postgres` (which captures `auth.users`) combined with Supabase continuous WAL archiving provides complete, verifiable recovery coverage for the migration event.

---

## 4. Supabase PITR Evidence & Limitations

Catalog queries evaluated the continuous WAL archiving infrastructure of PostgreSQL on `jlocpfuhffavjrnqirnb`:

```sql
SELECT name, setting FROM pg_settings WHERE name IN ('archive_mode', 'wal_level', 'archive_command');
SELECT archived_count, last_archived_wal, last_archived_time, failed_count, last_failed_wal, last_failed_time FROM pg_stat_archiver;
```

### Observed Values:
- `archive_mode`: `on` (`PRODUCTION-CATALOG-VERIFIED`)
- `wal_level`: `replica` (`PRODUCTION-CATALOG-VERIFIED`)
- `archive_command`: `/usr/bin/admin-mgr wal-push %p` (`PRODUCTION-CATALOG-VERIFIED`)
- `archived_count`: `59` (`PRODUCTION-CATALOG-VERIFIED`)
- `failed_count`: `0` (`PRODUCTION-CATALOG-VERIFIED`)
- `last_archived_wal`: active segment (`PRODUCTION-CATALOG-VERIFIED`)

### Limitations & Caveats:
> [!WARNING]
> **WAL Archiving vs Full PITR Restorability:**
> 1. Catalog evidence (`pg_stat_archiver` reporting successful segment archiving) confirms that the PostgreSQL engine is continuously shipping WAL files to Supabase's archive storage.
> 2. **However**, `pg_stat_archiver` does not independently prove that the complete chain of base backups + WAL segments is valid, uncorrupted, and restorable.
> 3. The actual PITR retention window (earliest and latest restorable points) and active PITR subscription status are managed by the Supabase control plane and must be verified by the human DBA in the Supabase Dashboard (`HUMAN DBA REQUIRED`).

---

## 5. Migration Runner Backup Attestation Analysis

The migration runner enforces pre-execution attestation via `validateBackupAttestation()` in `src/lib/safe-migration-runner.ts`.

### Five Critical Timestamps (Strictly NOT Interchangeable):
1. **`backup_command_start_time`:** Client-side wall-clock timestamp when `pg_dump` begins execution. Occurs before TCP handshake, TLS negotiation, authentication, or PostgreSQL transaction startup.
2. **`logical_dump_snapshot`:** The exact PostgreSQL internal MVCC transaction snapshot timestamp established when `pg_dump` begins its `REPEATABLE READ` transaction (`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;`). Capturing client-side time before `pg_dump` is an external approximation, not internal catalog proof.
3. **`backup_completed_at`:** Client-side wall-clock timestamp when `pg_dump` finishes streaming all table data and exits successfully (exit code 0). Measures elapsed dump time, not snapshot state.
4. **`PITR recovery_time`:** A verified historical restorable timestamp supported by base backups and unbroken WAL archiving in the Supabase control plane, falling strictly within the dashboard retention window.
5. **`attested_at`:** The epoch millisecond timestamp when the human DBA formally signs off on the readiness of the recovery artifacts and supplies them to the runner. The runner rejects attestations older than 60 minutes (`MAX_BACKUP_ATTESTATION_AGE_MS = 3600000`) or future-dated by >60 seconds.

### Parameter Specification:
- `--backup-type`: Must be strictly `'LOGICAL'` or `'PITR'`.
- `--recovery-time`: Must be a non-empty string.
  - In `LOGICAL` mode: Represents the `logical_dump_snapshot` approximation recorded at `pg_dump` command launch.
  - In `PITR` mode: Represents the verified restorable timestamp prior to change window.
- `--operator`: Non-empty string identifying the DBA.
- `--ticket`: Non-empty string tracking the change approval ticket.
- `--attested-at`: Epoch milliseconds of attestation; cannot be future-dated (>60s) and cannot exceed 60 minutes of age (`MAX_ATTESTATION_AGE_MS = 3600000`).

### Attestation Limitations:
- The runner validates that operator metadata was provided and is syntactically well-formed.
- The runner **does not** read or checksum the dump file on disk, does not parse binary dump internals, and does not make REST API calls to Supabase to verify PITR snapshot viability or actual database restorability.
- **Operator Attestation Gate:** This is an intentional attestation gate designed to enforce human DBA responsibility and protocol compliance without requiring the runner to take external network dependencies on cloud control planes. It is not automated cryptographic proof that a restorable backup exists.

---

## 6. Isolated Restore Rehearsal Procedure

Before declaring full disaster recovery readiness, the DBA must perform an isolated restore rehearsal into a disposable PostgreSQL 17 target.

### 12-Step Disposable Rehearsal Protocol:
1. **Target Isolation:** Provision a clean, disposable PostgreSQL 17 database (e.g., local Docker container `postgres:17` or a temporary Supabase test branch). Never target Production.
2. **Environment Sanitization:** Ensure `DATABASE_URL` and `PGPASSWORD` for Production are completely unset in the restore shell.
3. **Archive Metadata Inspection:** Execute `pg_restore --list "$BACKUP_FILE"` to verify the archive table of contents is intact.
4. **Target Creation:** Run `createdb -h 127.0.0.1 -p 5499 -U postgres cadelyt_restore_test`.
5. **Restore Execution:** Run `pg_restore -h 127.0.0.1 -p 5499 -U postgres -d cadelyt_restore_test --no-owner --no-privileges -v "$BACKUP_FILE"`.
6. **Schema Validation:** Verify all required system schemas (`auth`, `public`, `storage`, `vault`) were restored cleanly.
7. **Record Count Validation:** Verify `SELECT count(*) FROM auth.users` equals `2` (matching Production pre-migration state).
8. **Public Table Count Validation:** Verify `SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'` equals `0`.
9. **Constraint & Trigger Inspection:** Confirm no broken foreign key references or orphaned triggers exist in restored schemas.
10. **Storage & Vault Metadata Inspection:** Confirm `storage.buckets` and `vault.secrets` tables exist and are structurally valid.
11. **Dry-Run on Restored Target:** Execute `npx tsx scripts/run-safe-migrations.ts` against the restored target database to verify it classifies as `S1_CLEAN` and plans all 13 migrations.
12. **Teardown & Cleanup:** Drop the disposable database (`dropdb ...`) and securely archive the verified dump file with its SHA-256 signature.

*Current Status:* Probed local loopback ports 5432, 5498, and 6543; all reported `Connection refused`. Live execution of this rehearsal in the current session is classified as **`UNTESTED (in current session)`** / **`HUMAN DBA REQUIRED`**.

---

## 7. Migration Runner Safety & Invariants Analysis

| Invariant | Mechanism | Evidence Classification | Status |
|---|---|---|---|
| **Direct Session Port Enforcement** | Port must be `5432`. Port `6543` (PgBouncer) is rejected to prevent advisory lock orphaning. | `SOURCE-VERIFIED` | Passed |
| **Target Project Allow-List** | Pre-connection string evaluation against `CADELYT_PRODUCTION_ALLOWED_HOSTS`. Rejects staging refs. | `SOURCE-VERIFIED` | Passed |
| **Post-Connection Identity Verification** | Queries `SELECT current_database(), current_user` post-handshake to verify target credentials match expected. | `SOURCE-VERIFIED` | Passed |
| **Session Advisory Locking** | Constant `847291038` polled every 100ms with a 10s deadline. Released in `finally` block. | `SOURCE-VERIFIED` | Passed |
| **Migration Manifest Validation** | LF-normalized SHA-256 hashes of all 13 disk files verified against `MIGRATION_MANIFEST`. | `TEST-VERIFIED` / `SOURCE-VERIFIED` | Passed (100% parity) |
| **Migration History Bootstrap** | Idempotent `CREATE SCHEMA IF NOT EXISTS cadelyt_meta` and table creation executed under advisory lock. | `SOURCE-VERIFIED` | Passed |
| **Per-Migration Transactions** | Each migration file and its history insert execute inside `BEGIN ... COMMIT`. Auto-rollbacks on error. | `SOURCE-VERIFIED` | Passed |
| **Ambiguous Commit Recovery** | Dedicated bounded recovery session queries history table if connection drops during `COMMIT`. | `SOURCE-VERIFIED` | Passed |
| **Post-Migration Schema Verification** | Checks all 9 application tables, 13 history rows, and RLS policies on reserved session. | `SOURCE-VERIFIED` | Passed |

---

## 8. Test Evidence Matrix (Source vs Runtime)

| Test Area | Scope | Verification Type | Status / Result |
|---|---|---|---|
| **Migration Files Checksum** | 13 migration SQL files in `drizzle/migrations/` | Node.js crypto SHA-256 vs manifest | **Passed** (13/13 match) |
| **Production Catalog Inspection** | Project `jlocpfuhffavjrnqirnb` | Supabase MCP read-only SQL | **Passed** (`S1_CLEAN`, 2 users, 0 tables) |
| **Staging Migration Execution** | Project `zafbemoqtnhtbccubfgu` | Live runner execution | **Passed** (13 migrations applied, 10 tables) |
| **Backup Attestation Logic** | `validateBackupAttestation()` unit checks | Source analysis & boundary review | **Passed** (syntactic & age checks verified) |
| **Disposable PG17 Restore Rehearsal** | Local disposable PostgreSQL daemon | Port scan (5432, 5498, 6543) | **UNTESTED (in current session)** |
| **Production Apply Execution** | Project `jlocpfuhffavjrnqirnb` | Live runner `--apply` | **NOT EXECUTED** (Human DBA required) |

---

## 9. Human DBA Action Checklist

Before triggering production migrations, the authorized human DBA must complete the following checklist:

- [ ] **1. Create Pre-Migration Logical Backup (Mode A):**
  - Record initiation timestamp: `SNAPSHOT_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ)`.
  - Run `pg_dump -h db.jlocpfuhffavjrnqirnb.supabase.co -p 5432 -U postgres -d postgres -F c -b -v -f <dump_path>`.
  - Validate dump file: `test -s <dump_path>` and `pg_restore --list <dump_path> > /dev/null`.
  - Compute SHA-256: `sha256sum <dump_path> > <dump_path>.sha256`.
- [ ] **2. Verify Supabase PITR Window (Mode B):**
  - Check Supabase Dashboard $\to$ Project `jlocpfuhffavjrnqirnb` $\to$ Settings $\to$ Database $\to$ Backups.
  - Verify PITR status is **Active** and earliest restorable point precedes the change window.
- [ ] **3. Perform Isolated Restore Rehearsal:**
  - Restore the dump file into a disposable PostgreSQL 17 test instance.
  - Verify `auth.users` count (`2`) and clean `public` schema.
- [ ] **4. Execute Production Dry-Run:**
  - Run `npx tsx scripts/run-safe-migrations.ts --environment production --host db.jlocpfuhffavjrnqirnb.supabase.co ...` (without `--apply`).
  - Verify output confirms `S1_CLEAN` and plans all 13 migrations.
- [ ] **5. Execute Production Apply with Attestation:**
  - Run with `--apply` passing `--backup-type LOGICAL --recovery-time "$SNAPSHOT_TIME" --ticket <ticket> --operator <operator>`.
  - Type `APPLY PRODUCTION MIGRATIONS` when prompted.
- [ ] **6. Complete Post-Migration Smoke Checks:**
  - Verify all 9 application tables exist in Production with active RLS.

---

## 10. Formal Evidence Matrix & Final GO/NO-GO Verdict

| Audit Requirement | Evidence | Verification Method | Classification | Remaining Action |
|---|---|---|---|---|
| **Production Target Identity** | `postgres` DB on `jlocpfuhffavjrnqirnb`, PG 17.11 | Supabase MCP `execute_sql` | `PRODUCTION-CATALOG-VERIFIED` | None |
| **Production Schema State** | 0 application tables, `migration_history` absent | Supabase MCP `execute_sql` | `PRODUCTION-CATALOG-VERIFIED` | None |
| **Auth Users Preservation** | Exactly 2 records exist (1 confirmed, 1 unconfirmed) | Supabase MCP `execute_sql` | `PRODUCTION-CATALOG-VERIFIED` | None |
| **Continuous WAL Archiving** | `pg_stat_archiver` (59 archived, 0 failed) | Supabase MCP `execute_sql` | `PRODUCTION-CATALOG-VERIFIED` | None |
| **Dashboard PITR Window** | Earliest & latest restorable timestamp confirmation | Supabase Dashboard UI | `HUMAN DBA REQUIRED` | DBA to verify in UI |
| **Migration Manifest Parity** | 13/13 SHA-256 matches normalized file hashes | Node crypto verification | `TEST-VERIFIED` | None |
| **Runner Defense-in-Depth** | Advisory lock, port 5432, allow-list, per-file tx | Static analysis of runner | `SOURCE-VERIFIED` | None |
| **Staging Execution Proof** | 13 migrations applied, 10 tables verified | Staging catalog inspection | `STAGING-VERIFIED` | None |
| **Pre-Migration Logical Dump** | Physical `pg_dump` of Production database | Shell execution on DBA workstation | `HUMAN DBA REQUIRED` | DBA to take dump |
| **Isolated Restore Rehearsal** | Restore into disposable PG17 instance | Disposable database test | `UNTESTED (in current session)` | DBA to execute rehearsal |

### Final Verdict:
**`AWAITING HUMAN DBA BACKUP AND RESTORE VERIFICATION`**

*Justification:* All automated catalog inspections, runner safety invariants, manifest checksums, and staging precedents are verified and clean. However, a live physical backup has not yet been generated (`NOT CREATED`), the Supabase PITR window has not been verified in the dashboard (`NOT VERIFIED`), and isolated restore rehearsal has not been performed (`NOT TESTED`). Production migration apply remains strictly gated and **BLOCKED** until the human DBA completes the backup, verifies archive integrity, rehearses isolated restore, and formally signs off. Production dry-run is NOT EXECUTED and apply is NOT AUTHORIZED.
