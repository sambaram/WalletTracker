# CADELYT — Production DBA Backup & Recovery Verification Handoff

**Document Status:** Ready for Human DBA Execution  
**Target Production Project Ref:** `jlocpfuhffavjrnqirnb` (`cadelyt-production`)  
**Target Host:** `db.jlocpfuhffavjrnqirnb.supabase.co:5432`  
**Region:** `ap-southeast-2` (Sydney, Australia)  
**Database Engine:** PostgreSQL 17.11.0.003 GA  
**Base Repository Commit:** `f204091`  
**Authorized Branch:** `migration/vercel-preview-20261029`  
**Current Gate Status:** **`AWAITING HUMAN DBA BACKUP AND RESTORE VERIFICATION`**

---

## 1. Required Role, Authority & Change Governance

- **Authorized Role:** Production Database Administrator (DBA) / Designated Platform Infrastructure Lead.
- **Change Governance:** Execution must be conducted under an approved Production Change Management Ticket (e.g. `CADELYT-PROD-MIGRATE-001`).
- **Safety Boundary:** Production remains strictly **READ-ONLY** until all recovery prerequisites (Phases A through E) are verified, documented, and formally signed off in Section 9 of this handoff document.
- **Strict Block on Apply:** Production `--apply` execution is **STRICTLY BLOCKED** until the DBA completes physical backup generation, archive verification, isolated restore rehearsal, PITR window inspection, and read-only dry-run.

---

## 2. Backup Scope & Architectural Boundaries

Before taking backups, the DBA must verify and account for the scope of each recovery mechanism:

| Backup Method | Included Scope | Excluded Scope |
|---|---|---|
| **Raw `pg_dump -d postgres`** | All database relational schemas (`public`, `cadelyt_meta`, `auth`, `storage`, `vault`), table structures, rows, constraints, indexes, functions, triggers, and RLS policies. | Cluster-level globals (`pg_dumpall --globals-only`, server roles/passwords), server parameters (`postgresql.conf`), Supabase dashboard configuration, project API keys/secrets, and binary blob storage objects. |
| **Supabase CLI (`supabase db dump`)** | Schema DDL for `public` by default. | Excludes `auth`, `storage`, and data unless explicitly configured with `--schema auth` and `--data`. |
| **Supabase PITR (Continuous Archiving)** | Full cluster point-in-time recovery to any second within retention window across base backups and unbroken WAL stream. | Excludes physical blob storage files, Vercel environment variables, and third-party SaaS integration states (e.g. Stripe, Telegram). |
| **Storage Binary Objects** | Row metadata in `storage.objects` table. | Physical binary file payloads stored in cloud S3-compatible buckets outside PostgreSQL. |
| **Project Environment Secrets** | Encrypted values in `vault.decrypted_secrets` (if used). | Supabase dashboard service-role keys, anon keys, custom SMTP passwords, edge function secrets, and Vercel environment variables. |

> [!WARNING]
> **DBA Schema Verification Requirement:**
> The DBA must inspect the actual dump contents using `pg_restore --list` to verify that all intended schemas (`public`, `auth`, `storage`, `vault`) are present in the archive, rather than assuming cloud-managed schemas were automatically dumped.

---

## 3. Timestamp Semantics & Attestation Limitations

The disaster recovery workflow references five distinct timestamps. **These timestamps are strictly NOT interchangeable:**

1. **`backup_command_start_time`:** Client-side wall-clock timestamp when `pg_dump` begins execution. Occurs before TCP handshake, TLS negotiation, authentication, or PostgreSQL transaction startup.
2. **`logical_dump_snapshot`:** The exact PostgreSQL internal MVCC transaction snapshot timestamp established when `pg_dump` begins its `REPEATABLE READ` transaction (`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ;`). Capturing client-side time before `pg_dump` is an external approximation, not internal catalog proof.
3. **`backup_completed_at`:** Client-side wall-clock timestamp when `pg_dump` finishes streaming all table data and exits successfully (exit code 0). Measures elapsed dump time, not snapshot state.
4. **`PITR recovery_time`:** A verified historical restorable timestamp supported by base backups and unbroken WAL archiving in the Supabase control plane, falling strictly within the dashboard retention window.
5. **`attested_at`:** The epoch millisecond timestamp when the human DBA formally signs off on the readiness of the recovery artifacts and supplies them to the runner. The runner rejects attestations older than 60 minutes (`MAX_BACKUP_ATTESTATION_AGE_MS = 3600000`) or future-dated by >60 seconds.

> [!CAUTION]
> **Migration Runner Attestation Limitation:**
> The migration runner (`src/lib/safe-migration-runner.ts`) accepts the string provided in `--recovery-time` as an **operator-attested metadata field**. The runner validates that `--recovery-time` is non-empty, well-formed, and that `--attested-at` is within the 60-minute freshness window, but **does not parse binary dump internals**, inspect PostgreSQL MVCC transaction logs, or query the Supabase control plane API. It is an operator-enforcement gate, not an automated proof of backup integrity or restorability.

