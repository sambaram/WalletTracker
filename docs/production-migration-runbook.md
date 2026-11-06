# CADELYT — Production Database Migration & Initialization Runbook

**Target Production Project Ref:** `jlocpfuhffavjrnqirnb`  
**Target Database Name:** `postgres`  
**Direct Port (Required):** `5432` (Supabase transaction pooler port `6543` is strictly prohibited)  
**Migration Sequence:** `0000_migration.sql` through `0012_enforce_lease_expiry_on_mutators.sql`  

---

## 1. Safety Architecture Overview

The dedicated CADELYT Production Migration runner implements strict defense-in-depth safeguards:

1. **Mutually Exclusive Environment Profiles:**
   - `--environment=staging` (default): strictly refuses any target containing the production project reference `jlocpfuhffavjrnqirnb`.
   - `--environment=production`: requires explicit `--environment=production`, requires `projectRef === "jlocpfuhffavjrnqirnb"`, enforces direct session port `5432`, and refuses staging endpoints.

2. **Interactive TTY & Exact Confirmation Gate:**
   - Production `--apply` aborts immediately if executed outside an interactive TTY (`process.stdin.isTTY === false`).
   - The operator must type the exact confirmation phrase:
     ```text
     CONFIRM INITIALIZE PRODUCTION jlocpfuhffavjrnqirnb
     ```
   - Any typographical discrepancy aborts execution with exit code 1.

3. **Backup Attestation Verification Engine:**
   - Requires verified Point-in-Time Recovery (PITR) enabled or an on-demand logical snapshot.
   - Attestation must include:
     - `projectRef`: exactly `jlocpfuhffavjrnqirnb`
     - `backupType`: `PITR` or `LOGICAL`
     - `recoveryWindowOrSnapshotTime`: snapshot timestamp or earliest recovery point
     - `operatorIdentity`: name or email of the attesting engineer
     - `changeTicket`: authorized change management reference
     - `attestedAt`: attestation timestamp $\le 60$ minutes old (stale attestations fail closed).

4. **Connection Mode & Locking Invariants:**
   - Direct port `5432` is mandatory for PostgreSQL session-level advisory locks (`pg_try_advisory_lock(847291038)`). Port `6543` is rejected.
   - A single physical PostgreSQL connection is reserved for the entire lifecycle: pre-inspection, advisory lock acquisition, plan verification, history table initialization, transactional migrations, and post-migration verification.

5. **Migration History Bootstrap Invariants:**
   - On a fresh database where `cadelyt_meta.migration_history` does not exist:
     - `planMigrations()` inspects `information_schema.tables` and confirms `public` has 0 application tables, classifying the database as `S1_CLEAN`.
     - In `--apply` mode, after advisory lock acquisition, `MIGRATION_HISTORY_TABLE_DDL` executes on the reserved physical session:
       ```sql
       CREATE SCHEMA IF NOT EXISTS cadelyt_meta;
       CREATE TABLE IF NOT EXISTS cadelyt_meta.migration_history (...);
       REVOKE ALL ON SCHEMA cadelyt_meta FROM PUBLIC;
       REVOKE ALL ON TABLE cadelyt_meta.migration_history FROM PUBLIC;
       ```
     - Bootstrap is idempotent (`IF NOT EXISTS`). If interrupted before completion, re-running is safe.
     - Bootstrap is followed immediately by the atomic execution of pending migrations.

6. **Post-Migration Verification Engine:**
   - Fired automatically on the reserved session after the migration sequence finishes:
     - All 9 public tables exist (`plans`, `subscriptions`, `tracked_wallets`, `wallet_activity`, `invoices`, `billing_payment_signatures`, `telegram_link_tokens`, `telegram_links`, `telegram_alert_deliveries`).
     - Exactly 13 migration history records exist in `cadelyt_meta.migration_history` matching manifest SHA-256 hashes.
     - Row-Level Security (RLS) is verified `ENABLED` (`rowsecurity = true`) across all 9 public tables.
     - Active RLS policies, triggers, and helper functions exist.
     - Audit tables (`invoices`, `billing_payment_signatures`, `wallet_activity`, `telegram_alert_deliveries`) have NO write privileges (`INSERT`/`UPDATE`/`DELETE`) granted to `anon` or `authenticated`.
   - Schema cache reload (`NOTIFY pgrst, 'reload schema';`) is dispatched **only after** verification passes.

---

## 2. Pre-Execution Checklist & Change Control

Before scheduling Production execution:

- [ ] Change management ticket approved by designated leads (e.g., `CADELYT-PROD-MIGRATE-001`).
- [ ] Direct database credentials prepared securely (stored in memory / environment variables; never checked into git or printed to logs).
- [ ] Staging verification confirmed complete: all 13 migrations passed in staging environment.
- [ ] **Independent Backup Verification (Choose Mode A or Mode B):**

