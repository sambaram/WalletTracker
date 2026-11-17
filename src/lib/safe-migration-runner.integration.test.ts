import { describe, expect, it, beforeAll, afterAll } from "vitest";
import postgres from "postgres";
import { resolve } from "node:path";
import {
  planMigrations,
  executeMigrations,
  readMigrationHistory,
  inspectDatabaseIdentity,
  validateTargetAllowList,
  MIGRATION_HISTORY_TABLE_DDL,
} from "./safe-migration-runner";
import { MIGRATION_MANIFEST, type MigrationManifestEntry } from "./migration-manifest";

// Import disposable test harness from entire-page-pixel-catcher-main
import {
  provisionEphemeralInstance,
  stopEphemeralInstance,
  removeRunDataDirectory,
} from "../../../entire-page-pixel-catcher-main/scripts/disposable/harness.mjs";

interface EphemeralCluster {
  binDir: string;
  dataDir: string;
  passwordFile: string;
  connection: {
    host: string;
    port: number;
    user: string;
    password?: string;
  };
}

describe("safe-migration-runner integration with disposable PostgreSQL 17 cluster", () => {
  let cluster: EphemeralCluster;
  let adminSql: postgres.Sql;

  beforeAll(async () => {
    // Spin up an ephemeral PostgreSQL 17 cluster on an isolated port (e.g. 5498)
    const rawCluster = (await provisionEphemeralInstance({
      pgBinDir: "C:\\Program Files\\PostgreSQL\\17\\bin",
      workRoot: "C:\\Users\\Adm\\AppData\\Local\\Temp\\cadelyt_verify",
      port: 5498,
      log: () => {},
    })) as EphemeralCluster;

    cluster = rawCluster;

    adminSql = postgres({
      host: cluster.connection.host,
      port: cluster.connection.port,
      user: cluster.connection.user,
      password: cluster.connection.password,
      database: "postgres",
      max: 2,
    });

    // Ensure cluster-wide roles exist outside transaction blocks
    await adminSql.unsafe(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticator') THEN CREATE ROLE authenticator NOLOGIN; END IF;
      END $$;
    `);
  }, 120000);

  afterAll(async () => {
    if (adminSql) {
      await adminSql.end({ timeout: 5 }).catch(() => {});
    }
    if (cluster) {
      try {
        stopEphemeralInstance(cluster, () => {});
      } catch (err) {
        void err;
      }
      try {
        removeRunDataDirectory(cluster.dataDir);
      } catch (err) {
        void err;
      }
    }
  }, 30000);

  async function createIsolatedTestDb(dbName: string): Promise<postgres.Sql> {
    await adminSql.unsafe(`CREATE DATABASE "${dbName}";`);
    return postgres({
      host: cluster.connection.host,
      port: cluster.connection.port,
      user: cluster.connection.user,
      password: cluster.connection.password,
      database: dbName,
      max: 5,
    });
  }

  async function destroyIsolatedTestDb(dbName: string, sql: postgres.Sql) {
    await sql.end({ timeout: 5 }).catch(() => {});
    await adminSql.unsafe(`
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE datname = '${dbName}' AND pid <> pg_backend_pid();
    `);
    await adminSql.unsafe(`DROP DATABASE IF EXISTS "${dbName}";`);
  }

  it("Scenario 1: Fresh database without Supabase auth is refused fail-closed (S4)", async () => {
    const dbName = `test_s1_refusal_${Date.now()}`;
    const sql = await createIsolatedTestDb(dbName);
    try {
      const plan = await planMigrations(sql);
      expect(plan.classification).toBe("S4_UNKNOWN_OR_INCONSISTENT");
      expect(plan.pendingMigrations).toHaveLength(0);
      expect(plan.explanation).toContain("missing prerequisite 'auth' schema");

      // Attempting execution fails closed
      const res = await executeMigrations(sql, {
        dryRun: false,
        targetConfig: { bypassAllowListForTesting: true },
      });
      expect(res.success).toBe(false);
      expect(res.appliedCount).toBe(0);
    } finally {
      await destroyIsolatedTestDb(dbName, sql);
    }
  });

  it("Scenario 2: Fresh database with Supabase auth classifies as S1_CLEAN and supports dry-run without writing", async () => {
    const dbName = `test_s1_clean_${Date.now()}`;
    const sql = await createIsolatedTestDb(dbName);
    try {
      // Seed minimal Supabase auth shim
      await sql.unsafe(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT '00000000-0000-0000-0000-000000000000'::uuid;
        $$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);

      const dryRunRes = await executeMigrations(sql, {
        dryRun: true,
        targetConfig: { bypassAllowListForTesting: true },
      });
      expect(dryRunRes.success).toBe(true);
      expect(dryRunRes.dryRun).toBe(true);
      expect(dryRunRes.plan.classification).toBe("S1_CLEAN");
      // Derived, not hardcoded: the manifest length is asserted separately in
      // migration-manifest.test.ts, so this stays correct as migrations are added.
      expect(dryRunRes.plan.pendingMigrations).toHaveLength(MIGRATION_MANIFEST.length);
      expect(dryRunRes.appliedCount).toBe(0);

      // Verify no tables were created in dry-run
      const tables = await sql<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public';
      `;
      expect(tables).toHaveLength(0);
    } finally {
      await destroyIsolatedTestDb(dbName, sql);
    }
  });

  it("Scenario 3: Successfully applies all 13 migrations to a clean database atomically with history tracking", async () => {
    const dbName = `test_full_apply_${Date.now()}`;
    const sql = await createIsolatedTestDb(dbName);
    try {
      await sql.unsafe(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT '00000000-0000-0000-0000-000000000000'::uuid;
        $$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);

      const applyRes = await executeMigrations(sql, {
        dryRun: false,
        targetConfig: { bypassAllowListForTesting: true },
      });
      expect(applyRes.success).toBe(true);
      expect(applyRes.dryRun).toBe(false);
      expect(applyRes.appliedCount).toBe(MIGRATION_MANIFEST.length);
      expect(applyRes.appliedFilenames).toHaveLength(MIGRATION_MANIFEST.length);

      // Verify history records
      const history = await readMigrationHistory(sql);
      expect(history).toHaveLength(MIGRATION_MANIFEST.length);
      for (let i = 0; i < MIGRATION_MANIFEST.length; i++) {
        expect(history[i]?.sequence).toBe(i);
        expect(history[i]?.filename).toBe(MIGRATION_MANIFEST[i]?.filename);
        expect(history[i]?.sha256).toBe(MIGRATION_MANIFEST[i]?.sha256);
      }

      // Check second run: immediately recognizes S3_MIGRATED and does nothing
      const secondRun = await executeMigrations(sql, {
        dryRun: false,
        targetConfig: { bypassAllowListForTesting: true },
      });
      expect(secondRun.success).toBe(true);
      expect(secondRun.plan.classification).toBe("S3_MIGRATED");
      expect(secondRun.appliedCount).toBe(0);
    } finally {
      await destroyIsolatedTestDb(dbName, sql);
    }
  });

  it("Scenario 4: S2_LEGACY_0000 is REFUSED by default to protect baseline integrity", async () => {
    const dbName = `test_s2_refusal_${Date.now()}`;
    const sql = await createIsolatedTestDb(dbName);
    try {
      await sql.unsafe(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT '00000000-0000-0000-0000-000000000000'::uuid;
        $$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);

      // Manually apply legacy 0000 without history table
      const { readFileSync } = await import("node:fs");
      const m0Content = readFileSync(
        resolve(process.cwd(), "drizzle/migrations/0000_migration.sql"),
        "utf8",
      );
      await sql.unsafe(m0Content);

      const plan = await planMigrations(sql);
      expect(plan.classification).toBe("S2_LEGACY_0000");
      expect(plan.explanation).toContain(
        "automatic baseline adoption based on table names is REFUSED",
      );

      // Execution must fail closed without writing history or modifying database
      const applyRes = await executeMigrations(sql, {
        dryRun: false,
        targetConfig: { bypassAllowListForTesting: true },
      });
      expect(applyRes.success).toBe(false);
      expect(applyRes.appliedCount).toBe(0);
      expect(applyRes.error).toContain("REFUSED");

      // Verify no history table was created
      const history = await readMigrationHistory(sql);
      expect(history).toHaveLength(0);
    } finally {
      await destroyIsolatedTestDb(dbName, sql);
    }
  });

  it("Scenario 5: Altered migration hash on disk or in history fails closed", async () => {
    const dbName = `test_corrupt_hash_${Date.now()}`;
    const sql = await createIsolatedTestDb(dbName);
    try {
      await sql.unsafe(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT '00000000-0000-0000-0000-000000000000'::uuid;
        $$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);

      const corruptedManifest: MigrationManifestEntry[] = [
        ...MIGRATION_MANIFEST.slice(0, 5),
        {
          sequence: 5,
          filename: "0005_fix_trigger_helper_execute_and_search_path.sql",
          sha256: "0000000000000000000000000000000000000000000000000000000000000000",
        },
        ...MIGRATION_MANIFEST.slice(6),
      ];

      const res = await executeMigrations(sql, {
        dryRun: false,
        manifest: corruptedManifest,
        targetConfig: { bypassAllowListForTesting: true },
      });

      expect(res.success).toBe(false);
      expect(res.error).toBeDefined();
    } finally {
      await destroyIsolatedTestDb(dbName, sql);
    }
  });

  it("Scenario 6: Missing migration file fails audit and refuses execution", async () => {
    const dbName = `test_missing_file_${Date.now()}`;
    const sql = await createIsolatedTestDb(dbName);
    try {
      await sql.unsafe(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT '00000000-0000-0000-0000-000000000000'::uuid;
        $$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);

      const missingFileManifest: MigrationManifestEntry[] = [
        ...MIGRATION_MANIFEST,
        {
          sequence: 13,
          filename: "0013_nonexistent_file.sql",
          sha256: "0000000000000000000000000000000000000000000000000000000000000000",
        },
      ];

      const res = await executeMigrations(sql, {
        dryRun: false,
        manifest: missingFileManifest,
        targetConfig: { bypassAllowListForTesting: true },
      });

      expect(res.success).toBe(false);
      expect(res.error).toContain("Manifest migration file missing on disk");
    } finally {
      await destroyIsolatedTestDb(dbName, sql);
    }
  });

  it("Scenario 7: Simulates intermediate state recovery when process stops between migrations", async () => {
    const dbName = `test_intermediate_resume_${Date.now()}`;
    const sql = await createIsolatedTestDb(dbName);
    try {
      await sql.unsafe(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT '00000000-0000-0000-0000-000000000000'::uuid;
        $$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);

      // Partial run: apply only first 5 migrations (0000-0004)
      const partialManifest = MIGRATION_MANIFEST.slice(0, 5);
      const resPartial = await executeMigrations(sql, {
        dryRun: false,
        manifest: partialManifest,
        skipDirectoryAudit: true,
        targetConfig: { bypassAllowListForTesting: true },
      });
      expect(resPartial.success).toBe(true);
      expect(resPartial.appliedCount).toBe(5);

      // Now run the full runner. The runner must identify PARTIALLY_MIGRATED_VALID
      // state and resume exactly from the 6th migration (0005).
      // Counts are derived from the manifest rather than hardcoded, so adding a
      // migration does not silently break this scenario.
      const alreadyAppliedCount = 5;
      const resumePlan = await planMigrations(sql, MIGRATION_MANIFEST);
      expect(resumePlan.classification).toBe("PARTIALLY_MIGRATED_VALID");
      expect(resumePlan.alreadyApplied).toHaveLength(alreadyAppliedCount);
      expect(resumePlan.pendingMigrations).toHaveLength(
        MIGRATION_MANIFEST.length - alreadyAppliedCount,
      );
      expect(resumePlan.pendingMigrations[0]?.filename).toBe(
        "0005_fix_trigger_helper_execute_and_search_path.sql",
      );

      // Resume execution. The runner applies the remaining migrations and then
      // verifies the resulting schema.
      const resumeRes = await executeMigrations(sql, {
        dryRun: false,
        manifest: MIGRATION_MANIFEST,
        targetConfig: { bypassAllowListForTesting: true },
      });
      expect(resumeRes.success).toBe(true);
      expect(resumeRes.appliedCount).toBe(MIGRATION_MANIFEST.length - alreadyAppliedCount);

      // Full history is now every manifest entry
      const finalHistory = await readMigrationHistory(sql);
      expect(finalHistory).toHaveLength(MIGRATION_MANIFEST.length);
    } finally {
      await destroyIsolatedTestDb(dbName, sql);
    }
  });

  it("Scenario 8: Simulated failure during migration execution rolls back and does not record history", async () => {
    const dbName = `test_simulated_fail_${Date.now()}`;
    const sql = await createIsolatedTestDb(dbName);
    try {
      await sql.unsafe(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT '00000000-0000-0000-0000-000000000000'::uuid;
        $$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);

      await sql.unsafe(MIGRATION_HISTORY_TABLE_DDL);

      // Attempt an atomic transaction that fails mid-way
      let threw = false;
      try {
        await sql.begin(async (tx) => {
          await tx.unsafe(`CREATE TABLE public.aborted_table (id int);`);
          // Deliberate syntax error
          await tx.unsafe(`CREATE TABLE syntax error table;`);
          await tx`
            INSERT INTO cadelyt_meta.migration_history (sequence, filename, sha256)
            VALUES (999, '9999_failed.sql', '0000000000000000000000000000000000000000000000000000000000000000');
          `;
        });
      } catch {
        threw = true;
      }
      expect(threw).toBe(true);

      // Verify rollback
      const tables = await sql<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename = 'aborted_table';
      `;
      expect(tables).toHaveLength(0);

      const history = await readMigrationHistory(sql);
      expect(history).toHaveLength(0);
    } finally {
      await destroyIsolatedTestDb(dbName, sql);
    }
  });

  it("Scenario 9: Unrecognized or partially applied tables without history fail closed (S4)", async () => {
    const dbName = `test_dirty_fail_closed_${Date.now()}`;
    const sql = await createIsolatedTestDb(dbName);
    try {
      await sql.unsafe(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT '00000000-0000-0000-0000-000000000000'::uuid;
        $$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);

      // Create an unexpected or drifted table
      await sql.unsafe(`CREATE TABLE public.unexpected_drift_table (id serial PRIMARY KEY);`);

      const plan = await planMigrations(sql);
      expect(plan.classification).toBe("S4_UNKNOWN_OR_INCONSISTENT");
      expect(plan.explanation).toContain("unexpected public tables");

      const res = await executeMigrations(sql, {
        dryRun: false,
        targetConfig: { bypassAllowListForTesting: true },
      });
      expect(res.success).toBe(false);
      expect(res.appliedCount).toBe(0);
    } finally {
      await destroyIsolatedTestDb(dbName, sql);
    }
  }, 20000);

  it("Scenario 10: Concurrent runner processes serialize safely via advisory lock without duplicate applications", async () => {
    const dbName = `test_concurrency_${Date.now()}`;
    const sql1 = await createIsolatedTestDb(dbName);

    // Second connection pool representing an independent concurrent process
    const sql2 = postgres({
      host: cluster.connection.host,
      port: cluster.connection.port,
      user: cluster.connection.user,
      password: cluster.connection.password,
      database: dbName,
      max: 5,
    });

    try {
      await sql1.unsafe(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT '00000000-0000-0000-0000-000000000000'::uuid;
        $$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);

      // Launch both runner processes concurrently
      const [res1, res2] = await Promise.all([
        executeMigrations(sql1, {
          dryRun: false,
          targetConfig: { bypassAllowListForTesting: true },
        }),
        executeMigrations(sql2, {
          dryRun: false,
          targetConfig: { bypassAllowListForTesting: true },
        }),
      ]);

      // Both should report success: one executed the migrations, the other waited on advisory lock and observed S3_MIGRATED
      expect(res1.success).toBe(true);
      expect(res2.success).toBe(true);

      const totalApplied = res1.appliedCount + res2.appliedCount;
      const expectedTotal = MIGRATION_MANIFEST.length;
      expect(totalApplied).toBe(expectedTotal);
      expect(res1.appliedCount === expectedTotal || res2.appliedCount === expectedTotal).toBe(true);
      expect(res1.appliedCount === 0 || res2.appliedCount === 0).toBe(true);

      // Verify migration history has exactly one record per migration, no duplicates
      const history = await readMigrationHistory(sql1);
      expect(history).toHaveLength(expectedTotal);
      for (let i = 0; i < expectedTotal; i++) {
        expect(history[i]?.sequence).toBe(i);
      }
    } finally {
      await sql2.end({ timeout: 5 }).catch(() => {});
      await destroyIsolatedTestDb(dbName, sql1);
    }
  }, 30000);

  it("Scenario 10b: Deterministic lock contention barrier and 10s bounded timeout refusal", async () => {
    const dbName = `test_contention_${Date.now()}`;
    const sqlOwner = await createIsolatedTestDb(dbName);
    const sqlRunner = postgres({
      host: cluster.connection.host,
      port: cluster.connection.port,
      user: cluster.connection.user,
      password: cluster.connection.password,
      database: dbName,
      max: 5,
    });

    try {
      await sqlOwner.unsafe(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT '00000000-0000-0000-0000-000000000000'::uuid;
        $$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);

      // 1. Reserve a dedicated connection on sqlOwner and hold the advisory lock
      const holdingSession = await sqlOwner.reserve();
      const lockAcquired = await holdingSession<{ acquired: boolean }[]>`
        SELECT pg_try_advisory_lock(847291038) AS acquired;
      `;
      expect(lockAcquired[0]?.acquired).toBe(true);

      try {
        // 2. Attempt to run executeMigrations while lock is held, with a short bounded timeout (1500ms)
        const startTime = Date.now();
        let timeoutError: Error | null = null;
        try {
          await executeMigrations(sqlRunner, {
            dryRun: false,
            targetConfig: {
              bypassAllowListForTesting: true,
              lockTimeoutMs: 1500,
            },
          });
        } catch (err) {
          timeoutError = err as Error;
        }

        const elapsed = Date.now() - startTime;
        expect(timeoutError).not.toBeNull();
        expect(timeoutError?.message).toContain(
          "Timed out after 1500ms waiting to acquire PostgreSQL migration advisory lock",
        );
        expect(elapsed).toBeGreaterThanOrEqual(1400); // Verified bounded wait duration
      } finally {
        // 3. Release the lock and the holding session
        await holdingSession`SELECT pg_advisory_unlock(847291038);`;
        holdingSession.release();
      }

      // 4. Now that lock is freed, executeMigrations succeeds cleanly
      const successRes = await executeMigrations(sqlRunner, {
        dryRun: false,
        targetConfig: { bypassAllowListForTesting: true },
      });
      expect(successRes.success).toBe(true);
      expect(successRes.appliedCount).toBe(MIGRATION_MANIFEST.length);

      const history = await readMigrationHistory(sqlRunner);
      expect(history).toHaveLength(MIGRATION_MANIFEST.length);
    } finally {
      await sqlRunner.end({ timeout: 5 }).catch(() => {});
      await destroyIsolatedTestDb(dbName, sqlOwner);
    }
  }, 35000);

  it("Scenario 11: Target allow-list validation blocks apply when configuration is missing or target is unapproved", async () => {
    const dbName = `test_allowlist_${Date.now()}`;
    const sql = await createIsolatedTestDb(dbName);
    try {
      await sql.unsafe(`
        CREATE SCHEMA IF NOT EXISTS auth;
        CREATE TABLE IF NOT EXISTS auth.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text);
        CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
          SELECT '00000000-0000-0000-0000-000000000000'::uuid;
        $$;
        GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      `);

      // 1. Missing allow-list configuration blocks apply
      const resMissing = await executeMigrations(sql, {
        dryRun: false,
        targetConfig: {
          resolvedTarget: { host: cluster.connection.host, port: cluster.connection.port },
          allowList: {},
        },
      });
      expect(resMissing.success).toBe(false);
      expect(resMissing.error).toContain("Target allow-list configuration is incomplete");

      // 2. Unapproved host blocks apply (server IP / host does not match allowedHosts)
      const resWrongHost = await executeMigrations(sql, {
        dryRun: false,
        targetConfig: {
          resolvedTarget: { host: cluster.connection.host, port: cluster.connection.port },
          allowList: {
            allowedHosts: ["other-staging-host.internal:5432"],
            allowedDatabases: [dbName],
            allowedUsers: [cluster.connection.user],
          },
        },
      });
      expect(resWrongHost.success).toBe(false);
      expect(resWrongHost.error).toMatch(/Target database server IP|Target host/);

      // 3. Approved target allows apply
      const resApproved = await executeMigrations(sql, {
        dryRun: false,
        targetConfig: {
          resolvedTarget: { host: cluster.connection.host, port: cluster.connection.port },
          allowList: {
            allowedHosts: [`${cluster.connection.host}:${cluster.connection.port}`, "127.0.0.1"],
            allowedDatabases: [dbName],
            allowedUsers: [cluster.connection.user],
          },
        },
      });
      expect(resApproved.success).toBe(true);
      expect(resApproved.appliedCount).toBe(MIGRATION_MANIFEST.length);

      // 4. NULL server address (local socket) is refused unless allowLocalSocket is set
      const fakeSocketIdentity = {
        databaseName: dbName,
        currentUser: cluster.connection.user,
        serverAddr: null,
        serverVersion: "PostgreSQL 17.0",
        hasAuthSchema: true,
        hasAuthUid: true,
        hasMigrationHistoryTable: true,
      };
      const socketCheckDefault = validateTargetAllowList(
        fakeSocketIdentity,
        { host: cluster.connection.host, port: cluster.connection.port },
        {
          allowedHosts: [`${cluster.connection.host}:${cluster.connection.port}`, "127.0.0.1"],
          allowedDatabases: [dbName],
          allowedUsers: [cluster.connection.user],
        },
      );
      expect(socketCheckDefault.valid).toBe(false);
      expect(socketCheckDefault.reason).toContain(
        "Connected server address is NULL (local socket/pipe)",
      );

      const socketCheckAllowed = validateTargetAllowList(
        fakeSocketIdentity,
        { host: cluster.connection.host, port: cluster.connection.port },
        {
          allowedHosts: [`${cluster.connection.host}:${cluster.connection.port}`, "127.0.0.1"],
          allowedDatabases: [dbName],
          allowedUsers: [cluster.connection.user],
          allowLocalSocket: true,
        },
      );
      expect(socketCheckAllowed.valid).toBe(true);
    } finally {
      await destroyIsolatedTestDb(dbName, sql);
    }
  }, 25000);
});
