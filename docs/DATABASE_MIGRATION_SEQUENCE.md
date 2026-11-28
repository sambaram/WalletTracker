# CADELYT — Database Migration Sequence

**Total Migrations:** 30 (0000 through 0029)

**Schema Verification:** Validated by `safe-migration-runner.ts` and `migration-manifest.ts`

**All Hashes Normalized:** LF line-endings, sha256 checksummed

> The table below preserves the original baseline migration documentation.
> `src/lib/migration-manifest.ts` is the authoritative current sequence through
> migration `0029_smart_money_per_wallet_feed.sql`.

---

## Migration Manifest & Sequence

| Seq | Migration Filename | Primary DDL Objects | Normalized SHA256 Checksum |
| :---: | :--- | :--- | :--- |
| **0** | `0000_migration.sql` | Core tables (`plans`, `subscriptions`, `tracked_wallets`, `wallet_activity`), RLS policies, trigger `enforce_wallet_limit()` | `7ec1b80ac7bed15c288cc39ed4f1380256e3fca8c3da2f9344c633b91d5509b9` |
| **1** | `0001_wallet_activity.sql` | Table `wallet_activity` schema, sync columns, and user scoping | `a18641de8db174a4a349ba04612232102be89162bc0b2c93967469b2d00e2377` |
| **2** | `0002_wallet_activity_repair_attempts.sql` | Activity repair logging and idempotent activity insert policies | `92263aca538b07993e67d000799a69d9a3a9f5c3573de5b31ad0a958704d87d2` |
| **3** | `0003_harden_wallet_limit_and_owner_guard.sql` | Privileged `service_user_wallet_limit(uuid)` and self-only `current_wallet_limit()` | `eafb95cfcc6a5badc0a1b7da50804941fed499399e6e124668755bfd27fd9280` |
| **4** | `0004_harden_service_role_trust_boundary.sql` | Trust boundary hardening for service-role background jobs | `9462392015abc7e3b706ebfb0993164f7df31dacc51710e14e7986ff744c94f8` |
| **5** | `0005_fix_trigger_helper_execute_and_search_path.sql` | Fix trigger helper function execution context and immutable search_path | `f741138b869e6b973e7445fe1af538a5adc05954e79e323519dfe8b323946a71` |
| **6** | `0006_billing_invoices_and_payments.sql` | Tables `billing_invoices` and `billing_payment_signatures` for SOL billing | `31b582ff83eb6f4b49914e17a79552efe362110533d5f1a66b73e07260cd2acc` |
| **7** | `0007_billing_payment_hardening.sql` | Atomic settlement function `billing_apply_invoice_payment`, status invariants | `67f9b23f0f45d1dd7e5608897035e0922a6b18a4f6010dd35654072cc39b5e98` |
| **8** | `0008_atomic_telegram_linking.sql` | Tables `telegram_link_tokens`, `telegram_links` for bot auth | `e400ee6c7b5d828ddbcaf94134aefc62f43b278cc7f9379f7d930bc149a8fbe0` |
| **9** | `0009_telegram_alert_deliveries.sql` | Table `telegram_alert_deliveries` outbox for reliable notification dispatch | `c327164b10ef522435e75503ecd7d12bb55b735999e564ff897741cbb24d0c89` |
| **10** | `0010_outbox_reconciliation_and_fencing.sql` | Outbox reconciliation retry indexes and lease fencing | `d663d0d808bcc43e43ae211f69cf392d734557b1778995cb5c70be2785309cc9` |
| **11** | `0011_reset_linked_at_on_relink.sql` | Relinking lifecycle: reset `linked_at` on fresh verification | `6bc6683978a2c9e9821ca8b96e873613e3976f6eede780dbfb68e148e98ecb7b` |
| **12** | `0012_enforce_lease_expiry_on_mutators.sql` | Mutation safety: verify active lease token on lock mutators | `1d33389d3b5d4ad5cccc9cf3052985f53852f00773d550a24ac47ecfc7a69427` |
| **13** | `0013_tracked_wallets_cron_fairness_index.sql` | Index `tracked_wallets_cron_fairness_idx` on `(last_synced_at NULLS FIRST)` | `55d7dd3f5d60442f9f4877ac659783ef0848ce0de718e109dfbf03f899474e27` |
| **14** | `0014_cron_sync_advisory_lock.sql` | Legacy advisory lock functions (retained in DB for backward compatibility, bypassed by pool-safe endpoint) | `bfd95e37c23480072b94409afeeacc1f8597b8bd92fba837c1faea22f26541c3` |
| **15** | `0015_cron_lease.sql` | Table `cron_locks` and distributed lease RPCs (`acquire_cron_lease`, `release_cron_lease`, `renew_cron_lease`) | `bad389d89bffcc72d2b00bc85d7161d91d9d12bb2f13e01af7d3ae3641cdbad8` |
| **16** | `0016_billing_quota_entitlement_hardening.sql` | Hardens `enforce_wallet_limit()` trigger to verify unexpired active Pro subscription in DB; prevents expired Pro users from exceeding Free tier quota | `9b669c1541007985ff1ff22f2ab5d54009e99f1d929b5a5194c2cf50ab26c65e` |
| **17** | `0017_service_role_activity_ingestion.sql` | Authorizes trusted service-role background activity ingestion with 5-point session check while deriving `user_id` from `tracked_wallets` without weakening tenant RLS | `4f1caeab4039d91ea2246a33e4a26e1517cba9be99a83cbf6b7d4b0110e117b9` |

---

## Applying Migrations Safely

Always execute via the safe migration runner:
```bash
npx tsx scripts/run-safe-migrations.ts --target=staging
```
The runner verifies pre-conditions, runs migrations in strict sequential order within transactions where supported, and executes post-migration schema integrity audits against all 18 manifests.