---

## 4. Phase A: Logical Backup Creation

Execute on the DBA's secure workstation. Never store credentials in shell history, unencrypted scripts, or git repositories.

```bash
# 1. Prepare environment securely in memory (do not log)
export PGPASSWORD="<PRODUCTION_DB_PASSWORD>"

# 2. Record external command start timestamp (approximation of snapshot window)
CMD_START_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# 3. Define secure backup file destination
BACKUP_DIR="/secure/backups/cadelyt_production"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
BACKUP_FILE="${BACKUP_DIR}/cadelyt_prod_pre_migration_$(date +%Y%m%d_%H%M%S).dump"

# 4. Take compressed custom-format logical dump on direct port 5432
pg_dump -h db.jlocpfuhffavjrnqirnb.supabase.co -p 5432 -U postgres -d postgres -F c -b -v -f "$BACKUP_FILE"
DUMP_EXIT_CODE=$?

# 5. Record completion timestamp
BACKUP_COMPLETED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
```

---

## 5. Phase B: Backup Integrity Inspection & Storage

Before relying on the backup, the DBA must verify its physical and structural integrity:

```bash
# 1. Verify exit code was clean (0)
if [ $DUMP_EXIT_CODE -ne 0 ]; then
  echo "[FATAL] pg_dump failed with exit code $DUMP_EXIT_CODE" && exit 1
fi

# 2. Verify dump file is non-empty
if [ ! -s "$BACKUP_FILE" ]; then
  echo "[FATAL] Dump file is empty or missing" && exit 1
fi

# 3. Verify archive Table of Contents (TOC) readability
pg_restore --list "$BACKUP_FILE" > /dev/null
if [ $? -ne 0 ]; then
  echo "[FATAL] Archive TOC is corrupted or unreadable" && exit 1
fi

# 4. Verify auth and public schemas exist in TOC
pg_restore --list "$BACKUP_FILE" | grep -q "SCHEMA - auth" || echo "[WARN] auth schema TOC entry not detected"
pg_restore --list "$BACKUP_FILE" | grep -q "SCHEMA - public" || echo "[WARN] public schema TOC entry not detected"

# 5. Generate and record cryptographic SHA-256 hash
sha256sum "$BACKUP_FILE" > "${BACKUP_FILE}.sha256"
BACKUP_SHA256="$(awk '{print $1}' "${BACKUP_FILE}.sha256")"

# 6. Secure file permissions
chmod 400 "$BACKUP_FILE"
chmod 400 "${BACKUP_FILE}.sha256"

echo "=== PHASE B COMPLETE ==="
echo "Artifact: $BACKUP_FILE"
echo "SHA-256:  $BACKUP_SHA256"
echo "Start:    $CMD_START_TIME"
echo "End:      $BACKUP_COMPLETED_AT"
```

> [!WARNING]
> **`pg_restore --list` proves archive metadata readability, NOT data restorability.** Data restoration must be proven in Phase C.

---

## 6. Phase C: Isolated Restore Rehearsal (Disposable Environment)

The DBA must execute a test restore into an isolated disposable PostgreSQL 17 environment to verify full schema and row restorability:

```bash
# 1. Target Isolation: Prepare disposable PostgreSQL 17 target (Docker or disposable DB)
DISPOSABLE_DB_PORT="5499"
DISPOSABLE_DB_NAME="cadelyt_restore_test"

# 2. Environment Sanitization: Ensure NO production connection string is referenced
unset DATABASE_URL
unset PGPASSWORD

# 3. Create fresh target database on isolated instance
createdb -h 127.0.0.1 -p "$DISPOSABLE_DB_PORT" -U postgres "$DISPOSABLE_DB_NAME"

# 4. Execute test restore from verified logical dump
pg_restore -h 127.0.0.1 -p "$DISPOSABLE_DB_PORT" -U postgres -d "$DISPOSABLE_DB_NAME" \
  --no-owner --no-privileges -v "$BACKUP_FILE"
RESTORE_EXIT_CODE=$?

# 5. Verify restored state:
# - Check auth.users count matches production (exactly 2 records)
RESTORED_AUTH_USERS=$(psql -h 127.0.0.1 -p "$DISPOSABLE_DB_PORT" -U postgres -d "$DISPOSABLE_DB_NAME" \
  -t -A -c "SELECT count(*) FROM auth.users;")

# - Check public schema is clean (0 application tables before migration)
RESTORED_PUBLIC_TABLES=$(psql -h 127.0.0.1 -p "$DISPOSABLE_DB_PORT" -U postgres -d "$DISPOSABLE_DB_NAME" \
  -t -A -c "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public';")

echo "Restored auth.users count:     $RESTORED_AUTH_USERS (expected: 2)"
echo "Restored public tables count:  $RESTORED_PUBLIC_TABLES (expected: 0)"

if [ "$RESTORED_AUTH_USERS" != "2" ] || [ "$RESTORED_PUBLIC_TABLES" != "0" ]; then
  echo "[FATAL] Restore rehearsal validation failed!" && exit 1
fi

# 6. Tear down disposable test database
dropdb -h 127.0.0.1 -p "$DISPOSABLE_DB_PORT" -U postgres "$DISPOSABLE_DB_NAME"
echo "=== PHASE C REHEARSAL PASSED ==="
```

