import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

export interface MigrationManifestEntry {
  readonly filename: string;
  /**
   * Explicit compatibility hashes for migrations that were applied before a
   * comments-only or otherwise non-schema edit. The current on-disk hash must
   * still match `sha256`.
   */
  readonly legacySha256?: readonly string[];
  readonly sha256: string;
  readonly sequence: number;
}

/**
 * Normalizes content by converting Windows CRLF (\r\n) to LF (\n).
 * This ensures deterministic SHA-256 computation regardless of git checkout line endings.
 */
export function normalizeMigrationContent(content: string): string {
  return content.replace(/\r\n/g, "\n");
}

export function computeNormalizedSha256(content: string): string {
  return createHash("sha256").update(normalizeMigrationContent(content), "utf8").digest("hex");
}

/**
 * Authoritative, immutable manifest of migrations 0000 through 0033.
 * Hashes are computed over normalized LF content.
 */
export const MIGRATION_MANIFEST: readonly MigrationManifestEntry[] = [
  {
    sequence: 0,
    filename: "0000_migration.sql",
    sha256: "7ec1b80ac7bed15c288cc39ed4f1380256e3fca8c3da2f9344c633b91d5509b9",
  },
  {
    sequence: 1,
    filename: "0001_wallet_activity.sql",
    sha256: "a18641de8db174a4a349ba04612232102be89162bc0b2c93967469b2d00e2377",
  },
  {
    sequence: 2,
    filename: "0002_wallet_activity_repair_attempts.sql",
    sha256: "92263aca538b07993e67d000799a69d9a3a9f5c3573de5b31ad0a958704d87d2",
  },
  {
    sequence: 3,
    filename: "0003_harden_wallet_limit_and_owner_guard.sql",
    sha256: "eafb95cfcc6a5badc0a1b7da50804941fed499399e6e124668755bfd27fd9280",
  },
  {
    sequence: 4,
    filename: "0004_harden_service_role_trust_boundary.sql",
    sha256: "9462392015abc7e3b706ebfb0993164f7df31dacc51710e14e7986ff744c94f8",
  },
  {
    sequence: 5,
    filename: "0005_fix_trigger_helper_execute_and_search_path.sql",
    sha256: "f741138b869e6b973e7445fe1af538a5adc05954e79e323519dfe8b323946a71",
  },
  {
    sequence: 6,
    filename: "0006_billing_invoices_and_payments.sql",
    sha256: "fa93f4e944da07f70d01e886d7b27ffc1437bf378f31fcf087565bfa09fa34f7",
    // Dependency comments were added after this migration was applied on
    // 2026-10-29. The executable DDL is unchanged.
    legacySha256: ["31b582ff83eb6f4b49914e17a79552efe362110533d5f1a66b73e07260cd2acc"],
  },
  {
    sequence: 7,
    filename: "0007_billing_payment_hardening.sql",
    sha256: "67f9b23f0f45d1dd7e5608897035e0922a6b18a4f6010dd35654072cc39b5e98",
  },
  {
    sequence: 8,
    filename: "0008_atomic_telegram_linking.sql",
    sha256: "e400ee6c7b5d828ddbcaf94134aefc62f43b278cc7f9379f7d930bc149a8fbe0",
  },
  {
    sequence: 9,
    filename: "0009_telegram_alert_deliveries.sql",
    sha256: "c327164b10ef522435e75503ecd7d12bb55b735999e564ff897741cbb24d0c89",
  },
  {
    sequence: 10,
    filename: "0010_outbox_reconciliation_and_fencing.sql",
    sha256: "d663d0d808bcc43e43ae211f69cf392d734557b1778995cb5c70be2785309cc9",
  },
  {
    sequence: 11,
    filename: "0011_reset_linked_at_on_relink.sql",
    sha256: "6bc6683978a2c9e9821ca8b96e873613e3976f6eede780dbfb68e148e98ecb7b",
  },
  {
    sequence: 12,
    filename: "0012_enforce_lease_expiry_on_mutators.sql",
    sha256: "1d33389d3b5d4ad5cccc9cf3052985f53852f00773d550a24ac47ecfc7a69427",
  },
  {
    sequence: 13,
    filename: "0013_tracked_wallets_cron_fairness_index.sql",
    sha256: "55d7dd3f5d60442f9f4877ac659783ef0848ce0de718e109dfbf03f899474e27",
  },
  {
    sequence: 14,
    filename: "0014_cron_sync_advisory_lock.sql",
    sha256: "bfd95e37c23480072b94409afeeacc1f8597b8bd92fba837c1faea22f26541c3",
  },
  {
    sequence: 15,
    filename: "0015_cron_lease.sql",
    sha256: "bad389d89bffcc72d2b00bc85d7161d91d9d12bb2f13e01af7d3ae3641cdbad8",
  },
  {
    sequence: 16,
    filename: "0016_billing_quota_entitlement_hardening.sql",
    sha256: "9b669c1541007985ff1ff22f2ab5d54009e99f1d929b5a5194c2cf50ab26c65e",
  },
  {
    sequence: 17,
    filename: "0017_service_role_activity_ingestion.sql",
    sha256: "4f1caeab4039d91ea2246a33e4a26e1517cba9be99a83cbf6b7d4b0110e117b9",
  },
  {
    sequence: 18,
    filename: "0018_wallet_activity_address_feed_index.sql",
    sha256: "a37504ac1921401b1f8e4505f4020912582c74c0ae914035bfda0eb7452145db",
  },
  {
    sequence: 19,
    filename: "0019_curated_whale_wallets.sql",
    sha256: "4e94ea1dc1b955eb4f079d461d3d36357aab2c39870cd16de9a62e93e16fe601",
  },
  {
    sequence: 20,
    filename: "0020_update_pro_plan_wallet_limit_100.sql",
    sha256: "cda931ce004c0d5b15cf1318c55a2d537d8cd27056b5f00f5a31820ad095614d",
  },
  {
    sequence: 21,
    filename: "0021_rpc_observation_economy.sql",
    sha256: "b0d06b8f777461dced145fd0ef32d950491d6acc806e3fe12cc868c2787aa8d4",
  },
  {
    sequence: 22,
    filename: "0022_token_buyer_consensus.sql",
    sha256: "372194b7c174505e4a9b9363357111d413ebd9a676c7a251383fbc9648d9382c",
  },
  {
    sequence: 23,
    filename: "0023_tracked_wallet_burst.sql",
    sha256: "fb6bcc279d0dea7030e04b7f36e12bd069a4e35d38b31b5d49ae6942fdf05b9e",
  },
  {
    sequence: 24,
    filename: "0024_private_list_confluence.sql",
    sha256: "a6b14fb6792d3d0c55113def230ce4ec035272389a456bf6a51f3a8879fa7e04",
  },
  {
    sequence: 25,
    filename: "0025_plan_tiers.sql",
    sha256: "0ad9271b1e75964557ca40ee9842309b26673c7d180421acfa6cfe086b3aa0fa",
  },
  {
    sequence: 26,
    filename: "0026_conviction_alert_preferences.sql",
    sha256: "0fcb76ccdf5c4899988c3140f008ed6105984f62bc9ee46f3872764fd70d001e",
  },
  {
    sequence: 27,
    filename: "0027_smart_money_compact_feed.sql",
    sha256: "c75f47cfe7526c86fb499990c5570a60031c37bcacf093bcc96113f081829162",
  },
  {
    sequence: 28,
    filename: "0028_lock_audit_table_grants.sql",
    sha256: "a9098f8c5de6f3c724d965ce74a2ce77e26cbaae7bacac4db7dae8dddf9d7742",
  },
  {
    sequence: 29,
    filename: "0029_smart_money_per_wallet_feed.sql",
    sha256: "2c00fe47b01aeef3fba608b99163ce541500c7f68e0c5b894fb7910305557aed",
  },
  {
    sequence: 30,
    filename: "0030_lifetime_seats_and_usdc.sql",
    sha256: "6f75ab2b857750cb058fe2deeb1c890cb26d4e0278b0e16d85e0d52f234af518",
  },
  {
    sequence: 31,
    filename: "0031_alert_signal_filters.sql",
    sha256: "273797b559a913751abbc4910443ca9ab040c1a15760af0fa95d8368cb7a8a63",
  },
  {
    sequence: 32,
    filename: "0032_telegram_zero_friction.sql",
    sha256: "0de5061ab5f21666b22c73fbc644c0dfcbc51edbe3fee620b231f36ae816745d",
  },
  {
    sequence: 33,
    filename: "0033_telegram_groups_and_checkout.sql",
    sha256: "68e13a3e8e6b798508e1b7db7d1de233b6c92fb87647701426b8d78d6d756f22",
  },
] as const;

