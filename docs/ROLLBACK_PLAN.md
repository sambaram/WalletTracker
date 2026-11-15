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

## 2. Database Rollback Protocol (Migration 0015)

Migration 0015 creates `public.cron_locks` and associated RPCs (`acquire_cron_lease`, `release_cron_lease`, `renew_cron_lease`).

### Rollback SQL Script for 0015:
```sql
-- ROLLBACK: 0015_cron_lease.sql
drop function if exists public.renew_cron_lease(text, text, integer);
drop function if exists public.release_cron_lease(text, text);
drop function if exists public.acquire_cron_lease(text, text, integer);
drop table if exists public.cron_locks cascade;

-- Remove from migration history if runner tracked it
delete from cadelyt_meta.migration_history where sequence = 15;
```

### Safety Note on Backward Compatibility:
The application code in `cron-endpoint.server.ts` is explicitly built with **fail-closed backward-compatible fallback**:
- If `acquire_cron_lease` is dropped or returns `PGRST202`, the server automatically falls back to Migration 0014 advisory lock `try_cron_sync_lock`.
- No server downtime occurs during or after rolling back Migration 0015.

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