---

## 7. Phase D: PITR Retention Verification

In **Supabase Dashboard $\to$ Project `jlocpfuhffavjrnqirnb` $\to$ Settings $\to$ Database $\to$ Backups**:
1. Confirm Point in Time Recovery (PITR) status is **Active**.
2. Record the **Earliest Restorable Point** and **Latest Restorable Point**.
3. Record a restorable timestamp prior to change window initiation (e.g. `2026-11-06T17:00:00Z`).

> [!IMPORTANT]
> **PITR Restore Semantics:**
> - **Restore to a New Project (Clone / Fork):** NON-DESTRUCTIVE. Supabase provisions a clean duplicate project at the recovery timestamp, leaving the live Production instance untouched. Always prefer this option for forensic rollback.
> - **In-Place PITR Restore:** DESTRUCTIVE. Overwrites the live database in place. Requires explicit change authority.

---

## 8. Phase E: Production Read-Only Dry-Run

Verify target identity, advisory locking, and migration manifest compatibility against live Production:

```bash
# 1. Configure shell environment
export PGPASSWORD="<PRODUCTION_DB_PASSWORD>"
export CADELYT_PRODUCTION_ALLOWED_HOSTS="db.jlocpfuhffavjrnqirnb.supabase.co:5432,db.jlocpfuhffavjrnqirnb.supabase.co"
export CADELYT_PRODUCTION_ALLOWED_DBNAMS="postgres"
export CADELYT_PRODUCTION_ALLOWED_USERS="postgres"

# 2. Execute dry-run
npx tsx scripts/run-safe-migrations.ts \
  --environment production \
  --dry-run \
  --host db.jlocpfuhffavjrnqirnb.supabase.co \
  --port 5432 \
  --database postgres \
  --user postgres
```

### Expected Dry-Run Output:
- **Target Database Identity:** `db_name=postgres`, `has_auth=PRESENT`, `has_uid=PRESENT`.
- **Classification:** `S1_CLEAN` (clean database with Supabase auth prerequisites).
- **Pending Migrations:** Exactly 13 migrations (`0000` through `0012`).
- **Dry-run status:** `[DRY-RUN COMPLETE] No database modifications were made.`

---

## 9. Human DBA Execution Sign-Off Template

The authorized human DBA must complete and sign off on this ledger section before Phase F (`--apply`) may be executed. **Do not fabricate or pre-fill these values:**

```text
================================================================================
CADELYT PRODUCTION MIGRATION — HUMAN DBA PRE-APPLY SIGN-OFF LEDGER
================================================================================
1. Production Project Ref:       jlocpfuhffavjrnqirnb
2. Change Approval Ticket:       [ UNFILLED - HUMAN DBA REQUIRED ]
3. DBA Identity:                 [ UNFILLED - HUMAN DBA REQUIRED ]
4. Attestation Timestamp:        [ UNFILLED - HUMAN DBA REQUIRED ]
5. Logical Backup File Path:     [ UNFILLED - HUMAN DBA REQUIRED ]
6. Backup File SHA-256 Checksum: [ UNFILLED - HUMAN DBA REQUIRED ]
7. Archive TOC Inspection:       [ UNFILLED - PENDING PHASE B ] (e.g. PASSED)
8. Isolated Restore Rehearsal:   [ UNFILLED - PENDING PHASE C ] (e.g. PASSED - 2 users, 0 tables)
9. PITR Retention Range:         [ UNFILLED - PENDING PHASE D ] (Earliest: ... Latest: ...)
10. Dry-Run Output Status:       [ UNFILLED - PENDING PHASE E ] (e.g. S1_CLEAN - 13 pending)
11. Formal Apply Authorization:  [ BLOCKED / PENDING ALL RECOVERY GATES ]
================================================================================
```

---

## 10. Phase F: Production Apply Command (STRICTLY GATED)

> [!CAUTION]
> **DO NOT EXECUTE UNTIL SECTION 9 IS FULLY SIGNED OFF.**  
> Execution applies 13 transactional migrations to CADELYT Production.

When authorized, execute:
```bash
npx tsx scripts/run-safe-migrations.ts \
  --environment production \
  --apply \
  --host db.jlocpfuhffavjrnqirnb.supabase.co \
  --port 5432 \
  --database postgres \
  --user postgres \
  --ticket "<VERIFIED_CHANGE_TICKET>" \
  --operator "<VERIFIED_DBA_IDENTITY>" \
  --backup-type LOGICAL \
  --recovery-time "<VERIFIED_CMD_START_TIME>"
```

Type `CONFIRM INITIALIZE PRODUCTION jlocpfuhffavjrnqirnb` when prompted.
