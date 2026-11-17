# CADELYT — Release Rollback & Compensating Remediation Plan

In the event of an unrecoverable failure during Preview, Staging, or Production release, execute the following standardized recovery protocol.

> [!IMPORTANT]
> **Preferred Strategy: Forward-Only Remediation**
> In production and staging environments, `safe-migration-runner` is strictly forward-only and additive.
> The safest and recommended response to a migration defect is to deploy a **forward corrective migration** (e.g. Migration 0018) that repairs the schema or data in place, rather than performing manual backward DDL deletions.
> The procedures below are manual compensating recovery actions for catastrophic failure scenarios under strict operator change control.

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

## 2. Database Recovery Architecture & Guarantees

> [!IMPORTANT]
> **Architectural Distinction:**
> - **In-Flight Transaction Rollback:** When `safe-migration-runner` executes an individual migration, it wraps the DDL and history recording in an atomic transaction (`BEGIN ... COMMIT`). If a migration fails before `COMMIT`, the runner automatically executes `ROLLBACK;`. The database remains clean at the previous migration state, and no history entry is written.
> - **Already-Committed Migrations:** The `safe-migration-runner` does **not** provide automated "down" rollback commands. There are **NO executable rollback SQL files** (`.down.sql`) in this repository.
> - **Manual Compensating Remediation:** Reversing an already-committed migration requires manual DBA intervention, applying forward compensating migrations, or restoring from a backup.
> - **Schema vs Data Restoration:** Compensating SQL only alters schema definitions (functions, triggers, tables). It **CANNOT** restore mutated, corrupted, or deleted row data. Any data recovery requires Supabase Point-in-Time Recovery (PITR).

### Invariant & Safety Rules for Manual Recovery

1. **Strict Reverse Ordering:** Compensating operations MUST be executed in reverse sequence order:
   $$\text{Migration 0017} \longrightarrow \text{Migration 0016} \longrightarrow \text{Migration 0015} \longrightarrow \text{Migration 0014}$$
2. **History Deletion Reapplication Hazard:**
   `safe-migration-runner` compares on-disk files in `MIGRATION_MANIFEST` against `cadelyt_meta.migration_history`. Deleting a sequence record from history marks that migration as unapplied. On the next `scripts/run-safe-migrations.ts --apply`, the runner will **automatically re-execute the pending migration from disk**.
   > [!CAUTION]
   > **DO NOT delete history records** unless the corresponding migration file has been removed/quarantined from the codebase, or a replacement migration has been prepared under an approved change ticket.
3. **Contiguity Enforcement (`S4_CORRUPT`):** The runner validates that history forms a strictly contiguous prefix of `MIGRATION_MANIFEST`. Deleting an intermediate sequence (e.g. sequence 16 while sequence 17 remains) will cause the runner to fail-closed with classification `S4_UNKNOWN_OR_INCONSISTENT` (`S4_CORRUPT`).

---

## 3. Manual Compensating Recovery Procedures (0014–0017)

### Compensating Remediation for Migration 0017 (Service-Role Ingestion)

Migration 0017 updated `public.wallet_activity_set_owner()` and created `public.is_trusted_writer_session()`.

> [!WARNING]
> **DO NOT simply run `DROP FUNCTION public.is_trusted_writer_session() CASCADE;` without restoration.**
> The trigger function `public.wallet_activity_set_owner()` invokes `is_trusted_writer_session()`. If the helper is dropped without re-instating the 0005 baseline, all subsequent `INSERT` operations into `public.wallet_activity` will fail at runtime.

**Remediation Steps:**
1. Stop any running background ingestion workers or cron jobs.
2. Re-apply the pre-0017 trigger function and helper definition directly from `drizzle/migrations/0005_fix_trigger_helper_execute_and_search_path.sql`:
   ```sql
   -- Re-apply 0005 definition of is_trusted_writer_session (owner-only execute)
   create or replace function public.is_trusted_writer_session()
   returns boolean language sql stable security invoker set search_path = pg_catalog as $$
     select session_user = 'service_role' or coalesce((select rolsuper from pg_roles where rolname = session_user), false);
   $$;

   -- Re-apply 0005 definition of wallet_activity_set_owner
   create or replace function public.wallet_activity_set_owner()
   returns trigger language plpgsql security definer set search_path = pg_catalog as $$
   declare
     owner uuid;
     me    uuid;
     is_trusted boolean;
   begin
     me := auth.uid();
     is_trusted := public.is_trusted_writer_session();
     select w.user_id into owner from public.tracked_wallets w where w.id = new.wallet_id;
     if owner is null then raise exception 'WALLET_NOT_FOUND' using errcode = 'P0002'; end if;
     if not is_trusted then
       if me is null or owner <> me then raise exception 'WALLET_NOT_OWNED' using errcode = 'P0003'; end if;
     end if;
     new.user_id := owner;
     return new;
   end;
   $$;

   -- Restore 0005 grants:
   revoke all on function public.is_trusted_writer_session() from public, anon, authenticated, service_role;
   grant execute on function public.is_trusted_writer_session() to supabase_admin; -- or trigger owner
   ```
