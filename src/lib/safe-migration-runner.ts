import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres from "postgres";
import {
  MIGRATION_MANIFEST,
  auditMigrationsDirectory,
  computeNormalizedSha256,
  type MigrationManifestEntry,
} from "./migration-manifest";

export const MIGRATION_ADVISORY_LOCK_KEY = 847291038; // 32-bit integer constant for pg_advisory_lock
export const MIGRATION_LOCK_TIMEOUT_MS = 10000; // 10-second bounded timeout for advisory lock
export const MIGRATION_LOCK_POLL_INTERVAL_MS = 100; // Poll every 100ms
export const EXPECTED_PRODUCTION_PROJECT_REF = "jlocpfuhffavjrnqirnb";
export const CONFIRMATION_PHRASE_PRODUCTION = "CONFIRM INITIALIZE PRODUCTION jlocpfuhffavjrnqirnb";

export type TargetEnvironment = "staging" | "production";

export interface MigrationHistoryRecord {
  sequence: number;
  filename: string;
  sha256: string;
  applied_at: string;
  execution_duration_ms: number;
  applied_by: string;
}

/** Accepts the current on-disk hash plus explicitly documented legacy hashes. */
export function isAcceptedMigrationHash(
  entry: MigrationManifestEntry,
  recordedHash: string,
): boolean {
  return recordedHash === entry.sha256 || Boolean(entry.legacySha256?.includes(recordedHash));
}

export type DatabaseClassification =
  | "S1_CLEAN"
  | "S2_LEGACY_0000"
  | "S3_MIGRATED"
  | "S4_UNKNOWN_OR_INCONSISTENT"
  | "PARTIALLY_MIGRATED_VALID";

export interface TargetDatabaseIdentity {
  databaseName: string;
  currentUser: string;
  serverAddr: string | null;
  serverVersion: string;
  hasAuthSchema: boolean;
  hasAuthUid: boolean;
  hasMigrationHistoryTable: boolean;
}

export interface BackupAttestation {
  projectRef: string;
  backupType: "PITR" | "LOGICAL" | "DAILY";
  recoveryWindowOrSnapshotTime: string;
  operatorIdentity: string;
  changeTicket: string;
  attestedAt: number; // Unix timestamp in milliseconds
  backupStatus?: string | undefined;
  evidenceSource?: string | undefined;
  artifactSha256?: string | undefined;
  artifactSizeBytes?: number | undefined;
  dumpVersion?: string | undefined;
  restoreTestStatus?: string | undefined;
  restoreTestTimestamp?: string | undefined;
}

export interface TargetAllowListConfig {
  environment?: TargetEnvironment;
  projectRef?: string;
  allowedHosts?: readonly string[];
  allowedDatabases?: readonly string[];
  allowedUsers?: readonly string[];
  allowedServerIps?: readonly string[];
  prohibitedHosts?: readonly string[];
  allowLocalSocket?: boolean;
}

export interface MigrationPlan {
  classification: DatabaseClassification;
  targetIdentity: TargetDatabaseIdentity;
  alreadyApplied: readonly MigrationHistoryRecord[];
  pendingMigrations: readonly MigrationManifestEntry[];
  explanation: string;
}

export interface SchemaVerificationResult {
  valid: boolean;
  tableCount: number;
  tablesVerified: string[];
  policiesCount: number;
  triggersCount: number;
  functionsCount: number;
  rlsAllEnabled: boolean;
  errors: string[];
}

export interface MigrationExecutionResult {
  success: boolean;
  dryRun: boolean;
  plan: MigrationPlan;
  appliedCount: number;
  appliedFilenames: readonly string[];
  error?: string | undefined;
  verification?: SchemaVerificationResult | undefined;
}

export const MIGRATION_HISTORY_TABLE_DDL = `
CREATE SCHEMA IF NOT EXISTS cadelyt_meta;

CREATE TABLE IF NOT EXISTS cadelyt_meta.migration_history (
  sequence integer PRIMARY KEY,
  filename text NOT NULL UNIQUE,
  sha256 text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now(),
  execution_duration_ms integer NOT NULL DEFAULT 0,
  applied_by text NOT NULL DEFAULT current_user,
  CONSTRAINT migration_sequence_non_negative CHECK (sequence >= 0),
  CONSTRAINT migration_sha256_format CHECK (sha256 ~ '^[a-f0-9]{64}$')
);

-- Secure the metadata table: allow service_role full access, revoke public/anon
REVOKE ALL ON SCHEMA cadelyt_meta FROM PUBLIC;
REVOKE ALL ON TABLE cadelyt_meta.migration_history FROM PUBLIC;
`;

/**
 * Inspects target database identity safely without revealing passwords.
 */
export async function inspectDatabaseIdentity(sql: postgres.Sql): Promise<TargetDatabaseIdentity> {
  const rows = await sql<
    {
      db_name: string;
      curr_user: string;
      srv_addr: string | null;
      srv_ver: string;
      has_auth: boolean;
      has_uid: boolean;
      has_history: boolean;
    }[]
  >`
    SELECT
      current_database() AS db_name,
      current_user AS curr_user,
      inet_server_addr()::text AS srv_addr,
      version() AS srv_ver,
      EXISTS(SELECT 1 FROM information_schema.schemata WHERE schema_name = 'auth') AS has_auth,
      EXISTS(
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'auth' AND p.proname = 'uid'
      ) AS has_uid,
      EXISTS(
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'cadelyt_meta' AND table_name = 'migration_history'
      ) AS has_history;
  `;

  const r = rows[0];
  if (!r) throw new Error("Failed to query target database identity.");

  return {
    databaseName: r.db_name,
    currentUser: r.curr_user,
    serverAddr: r.srv_addr,
    serverVersion: r.srv_ver,
    hasAuthSchema: r.has_auth,
    hasAuthUid: r.has_uid,
    hasMigrationHistoryTable: r.has_history,
  };
}

/**
 * Normalizes host strings for safe comparison:
 * lowercase, trims whitespace, removes trailing dots, and standardizes default port.
 */
export function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.+$/, "");
}

/**
 * Validates target identity against strict allow-lists.
 *
 * SAFETY INVARIANTS:
 * 1. Environment Profiles:
 *    - "staging" (default): strictly refuses any host or config referencing the production project ref (jlocpfuhffavjrnqirnb).
 *    - "production": requires explicit environment="production", projectRef="jlocpfuhffavjrnqirnb", port=5432 (rejects pooler port 6543),
 *      and matches against dedicated production allow-lists while refusing staging references.
 * 2. Client target host is normalized and verified against allowedHosts.
 * 3. Server address (inet_server_addr()) is validated separately from hostnames.
 *    - Null serverAddr fails closed unless allowLocalSocket is explicitly enabled.
 *    - If allowedServerIps is configured, serverAddr must match.
 * 4. Connected database and role must match explicit allow-lists.
 *
 * NOTE ON PROJECT IDENTITY:
 * In managed cloud PostgreSQL (such as Supabase), PostgreSQL does not expose its
 * cloud project reference inside the database catalogue. Client-side hostname verification
 * and environment disjointness checks are critical boundaries, but do not provide
 * cryptographic proof of the backend tenant.
 */
export function validateTargetAllowList(
  identity: TargetDatabaseIdentity,
  resolvedTarget: { host: string; port: number },
  config?: TargetAllowListConfig,
): { valid: boolean; reason?: string } {
  // First run pre-connection checks on the client-side resolved target
  const preCheck = validatePreConnectionTarget(
    {
      host: resolvedTarget.host,
      port: resolvedTarget.port,
      database: identity.databaseName,
      user: identity.currentUser,
    },
    config,
  );
  if (!preCheck.valid) {
    return preCheck;
  }

  const allowedIps = (config?.allowedServerIps ?? []).map((ip) => ip.trim());

  // 3. Validate connected server address (inet_server_addr())
  if (identity.serverAddr === null) {
    if (!config?.allowLocalSocket) {
      return {
        valid: false,
        reason:
          "Connected server address is NULL (local socket/pipe). Local socket connections are refused unless explicitly permitted by policy.",
      };
    }
  } else {
    // If an optional server-IP allow-list is explicitly configured, enforce it
    if (allowedIps.length > 0) {
      const cleanServerAddr = identity.serverAddr.replace(/\/\d+$/, "").trim();
      const serverAddrWithPort = `${cleanServerAddr}:${resolvedTarget.port}`;
      const rawWithPort = `${identity.serverAddr}:${resolvedTarget.port}`;
      const ipMatched = allowedIps.some(
        (ip) =>
          ip === cleanServerAddr ||
          ip === identity.serverAddr ||
          ip === serverAddrWithPort ||
          ip === rawWithPort,
      );
      if (!ipMatched) {
        return {
          valid: false,
          reason: `Target database server IP (${identity.serverAddr}) does not match allowed server IPs allow-list.`,
        };
      }
    }
  }

  return { valid: true };
}

/**
 * Validates connection target parameters locally BEFORE any socket or credential lookup.
 * Reuses identical allow-list policy rules to ensure strict consistency.
 */