---

### Backup Scope & Architecture Reference
Before performing backups, understand the precise scope of each method:

| Backup Method | Included Scope | Excluded Scope |
|---|---|---|
| **Raw `pg_dump -d postgres`** | All database schemas (`public`, `auth`, `storage`, `vault`), tables, rows, triggers, views, and functions. | Cluster-level globals (server roles/passwords, `pg_dumpall --globals-only`), `postgresql.conf` server parameters, Supabase dashboard settings, project environment variables, and binary storage file objects. |
| **Supabase CLI `supabase db dump`** | Dumps `public` schema DDL by default. | Excludes `auth`, `storage`, or data unless explicitly passed `--schema auth` or `--data`. |
| **Storage Binary Objects** | Metadata rows in `storage.objects` table. | Physical binary files in storage buckets (stored in S3-compatible blob storage, not PostgreSQL). |
| **Project Configuration & Secrets** | Database-level encrypted secret rows. | Supabase project API keys, custom SMTP credentials, edge function secrets, and Vercel environment variables. |

> **Required Backup Combination for CADELYT Initial Migration:**  
> Migrations 0000–0012 modify only the `public` application schema and `cadelyt_meta`, referencing existing rows in `auth.users`. A database-level `pg_dump` (which captures `auth.users`) combined with an active Supabase continuous WAL archiving (PITR) window provides complete recovery coverage.

---

### Mode A: Pre-Migration Logical Export (Recommended Defense-in-Depth)

#### Timestamp Semantics:
- **`logical_dump_snapshot`:** The consistent point-in-time snapshot established when `pg_dump` opens its transaction (`REPEATABLE READ`). This must be recorded at the *start* of the dump.
- **`backup_completed_at`:** The wall-clock time when `pg_dump` finishes writing the dump file. This confirms dump duration, but does *not* represent the snapshot time.
- **Runner Attestation:** When running the runner in `LOGICAL` mode, `--recovery-time` is an **operator-attested metadata field** where the operator records the `logical_dump_snapshot` timestamp. The runner validates that this field is non-empty, but does not parse binary dump internals.

> [!WARNING]
> **Operator Attestation & Archive Verification Limitations:**
> 1. An operator-supplied CLI attestation (flags `--backup-type`, `--recovery-time`, `--operator`, `--ticket`) is an attestation metadata gate, **not independent cryptographic or physical proof** that a backup exists or is restorable.
> 2. `pg_restore --list` proves archive readability at the table-of-contents metadata level, **not successful data restoration**. Full restoration can only be proven by executing a test restore into an isolated disposable PostgreSQL instance.

Execute on the DBA's secure workstation:
```bash
# 1. Record the snapshot initiation timestamp (logical_dump_snapshot)
SNAPSHOT_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# 2. Take compressed custom-format logical dump on direct port 5432
BACKUP_FILE="/secure/backups/cadelyt_prod_pre_migration_$(date +%Y%m%d_%H%M%S).dump"
pg_dump -h db.jlocpfuhffavjrnqirnb.supabase.co -p 5432 -U postgres -d postgres -F c -b -v -f "$BACKUP_FILE"
DUMP_EXIT_CODE=$?

# 3. Record completion time
BACKUP_COMPLETED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# 4. Mandatory Verification Checklist:
if [ $DUMP_EXIT_CODE -ne 0 ]; then
  echo "[FATAL] pg_dump failed with exit code $DUMP_EXIT_CODE" && exit 1
fi

test -s "$BACKUP_FILE" || { echo "[FATAL] Backup file is empty" && exit 1; }
pg_restore --list "$BACKUP_FILE" > /dev/null || { echo "[FATAL] Archive TOC invalid" && exit 1; }

# 5. Generate and store cryptographic checksum
sha256sum "$BACKUP_FILE" > "${BACKUP_FILE}.sha256"

echo "Verified logical dump created: $BACKUP_FILE"
echo "Snapshot Time (for --recovery-time): $SNAPSHOT_TIME"
echo "Completed At: $BACKUP_COMPLETED_AT"
```

---

### Mode B: Point-in-Time Recovery (PITR) Attestation

#### Timestamp Semantics:
- **`PITR recovery_time`:** The verified historical restorable timestamp supported by Supabase WAL continuous archiving. Must strictly be a timestamp *prior* to the change window.
- In **Supabase Dashboard $\to$ Project `jlocpfuhffavjrnqirnb` $\to$ Settings $\to$ Database $\to$ Backups**:
  - Confirm Point in Time Recovery (PITR) status is **Active**.
  - Note the **Earliest Restorable Point** and **Latest Restorable Point**.
  - Record a verified restorable point prior to change initiation (e.g. `2026-11-06T17:00:00Z`).

