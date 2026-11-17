# CADELYT — Release Rollback Plan

In the event of an unrecoverable failure during Preview, Staging, or Production release, execute the following standardized rollback protocol.

---

## 1. Application Layer Rollback (Vercel)

### Instant Deployment Rollback
Vercel maintains immutable deployments for every build. To roll back an application deployment instantly:
1. Navigate to **Vercel Dashboard $\to$ Deployments**.
2. Identify the last known stable deployment:
   - Base Stable Deployment: `dpl_6xqbGn7hG36YNMuWJYQByBnek1E5` (Commit: `68e8395`)
3. Click the three dots ($\dots$) and select **Promote to Production** / **Rollback to this deployment**.
4. Propagation time: Instantaneous (< 5 seconds worldwide via Vercel Edge Network).

---

## 2. Database Rollback Protocols & Architecture

> [!IMPORTANT]
> **Architectural Distinction:**
> - **In-Flight Transaction Rollback:** When `safe-migration-runner` executes an individual migration, it wraps the DDL and history recording in an atomic transaction (`BEGIN ... COMMIT`). If a migration fails before `COMMIT`, the runner automatically executes `ROLLBACK;`. The database remains clean at the previous migration state, and no history entry is written.
> - **Already-Committed Migrations:** The `safe-migration-runner` is strictly forward-only and additive. It does **not** provide an automated "down" rollback command for migrations that have already successfully committed.
> - **Post-Commit Remediation:** Reversing an already-committed migration requires either:
>   1. Executing manual compensating SQL scripts (detailed below) to drop created objects and remove the sequence from `cadelyt_meta.migration_history`.
>   2. Applying forward compensating migrations.
>   3. Restoring from a Supabase Point-In-Time-Recovery (PITR) backup or physical snapshot.

If a database defect requires manually rolling back recent committed migrations on Staging:

### Rollback Safety & Invariant Rules
1. **Execution Ordering:** Compensating scripts MUST be executed in strictly reverse sequence order: Migration 0017 $\to$ Migration 0016 $\to$ Migration 0015 $\to$ Migration 0014.
2. **Migration History Implications:** Deleting a sequence record from `cadelyt_meta.migration_history` signals to `safe-migration-runner` that the migration is unapplied. On the next `npm run migrate:apply`, the runner will automatically re-execute any pending migration.
3. **Contiguity Enforcement:** The `safe-migration-runner` validates that history forms a contiguous prefix of `MIGRATION_MANIFEST`. Deleting an intermediate migration (e.g. sequence 16 while sequence 17 remains) will cause the runner to fail-closed with classification `S4_CORRUPT`.
4. **Data vs Schema Recovery:** Compensating scripts only adjust DDL definitions (functions, triggers, tables). They do NOT revert mutated table data. Any disaster recovery involving corrupted application state requires Supabase Point-in-Time Recovery (PITR) or full snapshot restore.

### Rollback SQL Script for 0017 (Service-Role Activity Ingestion):
```sql
-- ROLLBACK: 0017_service_role_activity_ingestion.sql
-- Precondition: Service-role ingestion is stopped; sequence 17 committed.
-- Postcondition: 0017 functions dropped; sequence 17 removed from history.
-- WARNING: Re-instates previous wallet_activity_set_owner from 0005 if needed,
-- or drop trigger if disabling activity writes temporarily.
drop function if exists public.is_trusted_writer_session() cascade;
-- Re-apply 0005 wallet_activity_set_owner definition if reverting to 0005 state:
-- (or restore from 0005_fix_trigger_helper_execute_and_search_path.sql)

delete from cadelyt_meta.migration_history where sequence = 17;
```

### Rollback SQL Script for 0016 (Billing Quota & Entitlement Hardening):
```sql
-- ROLLBACK: 0016_billing_quota_entitlement_hardening.sql
-- Precondition: Sequence 17 already rolled back; sequence 16 is latest in history.
-- Postcondition: Reverts enforce_wallet_limit to 0003 state.
drop function if exists public.enforce_wallet_limit() cascade;
-- Re-create previous trigger function from 0003_harden_wallet_limit_and_owner_guard.sql

delete from cadelyt_meta.migration_history where sequence = 16;
```

### Rollback SQL Script for 0015 (Distributed Cron Lease):
```sql
-- ROLLBACK: 0015_cron_lease.sql
-- Precondition: Sequence 17 and 16 rolled back; cron jobs paused on Vercel.
-- Postcondition: cron_locks table and lease RPCs dropped.
drop function if exists public.renew_cron_lease(text, text, integer);
drop function if exists public.release_cron_lease(text, text);
drop function if exists public.acquire_cron_lease(text, text, integer);
drop table if exists public.cron_locks cascade;

delete from cadelyt_meta.migration_history where sequence = 15;
```

### Safety Note on Fail-Closed Behavior:
The application code in `cron-endpoint.server.ts` is explicitly built with a **pool-safe fail-closed policy**:
- If `acquire_cron_lease` is dropped or returns `PGRST202` / `PGRST204` or connection failure, the endpoint strictly returns `503 lease_unavailable` and refuses to run cron sync.
- It intentionally does NOT fall back to Migration 0014 session-level advisory locks because session locks across separate PostgREST HTTP requests are not safe behind transaction poolers (Supavisor/pgBouncer).
- This guarantees zero split-brain executions or concurrent cron corruption during or after rollback.

---

## 3. Database Rollback Protocol (Migration 0014)

```sql
-- ROLLBACK: 0014_cron_sync_advisory_lock.sql
drop function if exists public.release_cron_sync_lock(bigint);
drop function if exists public.try_cron_sync_lock(bigint);

delete from cadelyt_meta.migration_history where sequence = 14;
```

---

## 4. Emergency Kill Switches

1. **Disable Scheduled Cron Monitoring:**
   - In Vercel Project Settings $\to$ Crons $\to$ Pause Cron Jobs.
   - Alternatively, rotate or clear `LOVABLE_CRON_SECRET` in Vercel Environment Variables.
2. **Disable Payment Submission:**
   - Set `SOLANA_TREASURY_WALLET` to empty or an unroutable address in Vercel environment variables; `billing.functions.ts` will reject invoice creation with a clear configuration notice.
