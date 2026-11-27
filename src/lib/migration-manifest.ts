import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

export interface MigrationManifestEntry {
  readonly filename: string;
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
 * Authoritative, immutable manifest of migrations 0000 through 0022.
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
