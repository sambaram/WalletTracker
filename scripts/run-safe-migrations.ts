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
 */

import postgres from "postgres";
import { executeMigrations, type TargetAllowListConfig } from "../src/lib/safe-migration-runner";

function printUsage() {
  console.log(`
Usage:
  npx tsx scripts/run-safe-migrations.ts [--dry-run | --apply] [options]

Modes:
  --dry-run       (Default) Inspects database state, audits manifest, prints planned migrations. Performs NO writes.
  --apply         Executes pending migrations atomically in sequence. Requires valid allow-list configuration.

Options:
  --host <host>       Target database host (default: 127.0.0.1)
  --port <port>       Target database port (default: 5432)
  --database <name>   Target database name (default: postgres)
  --user <user>       Target database role (default: postgres)
  --help, -h          Print this help message.

Environment Allow-List Configuration (Required for --apply and --dry-run):
  CADELYT_STAGING_ALLOWED_HOSTS       Comma-separated host:port or host allow-list (e.g. "db.zafbemoqtnhtbccubfgu.supabase.co:5432")
  CADELYT_STAGING_ALLOWED_DBNAMS      Comma-separated database name allow-list (e.g. "postgres")
  CADELYT_STAGING_ALLOWED_USERS       Comma-separated database user allow-list (e.g. "postgres")
  CADELYT_STAGING_ALLOWED_SERVER_IPS  (Optional) Comma-separated server IP allow-list
  CADELYT_ALLOW_LOCAL_SOCKET          Set to "1" or "true" to permit local Unix socket/named pipe connections (default: refused)
`);
}

function parseAllowListEnv(): TargetAllowListConfig {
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
  const prohibitedHosts: string[] = ["jlocpfuhffavjrnqirnb"];
  if (process.env.SUPABASE_URL) {
    try {
      const u = new URL(process.env.SUPABASE_URL);
      if (u.hostname) prohibitedHosts.push(u.hostname);
    } catch {
      // Ignore URL parse error
    }
  }

  return {
    allowedHosts: hosts,
    allowedDatabases: dbs,
    allowedUsers: users,
    allowedServerIps: serverIps,
    prohibitedHosts,
    allowLocalSocket,
  };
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

  let host = "127.0.0.1";
  let port = 5432;
  let database = "postgres";
  let user = "postgres";

  for (let i = 0; i < argv.length; i++) {
    const val = argv[i + 1];
    if (argv[i] === "--host" && val) {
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
    }
  }

  console.log(
    `[Safe-Migration-Runner] Mode: ${dryRun ? "DRY-RUN (read-only)" : "APPLY (writes enabled)"}`,
  );
  console.log(`[Safe-Migration-Runner] Target: user=${user} db=${database} host=${host}:${port}`);

  const allowList = parseAllowListEnv();

  const sql = postgres({
    host,
    port,
    database,
    user,
    max: 1,
    connection: {
      application_name: "cadelyt_safe_migration_runner",
    },
  });

  try {
    const result = await executeMigrations(sql, {
      dryRun,
      targetConfig: {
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
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("[FATAL] Runner crashed:", err);
  process.exit(1);
});