export function validatePreConnectionTarget(
  target: { host: string; port: number; database: string; user: string },
  config?: TargetAllowListConfig,
): { valid: boolean; reason?: string } {
  const env: TargetEnvironment = config?.environment ?? "staging";
  const allowedHosts = (config?.allowedHosts ?? []).map(normalizeHost);
  const allowedDbs = config?.allowedDatabases ?? [];
  const allowedUsers = config?.allowedUsers ?? [];
  const prohibitedHosts = (config?.prohibitedHosts ?? []).map(normalizeHost);

  if (allowedHosts.length === 0 || allowedDbs.length === 0 || allowedUsers.length === 0) {
    return {
      valid: false,
      reason:
        env === "production"
          ? "Production target allow-list configuration is incomplete or missing. Required: CADELYT_PRODUCTION_ALLOWED_HOSTS, CADELYT_PRODUCTION_ALLOWED_DBNAMS, and CADELYT_PRODUCTION_ALLOWED_USERS."
          : "Target allow-list configuration is incomplete or missing. Required: CADELYT_STAGING_ALLOWED_HOSTS, CADELYT_STAGING_ALLOWED_DBNAMS, and CADELYT_STAGING_ALLOWED_USERS.",
    };
  }

  const normTargetHost = normalizeHost(target.host);
  const normTargetHostPort = `${normTargetHost}:${target.port}`;

  if (env === "production") {
    // === PRODUCTION ENVIRONMENT PROFILE ENFORCEMENT ===
    if (config?.projectRef !== EXPECTED_PRODUCTION_PROJECT_REF) {
      return {
        valid: false,
        reason: `Production profile requires projectRef '${EXPECTED_PRODUCTION_PROJECT_REF}', got '${config?.projectRef ?? "<undefined>"}'. Refusing execution.`,
      };
    }

    // Direct port 5432 is strictly required for session-level advisory lock and DDL migration safety.
    // Supabase transaction pooler port (6543) is strictly refused.
    if (target.port !== 5432) {
      return {
        valid: false,
        reason: `Production migrations must connect directly via session port 5432. Port ${target.port} (transaction pooler) is strictly prohibited.`,
      };
    }

    // Production host must contain the expected project ref
    if (!normTargetHost.includes(EXPECTED_PRODUCTION_PROJECT_REF)) {
      return {
        valid: false,
        reason: `Target host (${normTargetHostPort}) does not contain the expected Production project reference (${EXPECTED_PRODUCTION_PROJECT_REF}).`,
      };
    }

    // Refuse any prohibited host matches
    const isProhibited = prohibitedHosts.some(
      (p) =>
        p === normTargetHost ||
        p === normTargetHostPort ||
        normTargetHost.includes(p) ||
        (p.length > 5 && normTargetHost.endsWith(p)),
    );
    if (isProhibited) {
      return {
        valid: false,
        reason: `Target host (${normTargetHostPort}) matches prohibited endpoint in Production mode. Refusing execution.`,
      };
    }
  } else {
    // === STAGING ENVIRONMENT PROFILE ENFORCEMENT ===
    // Strictly refuse any target matching known production references or prohibited endpoints
    const isProhibited =
      normTargetHost.includes(EXPECTED_PRODUCTION_PROJECT_REF) ||
      prohibitedHosts.some(
        (p) =>
          p === normTargetHost ||
          p === normTargetHostPort ||
          normTargetHost.includes(p) ||
          (p.length > 5 && normTargetHost.endsWith(p)),
      );

    if (isProhibited) {
      return {
        valid: false,
        reason: `Target host (${normTargetHostPort}) matches prohibited production endpoint. Refusing execution.`,
      };
    }
  }

  // Validate client target host & port against allowedHosts
  const hostMatched = allowedHosts.some(
    (h) => h === normTargetHostPort || (h === normTargetHost && target.port === 5432),
  );
  if (!hostMatched) {
    return {
      valid: false,
      reason: `Target host (${normTargetHostPort}) is not permitted by allow-list.`,
    };
  }

  // Validate target database name
  const dbMatched = allowedDbs.includes(target.database);
  if (!dbMatched) {
    return {
      valid: false,
      reason: `Target database (${target.database}) is not permitted by allow-list.`,
    };
  }

  // Validate target user/role.
  // In Supabase session pooler, the login username may be "postgres.<project_ref>" while the
  // PostgreSQL internal role is "postgres". We match either exact target user or role prefix before dot.
  const userMatched =
    allowedUsers.includes(target.user) ||
    (target.user.includes(".") && allowedUsers.includes(target.user.split(".")[0]!));
  if (!userMatched) {
    return {
      valid: false,
      reason: `Connected database role (${target.user}) is not permitted by allow-list.`,
    };
  }

  return { valid: true };
}

/**
 * Validates backup attestation for Production execution.
 * Enforces:
 * 1. projectRef matches EXPECTED_PRODUCTION_PROJECT_REF
 * 2. backupType is "PITR" or "LOGICAL"
 * 3. recoveryWindowOrSnapshotTime is non-empty string
 * 4. operatorIdentity and changeTicket are non-empty strings
 * 5. Attestation timestamp is within the maximum freshness window (60 minutes).
 */
/**
 * Maximum permitted age of the attestation itself (operator sign-off freshness: 60 minutes).
 */
export const MAX_BACKUP_ATTESTATION_AGE_MS = 60 * 60 * 1000; // 60 minutes

/**
 * Maximum permitted age of a Supabase Pro scheduled daily physical backup (36 hours).
 * This accommodates the 24-hour daily backup interval plus a 12-hour operational window.
 */
export const MAX_DAILY_BACKUP_AGE_MS = 36 * 60 * 60 * 1000; // 36 hours

/**
 * Permitted authoritative evidence sources for DAILY backup attestations.
 */
export const PERMITTED_DAILY_EVIDENCE_SOURCES = [
  "SUPABASE_DASHBOARD",
  "SUPABASE_MANAGEMENT_API",
] as const;

/**
 * Maximum permitted age of a local pre-migration logical export (6 hours).
 */
export const MAX_LOGICAL_BACKUP_AGE_MS = 6 * 60 * 60 * 1000; // 6 hours

/**
 * Permitted authoritative evidence sources for LOGICAL backup attestations.
 */
export const PERMITTED_LOGICAL_EVIDENCE_SOURCES = [
  "LOCAL_PG_DUMP",
  "SUPABASE_CLI_EXPORT",
  "ENCRYPTED_LOGICAL_ARCHIVE",
] as const;