3. Only if quarantined from future automated apply, remove the history record under explicit change management:
   ```sql
   DELETE FROM cadelyt_meta.migration_history WHERE sequence = 17;
   ```

---

### Compensating Remediation for Migration 0016 (Billing Quotas & Entitlements)

Migration 0016 hardened `service_user_wallet_limit(uuid)` and `enforce_wallet_limit()`.

> [!CAUTION]
> **CRITICAL CASCADE HAZARD ON `enforce_wallet_limit`:**
> `enforce_wallet_limit()` is the trigger function for the `tracked_wallets_limit` trigger on `public.tracked_wallets`.
> Executing `DROP FUNCTION public.enforce_wallet_limit() CASCADE;` **AUTOMATICALLY DROPS THE TRIGGER `tracked_wallets_limit`**.
> If dropped, `public.tracked_wallets` is left with **ZERO QUOTA PROTECTION**, allowing Free users to insert unlimited wallets.
> **NEVER DROP WITH CASCADE.** Always use `CREATE OR REPLACE FUNCTION` to restore the pre-0016 implementation.

**Remediation Steps:**
1. Restore `service_user_wallet_limit` and `enforce_wallet_limit` from `drizzle/migrations/0003_harden_wallet_limit_and_owner_guard.sql`:
   ```sql
   -- Restore 0003 service_user_wallet_limit
   create or replace function public.service_user_wallet_limit(_user uuid)
   returns integer language sql stable security definer set search_path = public as $$
     select coalesce(
       (select p.wallet_limit from subscriptions s join plans p on p.id = s.plan_id
         where s.user_id = _user and s.status in ('active', 'trialing')),
       (select wallet_limit from plans where id = 'free')
     );
   $$;

   -- Restore 0003 enforce_wallet_limit (preserves existing trigger)
   create or replace function public.enforce_wallet_limit()
   returns trigger language plpgsql security definer set search_path = public as $$
   declare v_limit integer;
   begin
     v_limit := public.service_user_wallet_limit(new.user_id);
     if (select count(*) from public.tracked_wallets where user_id = new.user_id) >= v_limit then
       raise exception 'WALLET_LIMIT_REACHED' using errcode = 'P0001';
     end if;
     return new;
   end;
   $$;

   -- Verify trigger tracked_wallets_limit exists; re-create if ever dropped:
   do $$
   begin
     if not exists (
       select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
        where c.relname = 'tracked_wallets' and t.tgname = 'tracked_wallets_limit'
     ) then
       create trigger tracked_wallets_limit
         before insert on public.tracked_wallets
         for each row execute function public.enforce_wallet_limit();
     end if;
   end $$;
   ```
2. Only under explicit change authorization:
   ```sql
   DELETE FROM cadelyt_meta.migration_history WHERE sequence = 16;
   ```

---

### Compensating Remediation for Migration 0015 (Distributed Cron Lease)

Migration 0015 created table `public.cron_locks` and functions `acquire_cron_lease`, `release_cron_lease`, `renew_cron_lease`.

> [!IMPORTANT]
> **Cron Shutdown Prerequisite:**
> Before dropping cron lease coordination objects, **scheduled cron jobs MUST BE PAUSED on Vercel** (or `LOVABLE_CRON_SECRET` cleared) to ensure no concurrent worker is executing or renewing a lease.

**Remediation Steps:**
1. In Vercel Project Settings $\to$ Crons, pause cron jobs.
2. Confirm no active lock is held:
   ```sql
   SELECT lease_key, locked_by, locked_until FROM public.cron_locks WHERE locked_until > now();
   ```
3. Drop the lease RPCs and table:
   ```sql
   drop function if exists public.renew_cron_lease(text, text, integer);
   drop function if exists public.release_cron_lease(text, text);
   drop function if exists public.acquire_cron_lease(text, text, integer);
   drop table if exists public.cron_locks cascade;
   ```
4. Note on application safety:
   `cron-endpoint.server.ts` is designed to fail closed. If `acquire_cron_lease` is missing, it returns `HTTP 503 lease_unavailable` and does NOT execute any cron sync or fall back to advisory locks across poolers.
5. Only under explicit change authorization:
   ```sql
   DELETE FROM cadelyt_meta.migration_history WHERE sequence = 15;
   ```

---

### Compensating Remediation for Migration 0014 (Cron Advisory Locks)

```sql
drop function if exists public.release_cron_sync_lock(bigint);
drop function if exists public.try_cron_sync_lock(bigint);

DELETE FROM cadelyt_meta.migration_history WHERE sequence = 14;
```

---

## 4. Emergency Kill Switches

1. **Disable Scheduled Cron Monitoring:**
   - In Vercel Project Settings $\to$ Crons $\to$ Pause Cron Jobs.
   - Alternatively, rotate or clear `LOVABLE_CRON_SECRET` in Vercel Environment Variables.
2. **Disable Payment Submission:**
   - Set `CADELYT_BILLING_ADDRESS` to empty or an unroutable address in Vercel environment variables; `billing.functions.ts` will reject invoice creation with a clear configuration notice.