> [!WARNING]
> **WAL Archiving vs PITR Capability Limitation:**
> Successful WAL archiving in PostgreSQL catalog views (`pg_stat_archiver` reporting `archived_count > 0` and `failed_count = 0`) confirms continuous WAL shipping from the primary node to storage, **but does not independently prove a complete, valid PITR recovery capability** across base backups and WAL segments. Actual restorable recovery windows must be verified in the Supabase Dashboard by a human DBA (`HUMAN DBA REQUIRED`).

#### PITR Restore Mechanism Distinction (CRITICAL):
- **Standard In-Place PITR Restore:** **DESTRUCTIVE TO SOURCE PROJECT.** Replaces the live database state with the state at the chosen recovery timestamp.
- **Restore to a New Project (Clone / Fork):** **NON-DESTRUCTIVE.** Supabase provisions an entirely separate project instance restored to the recovery point, leaving the live Production project completely untouched for forensic analysis.
- **DBA Policy:** For non-destructive verification or recovery, always prefer **Restore to a New Project** unless an intentional full rollback of the live project is approved by change control leads.

---

### Isolated Restore Rehearsal Procedure (Mandatory for True Restore Verification)

Before declaring full backup restorability, the DBA must perform an isolated restore rehearsal into a disposable PostgreSQL 17 environment:

```bash
# 1. Start or prepare an isolated disposable PostgreSQL 17 database (e.g., local Docker or disposable RDS/Supabase branch)
DISPOSABLE_DB_PORT="5499"
DISPOSABLE_DB_NAME="cadelyt_restore_test"

# 2. Ensure NO production connection string is referenced
unset DATABASE_URL
unset PGPASSWORD

# 3. Create fresh target database on isolated instance
createdb -h 127.0.0.1 -p "$DISPOSABLE_DB_PORT" -U postgres "$DISPOSABLE_DB_NAME"

# 4. Execute test restore from verified logical dump
pg_restore -h 127.0.0.1 -p "$DISPOSABLE_DB_PORT" -U postgres -d "$DISPOSABLE_DB_NAME" \
  --no-owner --no-privileges -v "$BACKUP_FILE"

# 5. Verify restored state:
# - Check auth.users count matches production (2 records)
psql -h 127.0.0.1 -p "$DISPOSABLE_DB_PORT" -U postgres -d "$DISPOSABLE_DB_NAME" \
  -c "SELECT count(*) AS restored_auth_users FROM auth.users;"

# - Check public schema is clean (0 application tables before migration)
psql -h 127.0.0.1 -p "$DISPOSABLE_DB_PORT" -U postgres -d "$DISPOSABLE_DB_NAME" \
  -c "SELECT count(*) AS restored_public_tables FROM information_schema.tables WHERE table_schema = 'public';"

# 6. Tear down disposable database
dropdb -h 127.0.0.1 -p "$DISPOSABLE_DB_PORT" -U postgres "$DISPOSABLE_DB_NAME"
```


---

## 3. Environment Variables

Set the following environment variables in the operator's shell:

```bash
# Production Connection Credentials (never commit to git)
export PGPASSWORD="<PRODUCTION_DB_PASSWORD>"

# Production Target Allow-List Configuration
export CADELYT_PRODUCTION_ALLOWED_HOSTS="db.jlocpfuhffavjrnqirnb.supabase.co:5432,db.jlocpfuhffavjrnqirnb.supabase.co"
export CADELYT_PRODUCTION_ALLOWED_DBNAMS="postgres"
export CADELYT_PRODUCTION_ALLOWED_USERS="postgres"

# Production Backup Attestation Details (matches Mode A or Mode B above)
export CADELYT_PRODUCTION_BACKUP_TYPE="LOGICAL"                 # or "PITR"
export CADELYT_PRODUCTION_RECOVERY_TIME="$SNAPSHOT_TIME"       # e.g. "2026-11-06T17:00:00Z"
export CADELYT_PRODUCTION_OPERATOR="<dba_identity>"
export CADELYT_PRODUCTION_CHANGE_TICKET="CADELYT-PROD-MIGRATE-001"
```

> **Note on `--attested-at`:** If omitted from CLI arguments, the runner automatically defaults `--attested-at` to `Date.now()`. To pass it explicitly, provide epoch milliseconds: `--attested-at "$(date +%s%3N)"`. The attestation must be $\le 60$ minutes old.

---

## 4. Execution Step 1: Read-Only Dry Run

Always perform a dry-run first to inspect live production state and verify prerequisites:

