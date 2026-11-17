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

### Rollback SQL Script for 0017 (Service-Role Activity Ingestion):
```sql
-- ROLLBACK: 0017_service_role_activity_ingestion.sql
drop trigger if exists set_wallet_activity_owner on public.wallet_activity;
drop function if exists public.wallet_activity_set_owner();
drop policy if exists "wallet_activity_service_role_insert" on public.wallet_activity;
drop function if exists public.is_trusted_service_role();

delete from cadelyt_meta.migration_history where sequence = 17;
```

### Rollback SQL Script for 0016 (Billing Quota & Entitlement Hardening):
```sql
-- ROLLBACK: 0016_billing_quota_entitlement_hardening.sql
-- Restores previous enforce_wallet_limit logic if necessary
drop function if exists public.enforce_wallet_limit() cascade;
-- Recreate previous trigger function from 0003/0000 if rolling back

delete from cadelyt_meta.migration_history where sequence = 16;
```

### Rollback SQL Script for 0015 (Distributed Cron Lease):
```sql
-- ROLLBACK: 0015_cron_lease.sql
drop function if exists public.renew_cron_lease(text, text, integer);
drop function if exists public.release_cron_lease(text, text);
drop function if exists public.acquire_cron_lease(text, text, integer);
drop table if exists public.cron_locks cascade;

-- Remove from migration history if runner tracked it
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