export interface ManifestAuditResult {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly auditedEntries: readonly MigrationManifestEntry[];
}

/**
 * Audits a physical migrations directory against the expected manifest:
 * 1. Checks that every manifest file exists on disk.
 * 2. Checks that every file's computed normalized SHA-256 matches the manifest.
 * 3. Checks that no unexpected or unmanifested .sql files exist in the directory.
 */
export function auditMigrationsDirectory(
  migrationsDir: string = resolve(process.cwd(), "drizzle/migrations"),
  manifest: readonly MigrationManifestEntry[] = MIGRATION_MANIFEST,
): ManifestAuditResult {
  const errors: string[] = [];

  let dirEntries: string[] = [];
  try {
    dirEntries = readdirSync(migrationsDir);
  } catch (err) {
    return {
      valid: false,
      errors: [`Cannot read migrations directory at ${migrationsDir}: ${String(err)}`],
      auditedEntries: [],
    };
  }

  const sqlFilesInDir = dirEntries.filter((f) => f.endsWith(".sql")).sort();
  const manifestFilenames = new Set(manifest.map((m) => m.filename));

  // Check for unexpected .sql files
  for (const file of sqlFilesInDir) {
    if (!manifestFilenames.has(file)) {
      errors.push(`Unexpected unmanifested SQL file in migrations directory: ${file}`);
    }
  }

  // Check each manifest entry
  for (const entry of manifest) {
    const filePath = resolve(migrationsDir, entry.filename);
    let rawContent: string;
    try {
      rawContent = readFileSync(filePath, "utf8");
    } catch {
      errors.push(`Manifest migration file missing on disk: ${entry.filename}`);
      continue;
    }

    const actualHash = computeNormalizedSha256(rawContent);
    if (actualHash !== entry.sha256) {
      errors.push(
        `Manifest hash mismatch for ${entry.filename}: expected ${entry.sha256}, actual ${actualHash}`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    auditedEntries: manifest,
  };
}