```bash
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

If dry-run returns any error or classification other than `S1_CLEAN`, **STOP immediately**.

---

## 5. Execution Step 2: Interactive Apply

Once dry-run succeeds and final peer verification is acknowledged, execute with writes enabled:

### Option 1: Attesting Verified Logical Backup (Recommended)
```bash
npx tsx scripts/run-safe-migrations.ts \
  --environment production \
  --apply \
  --host db.jlocpfuhffavjrnqirnb.supabase.co \
  --port 5432 \
  --database postgres \
  --user postgres \
  --ticket CADELYT-PROD-MIGRATE-001 \
  --operator "<dba_identity>" \
  --backup-type LOGICAL \
  --recovery-time "$SNAPSHOT_TIME"
```

### Option 2: Attesting Active Continuous Archiving (PITR)
```bash
npx tsx scripts/run-safe-migrations.ts \
  --environment production \
  --apply \
  --host db.jlocpfuhffavjrnqirnb.supabase.co \
  --port 5432 \
  --database postgres \
  --user postgres \
  --ticket CADELYT-PROD-MIGRATE-001 \
  --operator "<dba_identity>" \
  --backup-type PITR \
  --recovery-time "2026-11-06T17:00:00Z"
```

When prompted:
```text
⚠️  PRODUCTION INITIALIZATION GATE ⚠️
This will apply migrations to the CADELYT Production Supabase database.
Target Project: jlocpfuhffavjrnqirnb

To confirm execution, type exactly:
  CONFIRM INITIALIZE PRODUCTION jlocpfuhffavjrnqirnb

> CONFIRM INITIALIZE PRODUCTION jlocpfuhffavjrnqirnb
```

### Expected Apply Output:
```text
[Safe-Migration-Runner] Profile: PRODUCTION
[Safe-Migration-Runner] Mode:    APPLY (writes enabled)
...
[APPLY COMPLETE] Successfully applied 13 migrations:
  ✓ 0000_migration.sql
  ✓ 0001_wallet_activity.sql
  ...
  ✓ 0012_enforce_lease_expiry_on_mutators.sql

=== POST-MIGRATION VERIFICATION ===
  Verification:      PASSED
  Tables Verified:   9 application tables
  RLS Security:      ENABLED ON ALL TABLES
  Policies:          18 active policies
  Triggers:          7 active triggers
```

---

## 6. Post-Execution Verification Checklist

Following execution, confirm the following in the Supabase Dashboard:

- [ ] **Table Editor:** Confirm all 9 application tables exist in `public`.
- [ ] **Database $\to$ Roles & RLS:** Confirm RLS is enabled on all tables.
- [ ] **Database $\to$ Extensions:** Confirm `cadelyt_meta.migration_history` holds 13 contiguous records.
- [ ] **PostgREST API:** Issue a test query from a staging client against public schema to ensure schema cache reloaded cleanly.
- [ ] Update change ticket (`CADELYT-PROD-MIGRATE-001`) with execution duration and timestamp.

---

## 7. Rollback & Disaster Recovery Procedures

In the event of an unexpected failure:
1. **Automatic Transactional Rollback:** Because migrations are executed inside individual transactions (`BEGIN ... COMMIT`) on a dedicated reserved session, any mid-file failure triggers an immediate `ROLLBACK`, leaving previously applied migrations cleanly recorded in `cadelyt_meta.migration_history`.
2. **Resumption:** If a failure occurs at a migration boundary (e.g., file 0005 fails), previously committed migrations (0000..0004) remain safely intact. After addressing the cause, re-running the runner cleanly resumes from file 0005.
3. **Disaster Recovery (Full Restore to Pre-Migration State):**
   - **Option A (Supabase PITR Restore):**
     - Go to **Supabase Dashboard $\to$ Project `jlocpfuhffavjrnqirnb` $\to$ Settings $\to$ Database $\to$ Backups**.
     - **Non-Destructive Procedure (Recommended):** Choose **"Restore to a new project"**. This provisions a clean clone of the database at `--recovery-time` without altering the existing production project.
     - **In-Place Restore:** If change control explicitly approves overwriting the live instance, select **"Restore to this project"**. *Caution: This replaces all database state in place.*
   - **Option B (Logical Restore from Pre-Migration Dump):**
     ```bash
     pg_restore -h db.jlocpfuhffavjrnqirnb.supabase.co -p 5432 -U postgres -d postgres --clean --if-exists cadelyt_prod_pre_migration_<timestamp>.dump
     ```
   - **Option C (Post-Launch Forward Fix):**
     - Once live users enter the application and data is populated in `tracked_wallets` or `wallet_activity`, **do not run `DROP TABLE` or `DROP COLUMN`**. Resolve schema issues via forward-fix migrations to preserve operational user data.