export function validateBackupAttestation(
  attestation?: BackupAttestation,
  currentTimeMs: number = Date.now(),
): { valid: boolean; reason?: string } {
  if (!attestation) {
    return {
      valid: false,
      reason:
        "Missing backup attestation. Production execution requires an explicit, verified backup attestation.",
    };
  }

  if (attestation.projectRef !== EXPECTED_PRODUCTION_PROJECT_REF) {
    return {
      valid: false,
      reason: `Backup attestation projectRef mismatch: expected '${EXPECTED_PRODUCTION_PROJECT_REF}', got '${attestation.projectRef}'.`,
    };
  }

  if (
    attestation.backupType !== "PITR" &&
    attestation.backupType !== "LOGICAL" &&
    attestation.backupType !== "DAILY"
  ) {
    return {
      valid: false,
      reason: `Invalid backupType '${attestation.backupType}'. Must be 'PITR', 'LOGICAL', or 'DAILY'.`,
    };
  }

  if (
    !attestation.recoveryWindowOrSnapshotTime ||
    attestation.recoveryWindowOrSnapshotTime.trim() === ""
  ) {
    return {
      valid: false,
      reason: "Backup attestation requires a valid non-empty recoveryWindowOrSnapshotTime.",
    };
  }

  // Hardened validation specific to DAILY backup type
  if (attestation.backupType === "DAILY") {
    // 1. backupStatus MUST be explicitly provided
    if (!attestation.backupStatus || attestation.backupStatus.trim() === "") {
      return {
        valid: false,
        reason: "DAILY backup attestation requires backupStatus to be explicitly provided.",
      };
    }

    // 2. backupStatus MUST equal COMPLETED (case-insensitive)
    if (attestation.backupStatus.trim().toUpperCase() !== "COMPLETED") {
      return {
        valid: false,
        reason: `DAILY backup attestation requires backupStatus to be 'COMPLETED' (got '${attestation.backupStatus}').`,
      };
    }

    // 3. evidenceSource MUST be explicitly provided
    if (!attestation.evidenceSource || attestation.evidenceSource.trim() === "") {
      return {
        valid: false,
        reason: "DAILY backup attestation requires evidenceSource to be explicitly provided.",
      };
    }

    // 4. evidenceSource must identify a permitted authoritative source
    const normalizedSource = attestation.evidenceSource.trim().toUpperCase();
    if (
      !PERMITTED_DAILY_EVIDENCE_SOURCES.includes(
        normalizedSource as (typeof PERMITTED_DAILY_EVIDENCE_SOURCES)[number],
      )
    ) {
      return {
        valid: false,
        reason: `DAILY backup attestation evidenceSource '${attestation.evidenceSource}' is not permitted. Permitted sources: ${PERMITTED_DAILY_EVIDENCE_SOURCES.join(", ")}.`,
      };
    }

    // 5. recoveryWindowOrSnapshotTime MUST be a valid ISO-8601 timestamp
    const rawTime = attestation.recoveryWindowOrSnapshotTime.trim();
    const iso8601Regex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;
    if (!iso8601Regex.test(rawTime)) {
      return {
        valid: false,
        reason: `DAILY backup attestation recoveryWindowOrSnapshotTime must be a valid ISO-8601 timestamp (e.g. '2026-11-08T07:45:00Z'), got '${rawTime}'.`,
      };
    }

    const backupDate = new Date(rawTime);
    const backupTimestampMs = backupDate.getTime();
    if (Number.isNaN(backupTimestampMs)) {
      return {
        valid: false,
        reason: `DAILY backup attestation timestamp '${rawTime}' is an invalid date.`,
      };
    }

    // 6. Reject future timestamps
    if (backupTimestampMs > currentTimeMs + 60000) {
      return {
        valid: false,
        reason: `DAILY backup completion timestamp cannot be in the future (got '${rawTime}').`,
      };
    }

    // 7. Enforce explicit backup freshness policy (36 hours)
    const backupAgeMs = currentTimeMs - backupTimestampMs;
    if (backupAgeMs > MAX_DAILY_BACKUP_AGE_MS) {
      return {
        valid: false,
        reason: `DAILY backup is stale: completed ${Math.round(backupAgeMs / (3600 * 1000))} hours ago (maximum allowed age: 36 hours).`,
      };
    }

    // 8. Require backup timestamp to precede attestation timestamp
    if (
      typeof attestation.attestedAt === "number" &&
      !Number.isNaN(attestation.attestedAt) &&
      backupTimestampMs > attestation.attestedAt
    ) {
      return {
        valid: false,
        reason: "DAILY backup completion timestamp must precede the attestation timestamp.",
      };
    }
  }

  // Hardened validation specific to LOGICAL backup type
  if (attestation.backupType === "LOGICAL") {
    // 1. backupStatus MUST be explicitly provided
    if (!attestation.backupStatus || attestation.backupStatus.trim() === "") {
      return {
        valid: false,
        reason: "LOGICAL backup attestation requires backupStatus to be explicitly provided.",
      };
    }

    // 2. backupStatus MUST equal COMPLETED (case-insensitive)
    if (attestation.backupStatus.trim().toUpperCase() !== "COMPLETED") {
      return {
        valid: false,
        reason: `LOGICAL backup attestation requires backupStatus to be 'COMPLETED' (got '${attestation.backupStatus}').`,
      };
    }

    // 3. evidenceSource MUST be explicitly provided
    if (!attestation.evidenceSource || attestation.evidenceSource.trim() === "") {
      return {
        valid: false,
        reason: "LOGICAL backup attestation requires evidenceSource to be explicitly provided.",
      };
    }

    // 4. evidenceSource must identify a permitted authoritative source
    const normalizedSource = attestation.evidenceSource.trim().toUpperCase();
    if (
      !PERMITTED_LOGICAL_EVIDENCE_SOURCES.includes(
        normalizedSource as (typeof PERMITTED_LOGICAL_EVIDENCE_SOURCES)[number],
      )
    ) {
      return {
        valid: false,
        reason: `LOGICAL backup attestation evidenceSource '${attestation.evidenceSource}' is not permitted. Permitted sources: ${PERMITTED_LOGICAL_EVIDENCE_SOURCES.join(", ")}.`,
      };
    }

    // 5. recoveryWindowOrSnapshotTime MUST be a valid ISO-8601 timestamp
    const rawTime = attestation.recoveryWindowOrSnapshotTime.trim();
    const iso8601Regex = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;
    if (!iso8601Regex.test(rawTime)) {
      return {
        valid: false,
        reason: `LOGICAL backup attestation recoveryWindowOrSnapshotTime must be a valid ISO-8601 timestamp (e.g. '2026-11-08T18:46:00Z'), got '${rawTime}'.`,
      };
    }

    const backupDate = new Date(rawTime);
    const backupTimestampMs = backupDate.getTime();
    if (Number.isNaN(backupTimestampMs)) {
      return {
        valid: false,
        reason: `LOGICAL backup attestation timestamp '${rawTime}' is an invalid date.`,
      };
    }

    // 6. Reject future timestamps
    if (backupTimestampMs > currentTimeMs + 60000) {
      return {
        valid: false,
        reason: `LOGICAL backup completion timestamp cannot be in the future (got '${rawTime}').`,
      };
    }

    // 7. Enforce maximum age freshness (6 hours)
    const backupAgeMs = currentTimeMs - backupTimestampMs;
    if (backupAgeMs > MAX_LOGICAL_BACKUP_AGE_MS) {
      return {
        valid: false,
        reason: `LOGICAL backup is stale: completed ${Math.round(backupAgeMs / (3600 * 1000))} hours ago (maximum allowed age: 6 hours).`,
      };
    }

    // 8. Require backup timestamp to precede or equal attestation timestamp
    if (
      typeof attestation.attestedAt === "number" &&
      !Number.isNaN(attestation.attestedAt) &&
      backupTimestampMs > attestation.attestedAt
    ) {
      return {
        valid: false,
        reason: "LOGICAL backup completion timestamp must precede the attestation timestamp.",
      };
    }

    // 9. Mandatory artifactSha256 (64-character hex string)
    if (!attestation.artifactSha256 || attestation.artifactSha256.trim() === "") {
      return {
        valid: false,
        reason: "LOGICAL backup attestation requires artifactSha256 to be explicitly provided.",
      };
    }
    const shaRegex = /^[a-f0-9]{64}$/i;
    if (!shaRegex.test(attestation.artifactSha256.trim())) {
      return {
        valid: false,
        reason: `LOGICAL backup artifactSha256 must be a valid 64-character hexadecimal SHA-256 digest (got '${attestation.artifactSha256}').`,
      };
    }

    // 10. Mandatory positive artifactSizeBytes
    if (
      typeof attestation.artifactSizeBytes !== "number" ||
      Number.isNaN(attestation.artifactSizeBytes) ||
      attestation.artifactSizeBytes <= 0
    ) {
      return {
        valid: false,
        reason: `LOGICAL backup attestation requires a positive non-zero artifactSizeBytes (got ${attestation.artifactSizeBytes}).`,
      };
    }

    // 11. Mandatory dumpVersion (PostgreSQL dump version, matching ^17\.)
    if (!attestation.dumpVersion || attestation.dumpVersion.trim() === "") {
      return {
        valid: false,
        reason: "LOGICAL backup attestation requires dumpVersion to be explicitly provided.",
      };
    }
    if (!/^17\./.test(attestation.dumpVersion.trim())) {
      return {
        valid: false,
        reason: `LOGICAL backup dumpVersion must match PostgreSQL 17 engine version (got '${attestation.dumpVersion}').`,
      };
    }

    // 12. Mandatory restoreTestStatus === "PASSED"
    if (!attestation.restoreTestStatus || attestation.restoreTestStatus.trim() === "") {
      return {
        valid: false,
        reason: "LOGICAL backup attestation requires restoreTestStatus to be explicitly provided.",
      };
    }
    if (attestation.restoreTestStatus.trim().toUpperCase() !== "PASSED") {
      return {
        valid: false,
        reason: `LOGICAL backup attestation requires restoreTestStatus to be 'PASSED' (got '${attestation.restoreTestStatus}').`,
      };
    }

    // 13. Mandatory restoreTestTimestamp
    if (!attestation.restoreTestTimestamp || attestation.restoreTestTimestamp.trim() === "") {
      return {
        valid: false,
        reason:
          "LOGICAL backup attestation requires restoreTestTimestamp to be explicitly provided.",
      };
    }
    const rawRestoreTime = attestation.restoreTestTimestamp.trim();
    if (!iso8601Regex.test(rawRestoreTime)) {
      return {
        valid: false,
        reason: `LOGICAL backup restoreTestTimestamp must be a valid ISO-8601 timestamp, got '${rawRestoreTime}'.`,
      };
    }
    const restoreDate = new Date(rawRestoreTime);
    const restoreTimestampMs = restoreDate.getTime();
    if (Number.isNaN(restoreTimestampMs)) {
      return {
        valid: false,
        reason: `LOGICAL backup restoreTestTimestamp '${rawRestoreTime}' is an invalid date.`,
      };
    }
    if (restoreTimestampMs > currentTimeMs + 60000) {
      return {
        valid: false,
        reason: `LOGICAL backup restoreTestTimestamp cannot be in the future (got '${rawRestoreTime}').`,
      };
    }
    if (
      typeof attestation.attestedAt === "number" &&
      !Number.isNaN(attestation.attestedAt) &&
      restoreTimestampMs > attestation.attestedAt
    ) {
      return {
        valid: false,
        reason: "LOGICAL backup restore-test timestamp must precede the attestation timestamp.",
      };
    }
    if (restoreTimestampMs < backupTimestampMs) {
      return {
        valid: false,
        reason:
          "LOGICAL backup restore-test timestamp cannot precede the backup completion timestamp.",
      };
    }
  }

  if (!attestation.operatorIdentity || attestation.operatorIdentity.trim() === "") {
    return {
      valid: false,
      reason: "Backup attestation requires an identifiable operator identity.",
    };
  }

  if (!attestation.changeTicket || attestation.changeTicket.trim() === "") {
    return {
      valid: false,
      reason: "Backup attestation requires a change ticket reference.",
    };
  }

  if (
    typeof attestation.attestedAt !== "number" ||
    Number.isNaN(attestation.attestedAt) ||
    attestation.attestedAt <= 0
  ) {
    return {
      valid: false,
      reason: "Backup attestation timestamp is invalid or missing.",
    };
  }

  const ageMs = currentTimeMs - attestation.attestedAt;
  if (ageMs < -60000) {
    return {
      valid: false,
      reason: `Backup attestation timestamp is in the future (${Math.round(ageMs / 1000)}s ahead).`,
    };
  }

  if (ageMs > MAX_BACKUP_ATTESTATION_AGE_MS) {
    return {
      valid: false,
      reason: `Backup attestation is stale: attested ${Math.round(ageMs / 60000)} minutes ago (maximum permitted freshness is 60 minutes). Re-attest backup readiness.`,
    };
  }

  return { valid: true };
}

/**
 * Expected application tables created by migrations 0000-0012.
 */
