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

export interface MigrationHistoryRecord {
  sequence: number;
  filename: string;
  sha256: string;
  applied_at: string;
  execution_duration_ms: number;
  applied_by: string;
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

export interface TargetAllowListConfig {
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

export interface MigrationExecutionResult {
  success: boolean;
  dryRun: boolean;
  plan: MigrationPlan;
  appliedCount: number;
  appliedFilenames: readonly string[];
  error?: string | undefined;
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
 * 1. Client target host is normalized and verified against allowedHosts.
 * 2. Prohibited production references (e.g. jlocpfuhffavjrnqirnb) are strictly refused.
 * 3. Server address (inet_server_addr()) is validated separately from hostnames.
 *    - Null serverAddr fails closed unless allowLocalSocket is explicitly enabled.
 *    - If allowedServerIps is configured, serverAddr must match.
 * 4. Connected database and role must match explicit allow-lists.
 *
 * NOTE ON PROJECT IDENTITY:
 * In managed cloud PostgreSQL (such as Supabase), PostgreSQL does not expose its
 * cloud project reference inside the database catalogue. Client-side hostname verification
 * and production disjointness checks are critical boundaries, but do not provide
 * cryptographic proof of the backend tenant.
 */
export function validateTargetAllowList(
  identity: TargetDatabaseIdentity,
  resolvedTarget: { host: string; port: number },
  config?: TargetAllowListConfig,
): { valid: boolean; reason?: string } {
  const allowedHosts = (config?.allowedHosts ?? []).map(normalizeHost);
  const allowedDbs = config?.allowedDatabases ?? [];
  const allowedUsers = config?.allowedUsers ?? [];
  const allowedIps = (config?.allowedServerIps ?? []).map((ip) => ip.trim());
  const prohibitedHosts = (config?.prohibitedHosts ?? []).map(normalizeHost);

  if (allowedHosts.length === 0 || allowedDbs.length === 0 || allowedUsers.length === 0) {
    return {
      valid: false,
      reason:
        "Target allow-list configuration is incomplete or missing. Required: CADELYT_STAGING_ALLOWED_HOSTS, CADELYT_STAGING_ALLOWED_DBNAMS, and CADELYT_STAGING_ALLOWED_USERS.",
    };
  }

  const normTargetHost = normalizeHost(resolvedTarget.host);
  const normTargetHostPort = `${normTargetHost}:${resolvedTarget.port}`;

  // 1. Prohibited host / production disjointness check
  // Strictly refuse any target matching known production references or prohibited endpoints
  const isProhibited =
    normTargetHost.includes("jlocpfuhffavjrnqirnb") ||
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

  // 2. Validate client target host & port against allowedHosts
  const hostMatched = allowedHosts.some(
    (h) => h === normTargetHostPort || (h === normTargetHost && resolvedTarget.port === 5432),
  );
  if (!hostMatched) {
    return {
      valid: false,
      reason: `Target host (${normTargetHostPort}) is not permitted by allow-list.`,
    };
  }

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

  // 4. Validate database name
  const dbMatched = allowedDbs.includes(identity.databaseName);
  if (!dbMatched) {
    return {
      valid: false,
      reason: `Target database (${identity.databaseName}) is not permitted by allow-list.`,
    };
  }

  // 5. Validate connected user/role
  const userMatched = allowedUsers.includes(identity.currentUser);
  if (!userMatched) {
    return {
      valid: false,
      reason: `Connected database role (${identity.currentUser}) is not permitted by allow-list.`,
    };
  }

  return { valid: true };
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

      if (recorded.sha256 !== expectedManifest.sha256) {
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
        explanation: "All manifest migrations (0000-0012) have already been verified and applied.",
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
    targetConfig?: {
      resolvedTarget?: { host: string; port: number };
      allowList?: TargetAllowListConfig;
      bypassAllowListForTesting?: boolean;
      lockTimeoutMs?: number;
    };
  },
): Promise<MigrationExecutionResult> {
  const migrationsDir = options.migrationsDir ?? resolve(process.cwd(), "drizzle/migrations");
  const manifest = options.manifest ?? MIGRATION_MANIFEST;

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
      try {
        await session.unsafe(sqlContent);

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
      } catch (migrationErr) {
        await session.unsafe("ROLLBACK;").catch(() => {});
        throw migrationErr;
      }

      appliedFilenames.push(entry.filename);
    }

    // Request PostgREST schema cache reload on reserved session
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
    };
  } finally {
    // 9. Guaranteed release of advisory lock and return of physical connection to pool
    if (lockAcquired) {
      await session`SELECT pg_advisory_unlock(${MIGRATION_ADVISORY_LOCK_KEY});`.catch(() => {});
    }
    session.release();
  }
}
