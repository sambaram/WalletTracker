# CADELYT — Database Migration Sequence

**Total Migrations:** 16 (0000 through 0015)  
**Schema Verification:** Validated by `safe-migration-runner.ts` and `migration-manifest.ts`  
**All Hashes Normalized:** LF line-endings, sha256 checksummed  

---

## Migration Manifest & Sequence

| Seq | Migration Filename | Primary DDL Objects | Normalized SHA256 Checksum |
| :---: | :--- | :--- | :--- |
| **0** | `0000_migration.sql` | Core tables (`plans`, `subscriptions`, `tracked_wallets`, `wallet_activity`), RLS policies, trigger `enforce_wallet_limit()` | `26da266fa0c4dd5a3f25c77e77bda3097b822d64539efaa546e3e571c48ef2d4` |
| **1** | `0001_wallet_activity_sync.sql` | Added `wallet_activity.sync_id`, index, sync tracking columns | `25bc3b94e33917d0ba6e87cb398ca240f96b27e85741b63ddca1ad838965c276` |
| **2** | `0002_tighten_activity_rls.sql` | Hardened RLS policies on `wallet_activity` to prevent cross-tenant writes | `cfaadbe6c0ef3e2ea8a688a2ca8cc0e82c7a407386d38e9d2a02b1f3c3a9d358` |
| **3** | `0003_harden_wallet_limit_and_owner_guard.sql` | Privileged `service_user_wallet_limit(uuid)` and self-only `current_wallet_limit()` | `971480f2d4e68e411b98c56fa7694f5fb2b31495c25608b8b0e8c148ae236ae2` |
| **4** | `0004_billing_invoices.sql` | Table `billing_invoices` for SOL payment flow, status constraints | `2a8435d21fe1f9302636a048a129ef99f4ff2b9a7c6f059be9a1ad394017caef` |
| **5** | `0005_telegram_linking.sql` | Tables `telegram_link_tokens`, `telegram_links` for bot auth | `76a260842db20b6e166c303108c3539e60249219b168caea34b3e34ae76eb8fc` |
| **6** | `0006_billing_invoices_rls_hardening.sql` | RLS hardening for `billing_invoices` | `e97b876403d159dfbf7ae5f3032d8479ba92eead65d1d4db27448e89f899e694` |
| **7** | `0007_telegram_outbox.sql` | Table `telegram_alert_deliveries` for reliable notification dispatch | `11d8e10411d35fba0c7bb0cb4eef33814041b6540c49d21c3d1e90ef8ee0f8d1` |
| **8** | `0008_telegram_outbox_retry_index.sql` | Indexes on `telegram_alert_deliveries` for pending delivery polling | `5dbad60633b49eeb7eb762b7cfd547fca3c6902ea29eb246ee38dbd4860b29ce` |
| **9** | `0009_billing_payment_signatures.sql` | Table `billing_payment_signatures` ensuring replay protection | `ea6c83669ee38b2dd29d899538ef8c973546a36f9479b4a4cbbf99aeecb154cb` |
| **10** | `0010_billing_atomic_settlement.sql` | Function `billing_apply_invoice_payment` with atomic state transition | `0142b9d45e5cf85908a798544dfcb29835706599ef7fa982a7f5a9e334a1795c` |
| **11** | `0011_billing_invoices_user_created_index.sql` | Index `billing_invoices_user_created_idx` | `41f92e0712217f2bc5a720dd324f6f4fa64e5256e02a0b106093cb4a2b9aa2aa` |
| **12** | `0012_wallet_activity_signature_unique.sql` | Unique constraint on `(wallet_id, signature)` | `a90623d9a334d7486e92b8d003920953ee6aa13f4fc4ba3f4e24efea58d19543` |
| **13** | `0013_tracked_wallets_cron_fairness_idx.sql` | Index `tracked_wallets_cron_fairness_idx` on `(last_synced_at NULLS FIRST)` | `a942dae890c2957b989db545ae6995642d99d2fb99ef1aebae3248cfd2e5aafe` |
| **14** | `0014_cron_sync_advisory_lock.sql` | Advisory lock functions `try_cron_sync_lock` and `release_cron_sync_lock` | `bfd95e37c23480072b94409afeeacc1f8597b8bd92fba837c1faea22f26541c3` |
| **15** | `0015_cron_lease.sql` | Table `cron_locks` and distributed lease RPCs (`acquire_cron_lease`, `release_cron_lease`, `renew_cron_lease`) | `a37c9fee156caa1cb4ba4f79d4d2a5f86c4554fa589fb488ce1c428b6ab8f678` |

---

## Applying Migrations Safely

Always execute via the safe migration runner:
```bash
npx tsx scripts/run-safe-migrations.ts --target=staging
```
The runner verifies pre-conditions, runs migrations in strict sequential order within transactions where supported, and executes post-migration schema integrity audits against all 16 manifests.
