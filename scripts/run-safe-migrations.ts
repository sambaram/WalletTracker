#!/usr/bin/env node
/**
 * Safe Migration Runner CLI for CADELYT (0000–0012)
 *
 * SAFETY PRINCIPLES:
 * 1. Read-only dry-run by default unless explicitly given --apply.
 * 2. Dedicated service name / connection config only.
 * 3. Never prints passwords, tokens, or credential strings in argv or logs.
 * 4. Verifies disk file hashes against authoritative manifest.
 * 5. Fail-closed: refuses partial, inconsistent, or unverified schemas.
 * 6. Session-level advisory lock serializes concurrent runner processes.
 * 7. Enforces target allow-lists before executing writes in apply mode.
 * 8. Atomic: applies each migration in a single transaction together with history record.
 * 9. Non-destructive: never drops tables or deletes existing data.
 * 10. Dedicated Production Execution Profile:
 *     - Requires --environment=production.
 *     - Requires interactive TTY and exact confirmation phrase.
 *     - Requires valid, unexpired backup attestation.
 *     - Prohibits transaction pooler port 6543 (enforces direct port 5432).
 *     - Performs end-to-end postcondition schema verification before PostgREST reload.
 */

import readline from "node:readline";
import fs from "node:fs";
import crypto from "node:crypto";
import postgres from "postgres";
import {
  executeMigrations,
  validateBackupAttestation,
  validatePreConnectionTarget,
  CONFIRMATION_PHRASE_PRODUCTION,
  EXPECTED_PRODUCTION_PROJECT_REF,
  type TargetAllowListConfig,
  type TargetEnvironment,
  type BackupAttestation,
} from "../src/lib/safe-migration-runner";
import { resolvePgpassPassword } from "../src/lib/pgpass-loader";

function printUsage() {
  console.log(`
Usage:
  npx tsx scripts/run-safe-migrations.ts [--dry-run | --apply] [options]

Modes:
  --dry-run       (Default) Inspects database state, audits manifest, prints planned migrations. Performs NO writes.
  --apply         Executes pending migrations atomically in sequence. Requires valid allow-list configuration.

Environment Profile:
  --environment <staging|production>   Target environment profile (default: staging)

Options:
  --host <host>                Target database host (default: 127.0.0.1)
  --port <port>                Target database port (default: 5432)
  --database <name>            Target database name (default: postgres)
  --user <user>                Target database role (default: postgres)
  --help, -h                   Print this help message.

Production Backup Attestation Options (Required when --environment=production --apply):
  --backup-type <PITR|LOGICAL|DAILY> Type of verified backup (PITR, LOGICAL, or DAILY)
  --recovery-time <time>       PITR earliest recovery time, logical snapshot timestamp, or daily backup completion timestamp
  --operator <name>            Operator identity attesting backup readiness
  --ticket <ref>               Change management ticket reference (e.g. CADELYT-PROD-MIGRATE-001)
  --attested-at <timestamp>    Attestation timestamp in ms (default: Date.now())
  --backup-status <status>     (Optional for DAILY) Backup status (e.g. COMPLETED)
  --evidence-source <source>   (Optional) Evidence source (e.g. SUPABASE_DASHBOARD)

Staging Environment Allow-List Configuration:
  CADELYT_STAGING_ALLOWED_HOSTS       Comma-separated host:port or host allow-list (e.g. "db.zafbemoqtnhtbccubfgu.supabase.co:5432")
  CADELYT_STAGING_ALLOWED_DBNAMS      Comma-separated database name allow-list (e.g. "postgres")
  CADELYT_STAGING_ALLOWED_USERS       Comma-separated database user allow-list (e.g. "postgres")
  CADELYT_STAGING_ALLOWED_SERVER_IPS  (Optional) Comma-separated server IP allow-list

Production Environment Allow-List Configuration:
  CADELYT_PRODUCTION_ALLOWED_HOSTS      Comma-separated host:port or host allow-list (must include jlocpfuhffavjrnqirnb:5432)
  CADELYT_PRODUCTION_ALLOWED_DBNAMS     Comma-separated database name allow-list (e.g. "postgres")
  CADELYT_PRODUCTION_ALLOWED_USERS      Comma-separated database user allow-list (e.g. "postgres")
  CADELYT_PRODUCTION_ALLOWED_SERVER_IPS (Optional) Comma-separated server IP allow-list
  CADELYT_ALLOW_LOCAL_SOCKET            Set to "1" or "true" to permit local Unix socket/named pipe connections (default: refused)
`);
}

