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

5. **Post-Migration Verification Engine:**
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
- [ ] Database backup / PITR verified in Supabase Dashboard:
  - Navigate to: **Supabase Dashboard $\to$ Project `jlocpfuhffavjrnqirnb` $\to$ Settings $\to$ Database $\to$ Backups**.
  - Confirm Point in Time Recovery (PITR) status is **Active** with an earliest recovery point within the last 24 hours.
  - Or trigger an immediate manual snapshot and record its timestamp.
- [ ] Direct database credentials prepared securely (stored in memory / environment variables; never checked into git or printed to logs).
- [ ] Staging verification confirmed complete: all 13 migrations passed in staging environment.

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

# Production Backup Attestation Details
export CADELYT_PRODUCTION_BACKUP_TYPE="PITR"
export CADELYT_PRODUCTION_RECOVERY_TIME="2026-11-01T10:00:00Z"
export CADELYT_PRODUCTION_OPERATOR="operator-name"
export CADELYT_PRODUCTION_CHANGE_TICKET="CADELYT-PROD-MIGRATE-001"
```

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

```bash
npx tsx scripts/run-safe-migrations.ts \
  --environment production \
  --apply \
  --host db.jlocpfuhffavjrnqirnb.supabase.co \
  --port 5432 \
  --database postgres \
  --user postgres \
  --ticket CADELYT-PROD-MIGRATE-001 \
  --operator "operator-name" \
  --backup-type PITR \
  --recovery-time "2026-11-01T10:00:00Z"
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
1. Because migrations are executed inside individual transactions (`BEGIN ... COMMIT`) on a dedicated reserved session, any mid-file failure triggers an immediate `ROLLBACK`, leaving previously applied migrations cleanly recorded in `cadelyt_meta.migration_history`.
2. To restore to pre-migration clean state:
   - Go to **Supabase Dashboard $\to$ Project `jlocpfuhffavjrnqirnb` $\to$ Settings $\to$ Database $\to$ Backups**.
   - Select Point in Time Recovery (PITR) to restore to the timestamp recorded in `--recovery-time`.