export const EXPECTED_PUBLIC_TABLES = [
  "plans",
  "subscriptions",
  "tracked_wallets",
  "wallet_activity",
  "invoices",
  "billing_payment_signatures",
  "telegram_link_tokens",
  "telegram_links",
  "telegram_alert_deliveries",
  "cron_locks",
  "curated_wallets",
] as const;

/**
 * Expected audit/ledger tables where write privileges must NOT be granted to public/anon/authenticated.
 */
export const AUDIT_TABLES_RESTRICTED_WRITES = [
  "invoices",
  "billing_payment_signatures",
  "wallet_activity",
  "telegram_alert_deliveries",
  "cron_locks",
  // Public read-only catalog (0019): anon/authenticated may SELECT active rows
  // but must never be able to insert/update/delete the whale list.
  "curated_wallets",
] as const;

/**
 * Exact RLS Policy Definition expected across migrations 0000-0012.
 */
export interface ExpectedPolicyDefinition {
  tablename: string;
  policyname: string;
  cmd: "SELECT" | "INSERT" | "UPDATE" | "DELETE" | "ALL";
  roles: readonly string[];
  usingQual?: string;
  withCheckQual?: string;
}

export const EXPECTED_RLS_POLICIES: readonly ExpectedPolicyDefinition[] = [
  {
    tablename: "plans",
    policyname: "plans readable",
    cmd: "SELECT",
    roles: ["anon", "authenticated"],
    usingQual: "true",
  },
  {
    tablename: "subscriptions",
    policyname: "own subscription",
    cmd: "SELECT",
    roles: ["authenticated"],
    usingQual: "(auth.uid() = user_id)",
  },
  {
    tablename: "tracked_wallets",
    policyname: "own wallets select",
    cmd: "SELECT",
    roles: ["authenticated"],
    usingQual: "(auth.uid() = user_id)",
  },
  {
    tablename: "tracked_wallets",
    policyname: "own wallets insert",
    cmd: "INSERT",
    roles: ["authenticated"],
    withCheckQual: "(auth.uid() = user_id)",
  },
  {
    tablename: "tracked_wallets",
    policyname: "own wallets update",
    cmd: "UPDATE",
    roles: ["authenticated"],
    usingQual: "(auth.uid() = user_id)",
    withCheckQual: "(auth.uid() = user_id)",
  },
  {
    tablename: "tracked_wallets",
    policyname: "own wallets delete",
    cmd: "DELETE",
    roles: ["authenticated"],
    usingQual: "(auth.uid() = user_id)",
  },
  {
    tablename: "wallet_activity",
    policyname: "own activity select",
    cmd: "SELECT",
    roles: ["authenticated"],
    usingQual: "(auth.uid() = user_id)",
  },
  {
    tablename: "wallet_activity",
    policyname: "own activity insert",
    cmd: "INSERT",
    roles: ["authenticated"],
    withCheckQual:
      "((auth.uid() = user_id) AND (EXISTS (SELECT 1 FROM public.tracked_wallets w WHERE ((w.id = wallet_activity.wallet_id) AND (w.user_id = auth.uid())))))",
  },
  {
    tablename: "invoices",
    policyname: "own invoices select",
    cmd: "SELECT",
    roles: ["authenticated"],
    usingQual: "(auth.uid() = user_id)",
  },
  {
    tablename: "invoices",
    policyname: "no client insert invoices",
    cmd: "INSERT",
    roles: ["authenticated"],
    withCheckQual: "false",
  },
  {
    tablename: "invoices",
    policyname: "no client update invoices",
    cmd: "UPDATE",
    roles: ["authenticated"],
    usingQual: "false",
  },
  {
    tablename: "invoices",
    policyname: "no client delete invoices",
    cmd: "DELETE",
    roles: ["authenticated"],
    usingQual: "false",
  },
  {
    tablename: "telegram_links",
    policyname: "own telegram link select",
    cmd: "SELECT",
    roles: ["authenticated"],
    usingQual: "(auth.uid() = user_id)",
  },
  {
    tablename: "telegram_links",
    policyname: "no client write telegram links",
    cmd: "INSERT",
    roles: ["authenticated"],
    withCheckQual: "false",
  },
  {
    tablename: "telegram_alert_deliveries",
    policyname: "own telegram alert deliveries select",
    cmd: "SELECT",
    roles: ["authenticated"],
    usingQual: "(auth.uid() = user_id)",
  },
  {
    tablename: "telegram_alert_deliveries",
    policyname: "no client write telegram alert deliveries",
    cmd: "INSERT",
    roles: ["authenticated"],
    withCheckQual: "false",
  },
  // Migration 0019 — public read-only whale catalog.
  {
    tablename: "curated_wallets",
    policyname: "curated wallets public read",
    cmd: "SELECT",
    roles: ["anon", "authenticated"],
    usingQual: "(is_active)",
  },
];

/**
 * Exact Trigger Definition expected across migrations 0000-0012.
 */
export interface ExpectedTriggerDefinition {
  triggerName: string;
  tableName: string;
  functionName: string;
}

export const EXPECTED_TRIGGERS: readonly ExpectedTriggerDefinition[] = [
  {
    triggerName: "tracked_wallets_limit",
    tableName: "tracked_wallets",
    functionName: "enforce_wallet_limit",
  },
  {
    triggerName: "tracked_wallets_touch",
    tableName: "tracked_wallets",
    functionName: "touch_updated_at",
  },
  {
    triggerName: "wallet_activity_owner",
    tableName: "wallet_activity",
    functionName: "wallet_activity_set_owner",
  },
  {
    triggerName: "invoices_touch",
    tableName: "invoices",
    functionName: "touch_updated_at",
  },
  // Migration 0019 — keep curated catalog updated_at honest.
  {
    triggerName: "curated_wallets_touch",
    tableName: "curated_wallets",
    functionName: "touch_updated_at",
  },
];

/**
 * Exact Security-Critical Functions expected across migrations 0000-0012.
 */
export interface ExpectedFunctionDefinition {
  name: string;
  isSecurityDefiner: boolean;
  expectedSearchPath: string; // e.g. "public" or "pg_catalog" or "pg_catalog, pg_temp"
  allowedExecuteRoles: readonly string[]; // exact roles granted execute, e.g. ['service_role']
}

