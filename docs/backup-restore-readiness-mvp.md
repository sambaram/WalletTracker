# CADELYT — Backup & Restore Readiness (MVP Launch)

**Status:** VERIFIED MECHANISMS / REHEARSAL OUTSTANDING
**Owner:** Backend + DBA
**Related:** `docs/production-backup-recovery-audit.md`, `src/lib/safe-migration-runner.ts`

---

## 1. What is already implemented (verified in code)

| Mechanism | Where | Notes |
|---|---|---|
| Per-migration SHA-256 manifest | `src/lib/migration-manifest.ts` | Now covers `0000`–`0014`. Every file is hash-verified before apply. |
| CRLF-normalized hashing | `normalizeMigrationContent` | Deterministic across Windows/Linux checkouts. |
| Unmanifested-file rejection | `auditMigrationsDirectory` | An added `.sql` file that is not in the manifest fails the audit. |
| Advisory lock `847291038` | `safe-migration-runner.ts` | Prevents concurrent migration runs. |
| Atomic per-migration transactions | `safe-migration-runner.ts` | A failed migration rolls back fully. |
| Project allow-list | `safe-migration-runner.ts` | Refuses to run against an unexpected project ref. |
| Backup attestation gate | `validateBackupAttestation` | Requires `PITR`/`LOGICAL`/`DAILY`, non-empty operator, non-empty change ticket, recovery timestamp, and age ≤ 60 min. |

**Run migrations with:**

```bash
npx tsx scripts/run-safe-migrations.ts
```

The runner will refuse to proceed without a valid backup attestation. That refusal is the feature, not an obstacle.

---

## 2. What the attestation does NOT prove

`validateBackupAttestation` validates **operator-supplied metadata**. It does not:

- parse dump file internals,
- query the Supabase PITR API,
- verify that a restore would actually reproduce the database.

It is an **attestation gate**, not physical proof of restorability. This is stated plainly in `docs/production-backup-recovery-audit.md` §1.4 and remains true.

---

## 3. Outstanding launch action — REQUIRED

A restore rehearsal into a **disposable** database has not been executed. This is the single remaining backup/restore blocker for launch.

### Procedure

1. Confirm production WAL archiving is healthy:
   ```sql
   select archived_count, failed_count, last_archived_time
   from pg_stat_archiver;
   ```
   Required: `failed_count = 0`.

2. Capture a logical backup:
   ```bash
   pg_dump --no-owner --no-privileges --schema=public --schema=cadelyt_meta \
     -d "$PRODUCTION_CONNECTION_STRING" -Fc -f cadelyt-restore-rehearsal.dump
   ```

3. Restore into a **disposable** PostgreSQL 17 instance (never production):
   ```bash
   createdb cadelyt_rehearsal
   pg_restore --no-owner --no-privileges -d cadelyt_rehearsal cadelyt-restore-rehearsal.dump
   ```

4. Verify against the restored copy:
   ```sql
   -- Tables present
   select table_name from information_schema.tables
    where table_schema = 'public' order by 1;

   -- RLS still enabled on every user table
   select relname, relrowsecurity from pg_class
    where relnamespace = 'public'::regnamespace and relkind = 'r';

   -- Row counts on the critical tables
   select
     (select count(*) from public.tracked_wallets)   as wallets,
     (select count(*) from public.wallet_activity)   as activity,
     (select count(*) from public.invoices)          as invoices;
   ```
   Required: `relrowsecurity = true` for **every** table except `billing_payment_signatures` (deny-only by design, but RLS is still enabled there).

5. Run the RLS suite against the restored copy to prove policies survived the dump:
   ```bash
   docker compose -f supabase/rls-test/compose.yml up -d
   psql -f supabase/rls-test/03_fixtures.sql
   psql -f supabase/rls-test/40_test_hardening.sql
   docker compose -f supabase/rls-test/compose.yml down -v
   ```
   Required: all stages exit `0`; `H8d` is `PASS` (never `unverified`).

6. Record the measured **RTO** (wall-clock from restore start to verified queries passing) and append it to this document.

7. Destroy the disposable instance:
   ```bash
   dropdb cadelyt_rehearsal
   docker compose -f supabase/rls-test/compose.yml down -v
   ```

### Acceptance criteria

- [ ] `pg_stat_archiver.failed_count = 0`
- [ ] Restore into disposable instance completes without error
- [ ] All `public` tables present in the restored copy
- [ ] RLS enabled on every restored table
- [ ] Critical-table row counts match production at backup time
- [ ] RLS suite passes against the restored copy
- [ ] Measured RTO recorded below

### Measured RTO

| Rehearsal date | Backup size | Restore duration | Verified by |
|---|---|---|---|
| _pending_ | | | |

---

## 4. Rollback posture

Every migration in `drizzle/migrations/` is additive:

| Migration | Change | Reversible by |
|---|---|---|
| `0013_tracked_wallets_cron_fairness_index.sql` | Adds a partial index | `drop index` |
| `0014_cron_sync_advisory_lock.sql` | Adds two helper functions | `drop function` |

Neither drops a column, drops a policy, alters a grant, or rewrites data. A rollback requires dropping the added object only; no data migration is involved.

**Important:** applying `0013`/`0014` is **not** required for the application to run. If the index is absent the cron query still works (slower); if the lock helpers are absent the endpoint logs `cron-sync:lease_unavailable` and runs without single-flight protection. This makes deploy ordering low-risk: ship code first, migrate second.