function parseAllowListEnv(environment: TargetEnvironment): TargetAllowListConfig {
  if (environment === "production") {
    const hosts = process.env.CADELYT_PRODUCTION_ALLOWED_HOSTS?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const dbs = process.env.CADELYT_PRODUCTION_ALLOWED_DBNAMS?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const users = process.env.CADELYT_PRODUCTION_ALLOWED_USERS?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const serverIps = process.env.CADELYT_PRODUCTION_ALLOWED_SERVER_IPS?.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const allowLocalSocket =
      process.env.CADELYT_ALLOW_LOCAL_SOCKET === "1" ||
      process.env.CADELYT_ALLOW_LOCAL_SOCKET === "true";

    // In production mode, staging hosts are strictly prohibited
    const prohibitedHosts: string[] = ["zafbemoqtnhtbccubfgu"];

    return {
      environment: "production",
      projectRef: EXPECTED_PRODUCTION_PROJECT_REF,
      allowedHosts: hosts,
      allowedDatabases: dbs,
      allowedUsers: users,
      allowedServerIps: serverIps,
      prohibitedHosts,
      allowLocalSocket,
    };
  }

  // Default Staging mode
  const hosts = process.env.CADELYT_STAGING_ALLOWED_HOSTS?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const dbs = process.env.CADELYT_STAGING_ALLOWED_DBNAMS?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const users = process.env.CADELYT_STAGING_ALLOWED_USERS?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const serverIps = process.env.CADELYT_STAGING_ALLOWED_SERVER_IPS?.split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowLocalSocket =
    process.env.CADELYT_ALLOW_LOCAL_SOCKET === "1" ||
    process.env.CADELYT_ALLOW_LOCAL_SOCKET === "true";

  // Build prohibited endpoints from public/known production references without exposing secrets
  const prohibitedHosts: string[] = [EXPECTED_PRODUCTION_PROJECT_REF];
  if (process.env.SUPABASE_URL) {
    try {
      const u = new URL(process.env.SUPABASE_URL);
      if (u.hostname) prohibitedHosts.push(u.hostname);
    } catch {
      // Ignore URL parse error
    }
  }

  return {
    environment: "staging",
    allowedHosts: hosts,
    allowedDatabases: dbs,
    allowedUsers: users,
    allowedServerIps: serverIps,
    prohibitedHosts,
    allowLocalSocket,
  };
}

async function promptInteractiveConfirmation(expectedPhrase: string): Promise<boolean> {
  if (!process.stdin.isTTY) {
    console.error(
      "\n[FATAL] Non-interactive environment detected. Production initialization requires an interactive TTY.",
    );
    return false;
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolvePrompt) => {
    rl.question(
      `\n⚠️  PRODUCTION INITIALIZATION GATE ⚠️\n` +
        `This will apply migrations to the CADELYT Production Supabase database.\n` +
        `Target Project: ${EXPECTED_PRODUCTION_PROJECT_REF}\n\n` +
        `To confirm execution, type exactly:\n  ${expectedPhrase}\n\n> `,
      (answer) => {
        rl.close();
        if (answer.trim() === expectedPhrase) {
          resolvePrompt(true);
        } else {
          console.error("\n[FATAL] Confirmation phrase mismatch. Execution aborted.");
          resolvePrompt(false);
        }
      },
    );
  });
}