export const EXPECTED_SECURITY_FUNCTIONS: readonly ExpectedFunctionDefinition[] = [
  {
    name: "current_wallet_limit",
    isSecurityDefiner: true,
    expectedSearchPath: "public",
    allowedExecuteRoles: ["authenticated", "service_role", "postgres"],
  },
  {
    name: "user_wallet_limit",
    isSecurityDefiner: true,
    expectedSearchPath: "public",
    allowedExecuteRoles: ["authenticated", "service_role", "postgres"],
  },
  {
    name: "service_user_wallet_limit",
    isSecurityDefiner: true,
    expectedSearchPath: "public",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "enforce_wallet_limit",
    isSecurityDefiner: true,
    expectedSearchPath: "public",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "wallet_activity_set_owner",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "is_trusted_writer_session",
    isSecurityDefiner: false,
    expectedSearchPath: "pg_catalog",
    allowedExecuteRoles: ["authenticated", "service_role", "postgres"],
  },
  {
    name: "touch_updated_at",
    isSecurityDefiner: false,
    expectedSearchPath: "public",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "billing_apply_invoice_payment",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog, pg_temp",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "telegram_consume_link_token",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog, pg_temp",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "telegram_consume_and_link",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog, pg_temp",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "telegram_claim_pending_alerts",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog, pg_temp",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "telegram_claim_fenced_alerts",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog, pg_temp",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "telegram_mark_alert_delivered",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog, pg_temp",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "telegram_mark_alert_failed",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog, pg_temp",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "telegram_release_claimed_alert",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog, pg_temp",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "telegram_reconcile_outbox_alerts",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog, pg_temp",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  // Migration 0014 — scheduled-sync single-flight helpers. These coordinate
  // overlap protection only; they are NOT a security boundary, so they use
  // `search_path = public` and are restricted to service_role.
  {
    name: "try_cron_sync_lock",
    isSecurityDefiner: true,
    expectedSearchPath: "public",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "release_cron_sync_lock",
    isSecurityDefiner: true,
    expectedSearchPath: "public",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  // Migration 0015 — distributed cron lease coordination functions
  {
    name: "acquire_cron_lease",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "release_cron_lease",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  {
    name: "renew_cron_lease",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  // Migration 0019 — curated whale catalog.
  // Materialiser is service_role-only (it writes tracked_wallets/subscriptions).
  {
    name: "ensure_curated_tracked_wallets",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog, public",
    allowedExecuteRoles: ["service_role", "postgres"],
  },
  // Public read RPC: intentionally executable by anon/authenticated. It can
  // only ever return curated-wallet rows (see its migration comment).
  {
    name: "list_curated_wallet_activity",
    isSecurityDefiner: true,
    expectedSearchPath: "pg_catalog, public",
    allowedExecuteRoles: ["anon", "authenticated", "service_role", "postgres"],
  },
];

/**
 * Exact Index Definition expected across migrations 0000-0012.
 */
export interface ExpectedIndexDefinition {
  indexName: string;
  tableName: string;
  isUnique: boolean;
  definitionPattern: RegExp;
}

export const EXPECTED_INDEX_DEFINITIONS: readonly ExpectedIndexDefinition[] = [
  {
    indexName: "wallet_activity_wallet_time_idx",
    tableName: "wallet_activity",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+wallet_activity_wallet_time_idx\s+ON\s+public\.wallet_activity\s+USING\s+btree\s+\(wallet_id,\s*block_time\s+DESC\s+NULLS\s+LAST\)/i,
  },
  {
    indexName: "wallet_activity_user_time_idx",
    tableName: "wallet_activity",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+wallet_activity_user_time_idx\s+ON\s+public\.wallet_activity\s+USING\s+btree\s+\(user_id,\s*block_time\s+DESC\s+NULLS\s+LAST\)/i,
  },
  {
    indexName: "wallet_activity_signature_idx",
    tableName: "wallet_activity",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+wallet_activity_signature_idx\s+ON\s+public\.wallet_activity\s+USING\s+btree\s+\(signature\)/i,
  },
  {
    indexName: "wallet_activity_repair_candidates_idx",
    tableName: "wallet_activity",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+wallet_activity_repair_candidates_idx\s+ON\s+public\.wallet_activity\s+USING\s+btree\s+\(wallet_id,\s*block_time\s+DESC\s+NULLS\s+LAST\)\s+WHERE\s+\(\(status\s*=\s*'unknown'::text\)\s+AND\s+\(fee_lamports\s+IS\s+NULL\)\s+AND\s+\(attempts\s*<\s*3\)\)/i,
  },
  {
    indexName: "invoices_user_id_idx",
    tableName: "invoices",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+invoices_user_id_idx\s+ON\s+public\.invoices\s+USING\s+btree\s+\(user_id\)/i,
  },
  {
    indexName: "invoices_status_idx",
    tableName: "invoices",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+invoices_status_idx\s+ON\s+public\.invoices\s+USING\s+btree\s+\(status\)/i,
  },
  {
    indexName: "invoices_signature_idx",
    tableName: "invoices",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+invoices_signature_idx\s+ON\s+public\.invoices\s+USING\s+btree\s+\(payment_signature\)/i,
  },
  {
    indexName: "billing_payment_signatures_user_idx",
    tableName: "billing_payment_signatures",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+billing_payment_signatures_user_idx\s+ON\s+public\.billing_payment_signatures\s+USING\s+btree\s+\(user_id\)/i,
  },
  {
    indexName: "telegram_link_tokens_user_idx",
    tableName: "telegram_link_tokens",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+telegram_link_tokens_user_idx\s+ON\s+public\.telegram_link_tokens\s+USING\s+btree\s+\(user_id\)/i,
  },
  {
    indexName: "telegram_alert_deliveries_claim_idx",
    tableName: "telegram_alert_deliveries",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+telegram_alert_deliveries_claim_idx\s+ON\s+public\.telegram_alert_deliveries\s+USING\s+btree\s+\(user_id,\s*wallet_id,\s*status,\s*attempts\)/i,
  },
  // Migration 0013 — partial index backing fair cron scheduling
  // (WHERE is_paused = false ORDER BY last_synced_at ASC NULLS FIRST).
  {
    indexName: "tracked_wallets_cron_fairness_idx",
    tableName: "tracked_wallets",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+tracked_wallets_cron_fairness_idx\s+ON\s+public\.tracked_wallets\s+USING\s+btree\s+\(last_synced_at(?:\s+ASC)?\s+NULLS\s+FIRST\)/i,
  },
  // Migration 0018 — address-keyed activity feed
  // (WHERE address = ? ORDER BY block_time DESC NULLS LAST LIMIT n).
  {
    indexName: "wallet_activity_address_time_idx",
    tableName: "wallet_activity",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+wallet_activity_address_time_idx\s+ON\s+public\.wallet_activity\s+USING\s+btree\s+\(address,\s*block_time\s+DESC\s+NULLS\s+LAST\)/i,
  },
  // Migration 0019 — public catalog ordered by display_rank.
  {
    indexName: "curated_wallets_display_rank_idx",
    tableName: "curated_wallets",
    isUnique: false,
    definitionPattern:
      /CREATE\s+INDEX\s+curated_wallets_display_rank_idx\s+ON\s+public\.curated_wallets\s+USING\s+btree\s+\(display_rank,\s*address\)\s+WHERE\s+is_active/i,
  },
];

/**
 * Expected custom indexes across migrations 0000-0018.
 */
export const EXPECTED_INDEX_NAMES = EXPECTED_INDEX_DEFINITIONS.map((i) => i.indexName);

/**
 * Normalizes SQL expressions by removing outermost redundant parentheses and normalizing whitespace and casing.
 */
export function normalizeSqlExpression(expr?: string | null): string {
  if (!expr) return "";
  let clean = expr.trim().replace(/\s+/g, " ");

  // Normalize casing of SQL keywords commonly rendered differently
  clean = clean
    .replace(/\bselect\b/gi, "SELECT")
    .replace(/\bfrom\b/gi, "FROM")
    .replace(/\bwhere\b/gi, "WHERE")
    .replace(/\band\b/gi, "AND")
    .replace(/\bor\b/gi, "OR")
    .replace(/\bexists\b/gi, "EXISTS");

  // Remove schema qualifier prefixes from public table references if PostgreSQL omits or adds them
  clean = clean.replace(/public\.tracked_wallets/g, "tracked_wallets");
  clean = clean.replace(/public\.wallet_activity/g, "wallet_activity");

  // Strip outer parens repeatedly if balanced
  while (clean.startsWith("(") && clean.endsWith(")")) {
    let depth = 0;
    let balanced = true;
    for (let i = 0; i < clean.length - 1; i++) {
      if (clean[i] === "(") depth++;
      else if (clean[i] === ")") depth--;
      if (depth === 0) {
        balanced = false;
        break;
      }
    }
    if (balanced) {
      clean = clean.slice(1, -1).trim();
    } else {
      break;
    }
  }

  // Also normalize whitespace inside subqueries: e.g. EXISTS ( SELECT -> EXISTS (SELECT
  clean = clean.replace(/EXISTS\s*\(\s*SELECT/gi, "EXISTS (SELECT");
  clean = clean.replace(/\(\(([a-z0-9_.]+\s*=\s*[a-z0-9_.]+)\)\)/gi, "($1)");

  return clean;
}

/**
 * Verifies post-migration schema invariants on the dedicated session:
 * 1. Exactly 9 application tables exist in 'public'.
 * 2. History table 'cadelyt_meta.migration_history' exists and has exactly 13 records matching the manifest.
 * 3. Row-level security (RLS) is ENABLED on all 9 public tables.
 * 4. Audit tables have no INSERT/UPDATE/DELETE grants to 'anon' or 'authenticated'.
 * 5. Exact RLS policy set: policy names, table, cmd, roles, USING, WITH CHECK.
 * 6. Exact Triggers: trigger names, target tables, trigger functions.
 * 7. Exact Security Functions: security definer flag, search_path, and EXECUTE grants.
 * 8. Exact Indexes: verifies critical performance and uniqueness indexes exist.
 */
export async function verifyPostMigrationSchema(
  session: postgres.Sql,
  manifest: readonly MigrationManifestEntry[] = MIGRATION_MANIFEST,
): Promise<SchemaVerificationResult> {
  const errors: string[] = [];

  // 1. Check public tables
  const publicTableRows = await session<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public';
  `;
  const foundPublicTables = new Set(publicTableRows.map((r) => r.tablename));
  const verifiedTables: string[] = [];

  for (const expectedTable of EXPECTED_PUBLIC_TABLES) {
    if (!foundPublicTables.has(expectedTable)) {
      errors.push(`Missing expected public table: '${expectedTable}'`);
    } else {
      verifiedTables.push(expectedTable);
    }
  }

  // 2. Check cadelyt_meta.migration_history
  const historyTableRows = await session<{ count: string }[]>`
    SELECT count(*)::text AS count FROM cadelyt_meta.migration_history;
  `;
  const historyCount = parseInt(historyTableRows[0]?.count ?? "0", 10);
  if (historyCount !== manifest.length) {
    errors.push(
      `Migration history record count mismatch: expected ${manifest.length}, got ${historyCount}`,
    );
  }

  // 3. Verify Row Level Security on all 9 application tables
  const rlsRows = await session<{ tablename: string; rowsecurity: boolean }[]>`
    SELECT tablename, rowsecurity
    FROM pg_tables
    WHERE schemaname = 'public';
  `;
  const rlsMap = new Map(rlsRows.map((r) => [r.tablename, r.rowsecurity]));
  let rlsAllEnabled = true;

  for (const table of EXPECTED_PUBLIC_TABLES) {
    const isRls = rlsMap.get(table);
    if (isRls !== true) {
      rlsAllEnabled = false;
      errors.push(`Row Level Security (RLS) is NOT enabled on table 'public.${table}'`);
    }
  }

  // 4. Exact RLS Policy Verification
  const policyRows = await session<
    {
      tablename: string;
      policyname: string;
      cmd: string;
      roles: string[];
      qual: string | null;
      with_check: string | null;
    }[]
  >`
    SELECT
      tablename,
      policyname,
      cmd,
      roles,
      qual,
      with_check
    FROM pg_policies
    WHERE schemaname = 'public';
  `;

  // Check that all expected policies exist with matching attributes
  const foundPolicyKeys = new Set<string>();
  for (const p of policyRows) {
    const key = `${p.tablename}.${p.policyname}`;
    if (foundPolicyKeys.has(key)) {
      errors.push(
        `Duplicate RLS policy detected: '${p.policyname}' on table 'public.${p.tablename}'`,
      );
    }
    foundPolicyKeys.add(key);
  }

  for (const exp of EXPECTED_RLS_POLICIES) {
    const matched = policyRows.find(
      (p) => p.tablename === exp.tablename && p.policyname === exp.policyname,
    );
    if (!matched) {
      errors.push(
        `Missing expected RLS policy: '${exp.policyname}' on table 'public.${exp.tablename}'`,
      );
      continue;
    }

    if (matched.cmd !== exp.cmd) {
      errors.push(
        `RLS policy '${exp.policyname}' on 'public.${exp.tablename}' command mismatch: expected ${exp.cmd}, got ${matched.cmd}`,
      );
    }

    const normActualRoles = (matched.roles || []).map((r) => r.trim()).sort();
    const normExpRoles = [...exp.roles].map((r) => r.trim()).sort();
    if (JSON.stringify(normActualRoles) !== JSON.stringify(normExpRoles)) {
      errors.push(
        `RLS policy '${exp.policyname}' on 'public.${exp.tablename}' roles mismatch: expected [${normExpRoles.join(", ")}], got [${normActualRoles.join(", ")}]`,
      );
    }

    if (exp.usingQual) {
      const expNorm = normalizeSqlExpression(exp.usingQual);
      const actualNorm = normalizeSqlExpression(matched.qual);
      if (expNorm !== actualNorm) {
        errors.push(
          `RLS policy '${exp.policyname}' on 'public.${exp.tablename}' USING expression mismatch: expected '${exp.usingQual}', got '${matched.qual ?? ""}'`,
        );
      }
    }

    if (exp.withCheckQual) {
      const expNorm = normalizeSqlExpression(exp.withCheckQual);
      const actualNorm = normalizeSqlExpression(matched.with_check);
      if (expNorm !== actualNorm) {
        errors.push(
          `RLS policy '${exp.policyname}' on 'public.${exp.tablename}' WITH CHECK expression mismatch: expected '${exp.withCheckQual}', got '${matched.with_check ?? ""}'`,
        );
      }
    }
  }

  // Reject unexpected public policies
  const expectedPolicyKeys = new Set(
    EXPECTED_RLS_POLICIES.map((e) => `${e.tablename}.${e.policyname}`),
  );
  for (const p of policyRows) {
    const key = `${p.tablename}.${p.policyname}`;
    if (!expectedPolicyKeys.has(key)) {
      errors.push(
        `Unexpected RLS policy detected in 'public': '${p.policyname}' on table '${p.tablename}'`,
      );
    }
  }

  // 5. Exact Triggers Verification
  const triggerRows = await session<
    {
      trigger_name: string;
      event_object_table: string;
      action_statement: string;
    }[]
  >`
    SELECT
      trigger_name,
      event_object_table,
      action_statement
    FROM information_schema.triggers
    WHERE trigger_schema = 'public';
  `;

  for (const expTrig of EXPECTED_TRIGGERS) {
    const matched = triggerRows.find(
      (t) => t.trigger_name === expTrig.triggerName && t.event_object_table === expTrig.tableName,
    );
    if (!matched) {
      errors.push(
        `Missing expected trigger: '${expTrig.triggerName}' on table 'public.${expTrig.tableName}'`,
      );
    } else if (!matched.action_statement.includes(expTrig.functionName)) {
      errors.push(
        `Trigger '${expTrig.triggerName}' action statement does not execute expected function '${expTrig.functionName}': '${matched.action_statement}'`,
      );
    }
  }

  // 6. Verify audit table write restrictions (no INSERT/UPDATE/DELETE for anon/authenticated, except wallet_activity allows INSERT for authenticated with RLS)
  const auditPrivileges = await session<
    { table_name: string; grantee: string; privilege_type: string }[]
  >`
    SELECT table_name, grantee, privilege_type
    FROM information_schema.table_privileges
    WHERE table_schema = 'public'
      AND table_name = ANY(${AUDIT_TABLES_RESTRICTED_WRITES as unknown as string[]})
      AND grantee IN ('anon', 'authenticated')
      AND (
        (table_name = 'wallet_activity' AND (privilege_type IN ('UPDATE', 'DELETE') OR grantee = 'anon'))
        OR (table_name != 'wallet_activity' AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE'))
      );
  `;
  if (auditPrivileges.length > 0) {
    for (const p of auditPrivileges) {
      errors.push(
        `Unauthorized write privilege '${p.privilege_type}' granted to '${p.grantee}' on audit table 'public.${p.table_name}'`,
      );
    }
  }

  // 7. Exact Security Functions Verification (SECURITY DEFINER, search_path, and EXECUTE grants)
  const funcRows = await session<
    {
      proname: string;
      prosecdef: boolean;
      proconfig: string[] | null;
      proacl: string[] | null;
    }[]
  >`
    SELECT
      p.proname,
      p.prosecdef,
      p.proconfig,
      p.proacl::text[] AS proacl
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public';
  `;

  for (const expFunc of EXPECTED_SECURITY_FUNCTIONS) {
    const matched = funcRows.find((f) => f.proname === expFunc.name);
    if (!matched) {
      errors.push(`Missing expected function: 'public.${expFunc.name}'`);
      continue;
    }

    if (matched.prosecdef !== expFunc.isSecurityDefiner) {
      errors.push(
        `Function 'public.${expFunc.name}' SECURITY DEFINER mismatch: expected ${expFunc.isSecurityDefiner}, got ${matched.prosecdef}`,
      );
    }

    // Verify search_path in proconfig (e.g. "search_path=public" or "search_path=pg_catalog")
    const searchPathConfig = (matched.proconfig || []).find((c) =>
      c.toLowerCase().startsWith("search_path="),
    );
    if (!searchPathConfig) {
      errors.push(
        `Function 'public.${expFunc.name}' has no search_path configuration (expected '${expFunc.expectedSearchPath}')`,
      );
    } else {
      const actualPath = searchPathConfig.slice("search_path=".length).trim();
      const normExp = expFunc.expectedSearchPath.replace(/\s+/g, "");
      const normAct = actualPath.replace(/\s+/g, "");
      if (normExp !== normAct) {
        errors.push(
          `Function 'public.${expFunc.name}' search_path mismatch: expected '${expFunc.expectedSearchPath}', got '${actualPath}'`,
        );
      }
    }

    // Verify EXECUTE ACL: PUBLIC / anon must NOT have execute unless explicitly permitted
    if (matched.proacl) {
      for (const acl of matched.proacl) {
        // PostgreSQL ACL format: grantee=privileges/grantor. If grantee is empty before '=', it is PUBLIC.
        if (acl.startsWith("=X/") || acl.startsWith("=X") || acl.startsWith("=ALL/")) {
          errors.push(
            `Function 'public.${expFunc.name}' grants default EXECUTE privileges to PUBLIC (${acl}). Must be revoked.`,
          );
        }
        if (
          !expFunc.allowedExecuteRoles.includes("anon") &&
          (acl.startsWith("anon=X/") || acl.startsWith("anon=X"))
        ) {
          errors.push(
            `Function 'public.${expFunc.name}' grants unauthorized EXECUTE privileges to 'anon' (${acl}).`,
          );
        }
        if (
          !expFunc.allowedExecuteRoles.includes("authenticated") &&
          (acl.startsWith("authenticated=X/") || acl.startsWith("authenticated=X"))
        ) {
          errors.push(
            `Function 'public.${expFunc.name}' grants unauthorized EXECUTE privileges to 'authenticated' (${acl}).`,
          );
        }
      }
    }
  }

  // 8. Exact Index Verification (Names, Tables, and Structural Definitions)
  const indexRows = await session<
    {
      indexname: string;
      tablename: string;
      indexdef: string;
    }[]
  >`
    SELECT indexname, tablename, indexdef
    FROM pg_indexes
    WHERE schemaname = 'public';
  `;
  const foundIndexMap = new Map(indexRows.map((i) => [i.indexname, i]));

  for (const expIndex of EXPECTED_INDEX_DEFINITIONS) {
    const actual = foundIndexMap.get(expIndex.indexName);
    if (!actual) {
      errors.push(`Missing expected index: '${expIndex.indexName}' on 'public' schema.`);
      continue;
    }

    if (actual.tablename !== expIndex.tableName) {
      errors.push(
        `Index '${expIndex.indexName}' table mismatch: expected 'public.${expIndex.tableName}', got 'public.${actual.tablename}'`,
      );
    }

    const normDef = actual.indexdef.replace(/\s+/g, " ");
    if (!expIndex.definitionPattern.test(normDef)) {
      errors.push(
        `Index '${expIndex.indexName}' definition mismatch: actual definition '${normDef}' does not match expected pattern`,
      );
    }
  }

  return {
    valid: errors.length === 0,
    tableCount: foundPublicTables.size,
    tablesVerified: verifiedTables,
    policiesCount: policyRows.length,
    triggersCount: triggerRows.length,
    functionsCount: funcRows.length,
    rlsAllEnabled,
    errors,
  };
}

/**
 * Reads existing migration history from cadelyt_meta.migration_history.
 */
export async function readMigrationHistory(sql: postgres.Sql): Promise<MigrationHistoryRecord[]> {
  const tableExists = await sql<{ exists: boolean }[]>`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'cadelyt_meta' AND table_name = 'migration_history'
    ) AS exists;
  `;

  if (!tableExists[0]?.exists) {
    return [];
  }

  const rows = await sql<
    {
      sequence: number;
      filename: string;
      sha256: string;
      applied_at: string;
      execution_duration_ms: number;
      applied_by: string;
    }[]
  >`
    SELECT sequence, filename, sha256, applied_at::text, execution_duration_ms, applied_by
    FROM cadelyt_meta.migration_history
    ORDER BY sequence ASC;
  `;

  return rows.map((r) => ({
    sequence: r.sequence,
    filename: r.filename,
    sha256: r.sha256,
    applied_at: r.applied_at,
    execution_duration_ms: r.execution_duration_ms,
    applied_by: r.applied_by,
  }));
}

/**
 * Inspects public schema tables to establish legacy or clean state.
 */
export async function getExistingPublicTables(sql: postgres.Sql): Promise<Set<string>> {
  const rows = await sql<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public';
  `;
  return new Set(rows.map((r) => r.tablename));
}

/**
 * Plans migration actions with strict fail-closed classification.
 */
export async function planMigrations(
  sql: postgres.Sql,
  manifest: readonly MigrationManifestEntry[] = MIGRATION_MANIFEST,
): Promise<MigrationPlan> {
  const identity = await inspectDatabaseIdentity(sql);

  // Prerequisites check: Supabase auth schema and auth.uid() must exist
  if (!identity.hasAuthSchema || !identity.hasAuthUid) {
    return {
      classification: "S4_UNKNOWN_OR_INCONSISTENT",
      targetIdentity: identity,
      alreadyApplied: [],
      pendingMigrations: [],
      explanation:
        "Database is missing prerequisite 'auth' schema or 'auth.uid()' function. Refusing every action.",
    };
  }

  const history = await readMigrationHistory(sql);
  const publicTables = await getExistingPublicTables(sql);

  // Case 1: Migration history table already exists and contains entries
  if (history.length > 0) {
    // Verify contiguous sequence from 0 to N-1
    for (let i = 0; i < history.length; i++) {
      const recorded = history[i];
      const expectedManifest = manifest[i];
      if (!recorded || !expectedManifest) {
        return {
          classification: "S4_UNKNOWN_OR_INCONSISTENT",
          targetIdentity: identity,
          alreadyApplied: history,
          pendingMigrations: [],
          explanation: `Migration history length (${history.length}) exceeds manifest length (${manifest.length}). Inconsistent state.`,
        };
      }

      if (recorded.sequence !== i || recorded.filename !== expectedManifest.filename) {
        return {
          classification: "S4_UNKNOWN_OR_INCONSISTENT",
          targetIdentity: identity,
          alreadyApplied: history,
          pendingMigrations: [],
          explanation: `Migration history sequence mismatch at index ${i}: recorded '${recorded.filename}', expected '${expectedManifest.filename}'.`,
        };
      }

      if (!isAcceptedMigrationHash(expectedManifest, recorded.sha256)) {
        return {
          classification: "S4_UNKNOWN_OR_INCONSISTENT",
          targetIdentity: identity,
          alreadyApplied: history,
          pendingMigrations: [],
          explanation: `Migration hash altered for previously applied migration '${recorded.filename}'. Recorded hash '${recorded.sha256}' != manifest '${expectedManifest.sha256}'. Refusing.`,
        };
      }
    }

    if (history.length === manifest.length) {
      return {
        classification: "S3_MIGRATED",
        targetIdentity: identity,
        alreadyApplied: history,
        pendingMigrations: [],
        explanation: `All ${manifest.length} manifest migrations have already been verified and applied.`,
      };
    }

    const pending = manifest.slice(history.length);
    return {
      classification: "PARTIALLY_MIGRATED_VALID",
      targetIdentity: identity,
      alreadyApplied: history,
      pendingMigrations: pending,
      explanation: `Valid checkpoint: ${history.length} migrations applied. Next pending: ${pending[0]?.filename}.`,
    };
  }

  // Case 2: History table is empty or does not exist
  if (publicTables.size === 0) {
    // S1_CLEAN: Absolutely no public tables
    return {
      classification: "S1_CLEAN",
      targetIdentity: identity,
      alreadyApplied: [],
      pendingMigrations: [...manifest],
      explanation:
        "Clean target database with Supabase auth prerequisites. Full 0000-0012 gap approved.",
    };
  }

  // Case 3: Database has tables but NO history table
  // Under P0.2, automatic adoption based on table names alone is strictly REFUSED.
  // We identify S2_LEGACY_0000 shape to report an explicit fail-closed refusal.
  const known0000Tables = ["plans", "subscriptions", "tracked_wallets"];
  const hasAll0000 = known0000Tables.every((t) => publicTables.has(t));
  if (hasAll0000 && publicTables.size === 3) {
    return {
      classification: "S2_LEGACY_0000",
      targetIdentity: identity,
      alreadyApplied: [],
      pendingMigrations: [],
      explanation:
        "Legacy baseline 0000 tables detected without migration history. Under Phase 4.2 safety policy, automatic baseline adoption based on table names is REFUSED. A verified clean target (S1) or explicit verified database restore is required.",
    };
  }

  // Any other state without history is S4 (partial, drift, unverified)
  return {
    classification: "S4_UNKNOWN_OR_INCONSISTENT",
    targetIdentity: identity,
    alreadyApplied: [],
    pendingMigrations: [],
    explanation: `Database contains unexpected public tables [${[...publicTables].join(", ")}] without a verified migration history. Fail-closed refusal to prevent accidental schema corruption.`,
  };
}

/**
 * Executes or dry-runs migrations with session-level PostgreSQL advisory locking
 * and strict transaction atomicity per file.
 */
export async function executeMigrations(
  sql: postgres.Sql,
  options: {
    dryRun: boolean;
    migrationsDir?: string;
    manifest?: readonly MigrationManifestEntry[];
    skipDirectoryAudit?: boolean;
    skipSchemaVerification?: boolean;
    targetConfig?: {
      environment?: TargetEnvironment;
      backupAttestation?: BackupAttestation;
      resolvedTarget?: { host: string; port: number };
      allowList?: TargetAllowListConfig;
      bypassAllowListForTesting?: boolean;
      bypassBackupAttestationForTesting?: boolean;
      lockTimeoutMs?: number;
    };
  },
): Promise<MigrationExecutionResult> {
  const migrationsDir = options.migrationsDir ?? resolve(process.cwd(), "drizzle/migrations");
  const manifest = options.manifest ?? MIGRATION_MANIFEST;
  const env: TargetEnvironment =
    options.targetConfig?.environment ?? options.targetConfig?.allowList?.environment ?? "staging";

  // In production mode, validate backup attestation upfront
  if (env === "production" && !options.targetConfig?.bypassBackupAttestationForTesting) {
    const backupCheck = validateBackupAttestation(options.targetConfig?.backupAttestation);
    if (!backupCheck.valid) {
      return {
        success: false,
        dryRun: options.dryRun,
        plan: {
          classification: "S4_UNKNOWN_OR_INCONSISTENT",
          targetIdentity: await inspectDatabaseIdentity(sql),
          alreadyApplied: [],
          pendingMigrations: [],
          explanation: `Production backup attestation failed: ${backupCheck.reason}`,
        },
        appliedCount: 0,
        appliedFilenames: [],
        error: `Production backup attestation refused:\n${backupCheck.reason}`,
      };
    }
  }

  // 1. Audit disk files first unless explicitly skipped (e.g. testing a slice of manifest)
  if (!options.skipDirectoryAudit) {
    const audit = auditMigrationsDirectory(migrationsDir, manifest);
    if (!audit.valid) {
      return {
        success: false,
        dryRun: options.dryRun,
        plan: {
          classification: "S4_UNKNOWN_OR_INCONSISTENT",
          targetIdentity: await inspectDatabaseIdentity(sql),
          alreadyApplied: [],
          pendingMigrations: [],
          explanation: `Migration directory audit failed: ${audit.errors.join("; ")}`,
        },
        appliedCount: 0,
        appliedFilenames: [],
        error: `Migration directory validation failed:\n${audit.errors.join("\n")}`,
      };
    }
  }

  // 2. In dry-run mode, validate target allow-list BEFORE schema inspection or planning
  if (options.dryRun) {
    if (!options.targetConfig?.bypassAllowListForTesting) {
      const identity = await inspectDatabaseIdentity(sql);
      const resolved = options.targetConfig?.resolvedTarget ?? { host: "127.0.0.1", port: 5432 };
      const allowCheck = validateTargetAllowList(
        identity,
        resolved,
        options.targetConfig?.allowList,
      );
      if (!allowCheck.valid) {
        return {
          success: false,
          dryRun: true,
          plan: {
            classification: "S4_UNKNOWN_OR_INCONSISTENT",
            targetIdentity: identity,
            alreadyApplied: [],
            pendingMigrations: [],
            explanation: `Target refused by allow-list: ${allowCheck.reason}`,
          },
          appliedCount: 0,
          appliedFilenames: [],
          error: `Target refused by allow-list: ${allowCheck.reason}`,
        };
      }
    }

    const plan = await planMigrations(sql, manifest);
    const isSupported =
      plan.classification === "S1_CLEAN" ||
      plan.classification === "PARTIALLY_MIGRATED_VALID" ||
      plan.classification === "S3_MIGRATED";

    return {
      success: isSupported,
      dryRun: true,
      plan,
      appliedCount: 0,
      appliedFilenames: plan.pendingMigrations.map((m) => m.filename),
      error: isSupported ? undefined : `Migration plan refused: ${plan.explanation}`,
    };
  }

  // 3. In APPLY mode: Reserve a single dedicated physical connection for the entire lifecycle
  // This guarantees that the session-level advisory lock, target allow-list check, planning,
  // history initialization, and transactional migration executions all stay on the EXACT SAME PostgreSQL session.
  const session = await sql.reserve();
  let lockAcquired = false;

  try {
    // 4. Target allow-list validation on the reserved session (unless explicitly bypassed for testing)
    if (!options.targetConfig?.bypassAllowListForTesting) {
      const identity = await inspectDatabaseIdentity(session);
      const resolved = options.targetConfig?.resolvedTarget ?? { host: "127.0.0.1", port: 5432 };
      const allowCheck = validateTargetAllowList(
        identity,
        resolved,
        options.targetConfig?.allowList,
      );
      if (!allowCheck.valid) {
        return {
          success: false,
          dryRun: false,
          plan: {
            classification: "S4_UNKNOWN_OR_INCONSISTENT",
            targetIdentity: identity,
            alreadyApplied: [],
            pendingMigrations: [],
            explanation: `Target refused by allow-list: ${allowCheck.reason}`,
          },
          appliedCount: 0,
          appliedFilenames: [],
          error: `Target refused by allow-list: ${allowCheck.reason}`,
        };
      }
    }

    // 6. Bounded lock acquisition: Poll pg_try_advisory_lock until acquired or timeout expires
    const lockTimeoutMs = options.targetConfig?.lockTimeoutMs ?? MIGRATION_LOCK_TIMEOUT_MS;
    const lockDeadline = Date.now() + lockTimeoutMs;

    while (!lockAcquired) {
      const lockRes = await session<{ acquired: boolean }[]>`
        SELECT pg_try_advisory_lock(${MIGRATION_ADVISORY_LOCK_KEY}) AS acquired;
      `;
      if (lockRes[0]?.acquired) {
        lockAcquired = true;
        break;
      }

      if (Date.now() >= lockDeadline) {
        throw new Error(
          `Timed out after ${lockTimeoutMs}ms waiting to acquire PostgreSQL migration advisory lock (${MIGRATION_ADVISORY_LOCK_KEY}). Another runner process is holding the lock.`,
        );
      }

      await new Promise((r) => setTimeout(r, MIGRATION_LOCK_POLL_INTERVAL_MS));
    }

    // 7. Generate plan inside locked session
    const plan = await planMigrations(session, manifest);

    if (plan.classification === "S2_LEGACY_0000") {
      return {
        success: false,
        dryRun: false,
        plan,
        appliedCount: 0,
        appliedFilenames: [],
        error: `Migration refused: ${plan.explanation}`,
      };
    }

    if (plan.classification === "S4_UNKNOWN_OR_INCONSISTENT") {
      return {
        success: false,
        dryRun: false,
        plan,
        appliedCount: 0,
        appliedFilenames: [],
        error: `Migration refused: ${plan.explanation}`,
      };
    }

    if (plan.classification === "S3_MIGRATED") {
      return {
        success: true,
        dryRun: false,
        plan,
        appliedCount: 0,
        appliedFilenames: [],
      };
    }

    // 8. Execution mode: initialize history table on reserved session
    await session.unsafe(MIGRATION_HISTORY_TABLE_DDL);

    const appliedFilenames: string[] = [];

    for (const entry of plan.pendingMigrations) {
      const filePath = resolve(migrationsDir, entry.filename);
      const sqlContent = readFileSync(filePath, "utf8");

      // Re-verify hash before execution
      const actualHash = computeNormalizedSha256(sqlContent);
      if (actualHash !== entry.sha256) {
        throw new Error(
          `Pre-execution hash check failed for ${entry.filename}: expected ${entry.sha256}, got ${actualHash}`,
        );
      }

      const startTime = Date.now();

      // Execute migration and record history ATOMICALLY on the reserved session
      await session.unsafe("BEGIN;");
      let ddlSucceeded = false;
      try {
        await session.unsafe(sqlContent);
        ddlSucceeded = true;

        const durationMs = Date.now() - startTime;
        await session`
          INSERT INTO cadelyt_meta.migration_history (
            sequence,
            filename,
            sha256,
            execution_duration_ms,
            applied_by
          ) VALUES (
            ${entry.sequence},
            ${entry.filename},
            ${entry.sha256},
            ${durationMs},
            current_user
          );
        `;
        await session.unsafe("COMMIT;");
      } catch (migrationErr: any) {
        if (!ddlSucceeded) {
          // Failure occurred during DDL execution prior to history insertion/COMMIT
          await session.unsafe("ROLLBACK;").catch(() => {});
          throw migrationErr;
        }

        // DDL succeeded, but error occurred during history insert or COMMIT.
        // This is an ambiguous commit outcome (network disconnect, connection reset, or backend timeout).
        // Under SEC-FIND-02 & REMED-02:
        // 1. We do NOT automatically retry, and we do NOT assume rollback.
        // 2. We never assume the old session's advisory lock remains held after disconnect.
        // 3. We reconnect with a fresh connection to the validated target and revalidate database identity.
        // 4. We MUST acquire the advisory lock on the fresh recovery session using bounded polling before inspecting history.
        // 5. If lock acquisition fails, we abort immediately.
        // 6. We check cadelyt_meta.migration_history for entry.filename and entry.sha256.
        // 7. We release the recovery lock and session safely in finally.
        const recoverySql = sql;
        // eslint-disable-next-line no-useless-catch -- keep ambiguous-commit context explicit
        try {
          const recoverySession = await recoverySql.reserve();
          let recoveryLockAcquired = false;
          try {
            // Revalidate database identity on recovery session
            const recIdentity = await inspectDatabaseIdentity(recoverySession);
            if (!options.targetConfig?.bypassAllowListForTesting) {
              const recAllow = validateTargetAllowList(
                recIdentity,
                options.targetConfig?.resolvedTarget ?? { host: "127.0.0.1", port: 5432 },
                options.targetConfig?.allowList,
              );
              if (!recAllow.valid) {
                throw new Error(
                  `Ambiguous COMMIT recovery target validation failed: ${recAllow.reason}`,
                );
              }
            }

            // Acquire advisory lock on the fresh recovery session
            const recLockTimeoutMs =
              options.targetConfig?.lockTimeoutMs ?? MIGRATION_LOCK_TIMEOUT_MS;
            const recLockDeadline = Date.now() + recLockTimeoutMs;
            while (!recoveryLockAcquired) {
              const lockRes = await recoverySession<{ acquired: boolean }[]>`
                SELECT pg_try_advisory_lock(${MIGRATION_ADVISORY_LOCK_KEY}) AS acquired;
              `;
              if (lockRes[0]?.acquired) {
                recoveryLockAcquired = true;
                break;
              }
              if (Date.now() >= recLockDeadline) {
                throw new Error(
                  `Ambiguous COMMIT recovery failed to re-acquire PostgreSQL advisory lock (${MIGRATION_ADVISORY_LOCK_KEY}) within ${recLockTimeoutMs}ms. Unresolved commit outcome. Operator intervention required.`,
                );
              }
              await new Promise((r) => setTimeout(r, MIGRATION_LOCK_POLL_INTERVAL_MS));
            }

            // Check cadelyt_meta.migration_history under the protected recovery session
            const histRows = await recoverySession<
              { sequence: number; filename: string; sha256: string }[]
            >`
              SELECT sequence, filename, sha256
              FROM cadelyt_meta.migration_history
              WHERE filename = ${entry.filename};
            `;

            if (histRows.length > 0) {
              const rec = histRows[0];
              if (
                rec?.sha256 &&
                isAcceptedMigrationHash(entry, rec.sha256) &&
                rec.sequence === entry.sequence
              ) {
                // Transaction actually committed before connection drop!
                appliedFilenames.push(entry.filename);
                // The current reserved session is broken, so stop migration run and fail closed with state explanation
                throw new Error(
                  `Ambiguous COMMIT resolved: migration '${entry.filename}' was successfully committed to database history before disconnect. Execution halted safely without retry. Resume runner to continue remaining pending migrations.`,
                );
              } else {
                throw new Error(
                  `Ambiguous COMMIT recovery detected corrupted history record for '${entry.filename}': recorded hash '${rec?.sha256}' != expected '${entry.sha256}'. Refusing execution.`,
                );
              }
            } else {
              // Record absent. Transaction rolled back or is uncommitted.
              throw new Error(
                `Ambiguous COMMIT outcome: COMMIT failed and migration '${entry.filename}' is absent from migration_history. OUTCOME_UNKNOWN — no automatic retry permitted. Operator intervention required.`,
              );
            }
          } finally {
            if (recoveryLockAcquired) {
              await recoverySession`SELECT pg_advisory_unlock(${MIGRATION_ADVISORY_LOCK_KEY});`.catch(
                () => {},
              );
            }
            recoverySession.release();
          }
        } catch (recoveryErr: any) {
          throw recoveryErr;
        }
      }

      appliedFilenames.push(entry.filename);
    }

    // 8b. Post-migration verification engine:
    // If all manifest migrations are now applied, run comprehensive verification
    let schemaVerification: SchemaVerificationResult | undefined;
    const postPlan = await planMigrations(session, manifest);
    if (
      postPlan.classification === "S3_MIGRATED" &&
      manifest.length >= MIGRATION_MANIFEST.length &&
      !options.skipSchemaVerification
    ) {
      schemaVerification = await verifyPostMigrationSchema(session, manifest);
      if (!schemaVerification.valid) {
        throw new Error(
          `Post-migration schema verification failed:\n${schemaVerification.errors.join("\n")}`,
        );
      }
    }

    // 8c. Request PostgREST schema cache reload on reserved session ONLY after verification passes
    try {
      await session`NOTIFY pgrst, 'reload schema';`;
    } catch {
      // Ignore notify failure if environment does not support LISTEN/NOTIFY
    }

    return {
      success: true,
      dryRun: false,
      plan,
      appliedCount: appliedFilenames.length,
      appliedFilenames,
      verification: schemaVerification,
    };
  } finally {
    // 9. Guaranteed release of advisory lock and return of physical connection to pool
    if (lockAcquired) {
      await session`SELECT pg_advisory_unlock(${MIGRATION_ADVISORY_LOCK_KEY});`.catch(() => {});
    }
    session.release();
  }
}