async function main() {
  const argv = process.argv.slice(2);

  if (argv.includes("--help") || argv.includes("-h")) {
    printUsage();
    process.exit(0);
  }

  const hasApply = argv.includes("--apply");
  const hasDryRun = argv.includes("--dry-run");

  if (hasApply && hasDryRun) {
    console.error(
      "[FATAL] Conflicting flags: Cannot supply both --dry-run and --apply simultaneously. Choose exactly one execution mode.",
    );
    process.exit(1);
  }

  const isApply = hasApply;
  const dryRun = !isApply;

  let environment: TargetEnvironment = "staging";
  let host = "127.0.0.1";
  let port = 5432;
  let database = "postgres";
  let user = "postgres";

  // Backup attestation CLI arguments
  let backupTypeArg: string | undefined;
  let recoveryTimeArg: string | undefined;
  let operatorArg: string | undefined;
  let ticketArg: string | undefined;
  let attestedAtArg: number | undefined;
  let backupStatusArg: string | undefined;
  let evidenceSourceArg: string | undefined;
  let artifactPathArg: string | undefined;
  let artifactSha256Arg: string | undefined;
  let dumpVersionArg: string | undefined;
  let restoreTestStatusArg: string | undefined;
  let restoreTestTimeArg: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const val = argv[i + 1];
    if (argv[i] === "--environment" && val) {
      if (val === "production" || val === "staging") {
        environment = val;
      } else {
        console.error(`[FATAL] Invalid --environment '${val}'. Must be 'staging' or 'production'.`);
        process.exit(1);
      }
      i++;
    } else if (argv[i] === "--host" && val) {
      host = val;
      i++;
    } else if (argv[i] === "--port" && val) {
      port = parseInt(val, 10);
      i++;
    } else if (argv[i] === "--database" && val) {
      database = val;
      i++;
    } else if (argv[i] === "--user" && val) {
      user = val;
      i++;
    } else if (argv[i] === "--backup-type" && val) {
      backupTypeArg = val;
      i++;
    } else if (argv[i] === "--recovery-time" && val) {
      recoveryTimeArg = val;
      i++;
    } else if (argv[i] === "--operator" && val) {
      operatorArg = val;
      i++;
    } else if (argv[i] === "--ticket" && val) {
      ticketArg = val;
      i++;
    } else if (argv[i] === "--attested-at" && val) {
      attestedAtArg = parseInt(val, 10);
      i++;
    } else if (argv[i] === "--backup-status" && val) {
      backupStatusArg = val;
      i++;
    } else if (argv[i] === "--evidence-source" && val) {
      evidenceSourceArg = val;
      i++;
    } else if (argv[i] === "--artifact-path" && val) {
      artifactPathArg = val;
      i++;
    } else if (argv[i] === "--artifact-sha256" && val) {
      artifactSha256Arg = val;
      i++;
    } else if (argv[i] === "--dump-version" && val) {
      dumpVersionArg = val;
      i++;
    } else if (argv[i] === "--restore-test-status" && val) {
      restoreTestStatusArg = val;
      i++;
    } else if (argv[i] === "--restore-test-time" && val) {
      restoreTestTimeArg = val;
      i++;
    }
  }

  console.log(`[Safe-Migration-Runner] Profile: ${environment.toUpperCase()}`);
  console.log(
    `[Safe-Migration-Runner] Mode:    ${dryRun ? "DRY-RUN (read-only)" : "APPLY (writes enabled)"}`,
  );
  console.log(`[Safe-Migration-Runner] Target:  user=${user} db=${database} host=${host}:${port}`);

  let backupAttestation: BackupAttestation | undefined;
  if (environment === "production") {
    const resolvedBackupType = (backupTypeArg ?? process.env.CADELYT_PRODUCTION_BACKUP_TYPE) as any;

    let computedSha256: string | undefined;
    let computedSizeBytes: number | undefined;

    if (resolvedBackupType === "LOGICAL") {
      const resolvedArtifactPath = artifactPathArg ?? process.env.CADELYT_PRODUCTION_BACKUP_ARTIFACT_PATH;
      if (resolvedArtifactPath) {
        if (!fs.existsSync(resolvedArtifactPath)) {
          console.error(
            `\n[FATAL] Production LOGICAL backup artifact not found at '${resolvedArtifactPath}'.`,
          );
          process.exit(1);
        }
        const stats = fs.statSync(resolvedArtifactPath);
        if (stats.size <= 0) {
          console.error(
            `\n[FATAL] Production LOGICAL backup artifact is empty (${stats.size} bytes).`,
          );
          process.exit(1);
        }
        computedSizeBytes = stats.size;
        const fileBuffer = fs.readFileSync(resolvedArtifactPath);
        computedSha256 = crypto.createHash("sha256").update(fileBuffer).digest("hex");

        const expectedSha = artifactSha256Arg ?? process.env.CADELYT_PRODUCTION_BACKUP_SHA256;
        if (expectedSha && expectedSha.trim().toLowerCase() !== computedSha256.toLowerCase()) {
          console.error(
            `\n[FATAL] Artifact SHA-256 mismatch:\n  Expected: ${expectedSha}\n  Computed: ${computedSha256}`,
          );
          process.exit(1);
        }
      } else {
        console.error(
          "\n[FATAL] Production LOGICAL backup attestation requires --artifact-path (or CADELYT_PRODUCTION_BACKUP_ARTIFACT_PATH) to verify file existence, compute SHA-256 digest, and calculate file size.",
        );
        process.exit(1);
      }
    }

    // Check backup attestation
    backupAttestation = {
      projectRef: EXPECTED_PRODUCTION_PROJECT_REF,
      backupType: resolvedBackupType,
      recoveryWindowOrSnapshotTime:
        recoveryTimeArg ?? process.env.CADELYT_PRODUCTION_RECOVERY_TIME ?? "",
      operatorIdentity: operatorArg ?? process.env.CADELYT_PRODUCTION_OPERATOR ?? "",
      changeTicket: ticketArg ?? process.env.CADELYT_PRODUCTION_CHANGE_TICKET ?? "",
      attestedAt:
        attestedAtArg ??
        (process.env.CADELYT_PRODUCTION_ATTESTED_AT
          ? parseInt(process.env.CADELYT_PRODUCTION_ATTESTED_AT, 10)
          : Date.now()),
      backupStatus: backupStatusArg ?? process.env.CADELYT_PRODUCTION_BACKUP_STATUS,
      evidenceSource: evidenceSourceArg ?? process.env.CADELYT_PRODUCTION_EVIDENCE_SOURCE,
      artifactSha256: computedSha256 ?? artifactSha256Arg ?? process.env.CADELYT_PRODUCTION_BACKUP_SHA256,
      artifactSizeBytes: computedSizeBytes,
      dumpVersion: dumpVersionArg ?? process.env.CADELYT_PRODUCTION_BACKUP_DUMP_VERSION,
      restoreTestStatus: restoreTestStatusArg ?? process.env.CADELYT_PRODUCTION_RESTORE_TEST_STATUS,
      restoreTestTimestamp: restoreTestTimeArg ?? process.env.CADELYT_PRODUCTION_RESTORE_TEST_TIME,
    };

    const attestationValidation = validateBackupAttestation(backupAttestation);
    if (!attestationValidation.valid) {
      console.error(
        `\n[FATAL] Production backup attestation invalid:\n${attestationValidation.reason}`,
      );
      process.exit(1);
    }

    // Require interactive confirmation in apply mode
    if (isApply) {
      const confirmed = await promptInteractiveConfirmation(CONFIRMATION_PHRASE_PRODUCTION);
      if (!confirmed) {
        process.exit(1);
      }
    }
  }

  const allowList = parseAllowListEnv(environment);

  // Synchronous pre-connection validation BEFORE credential resolution or network connection
  const preCheck = validatePreConnectionTarget(
    { host, port, database, user },
    allowList,
  );
  if (!preCheck.valid) {
    console.error(
      `\n[FATAL] Target rejected by pre-connection validation:\n${preCheck.reason}`,
    );
    process.exit(1);
  }

  // Resolve password: first check pgpass.conf (or PGPASSFILE / ~/.pgpass), falling back to process.env.PGPASSWORD
  const pgpassSecret = resolvePgpassPassword({
    host,
    port,
    database,
    user,
  });

  const sql = postgres({
    host,
    port,
    database,
    user,
    ...(pgpassSecret ? { password: pgpassSecret } : {}),
    ssl: "require",
    max: 1,
    connection: {
      application_name: `cadelyt_safe_migration_runner_${environment}`,
    },
  });

  try {
    const result = await executeMigrations(sql, {
      dryRun,
      targetConfig: {
        environment,
        backupAttestation,
        resolvedTarget: { host, port },
        allowList,
      },
    });

    console.log(`\n=== TARGET DATABASE IDENTITY ===`);
    console.log(`  Database Name:     ${result.plan.targetIdentity.databaseName}`);
    console.log(`  Connected Role:    ${result.plan.targetIdentity.currentUser}`);
    console.log(
      `  Server Address:    ${result.plan.targetIdentity.serverAddr ?? "<local/socket>"}`,
    );
    console.log(
      `  Server Version:    ${result.plan.targetIdentity.serverVersion.split(" ")[0]} ${result.plan.targetIdentity.serverVersion.split(" ")[1]}`,
    );
    console.log(
      `  Auth Schema:       ${result.plan.targetIdentity.hasAuthSchema ? "PRESENT" : "MISSING"}`,
    );
    console.log(
      `  Auth.uid():        ${result.plan.targetIdentity.hasAuthUid ? "PRESENT" : "MISSING"}`,
    );
    console.log(
      `  History Table:     ${result.plan.targetIdentity.hasMigrationHistoryTable ? "PRESENT" : "ABSENT"}`,
    );

    console.log(`\n=== STATE CLASSIFICATION ===`);
    console.log(`  Verdict:           ${result.plan.classification}`);
    console.log(`  Explanation:       ${result.plan.explanation}`);

    if (result.plan.alreadyApplied.length > 0) {
      console.log(`\n=== ALREADY APPLIED MIGRATIONS (${result.plan.alreadyApplied.length}) ===`);
      for (const m of result.plan.alreadyApplied) {
        console.log(
          `  [${m.sequence.toString().padStart(2, "0")}] ${m.filename} (applied: ${m.applied_at})`,
        );
      }
    }

    if (result.plan.pendingMigrations.length > 0) {
      console.log(`\n=== PENDING MIGRATIONS (${result.plan.pendingMigrations.length}) ===`);
      for (const m of result.plan.pendingMigrations) {
        console.log(
          `  [${m.sequence.toString().padStart(2, "0")}] ${m.filename} (sha256: ${m.sha256.slice(0, 12)}...)`,
        );
      }
    } else {
      console.log(`\n  No pending migrations to apply.`);
    }

    if (!result.success) {
      console.error(`\n[FATAL] Migration aborted or refused:\n${result.error}`);
      process.exit(1);
    }

    if (dryRun) {
      console.log(`\n[DRY-RUN COMPLETE] No database modifications were made.`);
      process.exit(0);
    }

    console.log(`\n[APPLY COMPLETE] Successfully applied ${result.appliedCount} migrations:`);
    for (const f of result.appliedFilenames) {
      console.log(`  ✓ ${f}`);
    }

    if (result.verification) {
      console.log(`\n=== POST-MIGRATION VERIFICATION ===`);
      console.log(`  Verification:      PASSED`);
      console.log(`  Tables Verified:   ${result.verification.tablesVerified.length} application tables`);
      console.log(`  RLS Security:      ${result.verification.rlsAllEnabled ? "ENABLED ON ALL TABLES" : "INCOMPLETE"}`);
      console.log(`  Policies:          ${result.verification.policiesCount} active policies`);
      console.log(`  Triggers:          ${result.verification.triggersCount} active triggers`);
    }
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("[FATAL] Runner crashed:", err);
  process.exit(1);
});
