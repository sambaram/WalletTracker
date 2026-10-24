/**
 * Automated Verification Runner for Migrations 0000-0007 & Billing Settlement Invariants.
 *
 * HARD SAFETY GUARDS:
 * 1. Loopback-only: target host must be strictly '127.0.0.1', 'localhost', or '::1'.
 * 2. Dedicated config only: NEVER inherits from process.env.DATABASE_URL, SUPABASE_URL,
 *    or any cloud settings.
 * 3. Server Disposable Identity Proof: verifies the connected server is a non-production/disposable
 *    database instance (checks for absence of production markers and verifies it is a local server).
 * 4. Identifier Safety: database names are strictly validated against a safe regex (`^cadelyt_disposable_[a-z0-9_]+$`)
 *    and properly quoted using sql.unsafe with pg-escaped identifiers.
 * 5. Deterministic, scoped teardown: cleanup ONLY drops the exact database created by this run,
 *    refusing to drop any database that doesn't match the strict disposable prefix.
 * 6. Concurrency: tests concurrent settlements using independent database sessions.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import postgres from "postgres";

export const MIGRATIONS = [
  "0000_migration.sql",
  "0001_wallet_activity.sql",
  "0002_wallet_activity_repair_attempts.sql",
  "0003_harden_wallet_limit_and_owner_guard.sql",
  "0004_harden_service_role_trust_boundary.sql",
  "0005_fix_trigger_helper_execute_and_search_path.sql",
  "0006_billing_invoices_and_payments.sql",
  "0007_billing_payment_hardening.sql",
] as const;

export interface DisposableDbConfig {
  host: string;
  port: number;
  user: string;
  password?: string | undefined;
}

export const DISPOSABLE_DB_PREFIX = "cadelyt_disposable_";

/**
 * Returns a safely double-quoted PostgreSQL identifier string for use in sql.unsafe().
 * This is the ONLY correct way to inject a database name into CREATE/DROP DATABASE DDL
 * in postgres.js 3.x, because sql(ident) returns a Fragment object that only works inside
 * tagged template literals — it serialises to "[object Object]" in a regular JS template string.
 */
export function pgQuoteIdent(name: string): string {
  return '"' + name.replace(/"/g, '""') + '"';
}

/**
 * Validates that the target is explicitly loopback and not inherited from cloud/env.
 */
export function assertSafeLocalHost(host: string): void {
  if (!host || typeof host !== "string") {
    throw new Error("SAFETY REFUSAL: Missing or invalid host parameter.");
  }
  const cleanHost = host.trim().toLowerCase();
  const allowed = ["127.0.0.1", "localhost", "::1"];
  if (!allowed.includes(cleanHost)) {
    throw new Error(
      `SAFETY REFUSAL: Target host '${cleanHost}' is NOT a permitted local loopback host.`,
    );
  }
}

/**
 * Helper to safely execute a query with temporary role switching and guaranteed RESET ROLE.
 */
export async function withTemporaryRole<T>(
  sql: postgres.Sql,
  role: "authenticated" | "anon",
  fn: () => Promise<T>,
): Promise<T> {
  await sql.unsafe(`SET ROLE ${sql(role)};`);
  try {
    return await fn();
  } finally {
    await sql.unsafe(`RESET ROLE;`);
  }
}
export function assertValidDisposableDbName(dbName: string): void {
  if (!dbName || !dbName.startsWith(DISPOSABLE_DB_PREFIX)) {
    throw new Error(
      `SAFETY REFUSAL: Database name '${dbName}' does not start with '${DISPOSABLE_DB_PREFIX}'.`,
    );
  }
  if (!/^[a-z0-9_]{19,63}$/.test(dbName)) {
    throw new Error(`SAFETY REFUSAL: Database name '${dbName}' contains invalid characters.`);
  }
}

/**
 * Checks server identity: ensures the server is local, not a remote replica or production DB.
 */
export async function assertServerIsDisposableInstance(sql: postgres.Sql): Promise<void> {
  // Check 1: Ensure inet_server_addr is loopback or null (Unix domain socket)
  const rows = await sql<
    { server_addr: string | null }[]
  >`SELECT inet_server_addr()::text AS server_addr;`;
  const addr = rows[0]?.["server_addr"];
  if (addr && addr !== "127.0.0.1" && addr !== "::1") {
    throw new Error(`SAFETY REFUSAL: Connected server reports non-loopback IP: ${addr}`);
  }

  // Check 2: Ensure server is not in recovery (not a replica)
  const recRows = await sql<{ in_recovery: boolean }[]>`SELECT pg_is_in_recovery() AS in_recovery;`;
  if (recRows[0]?.["in_recovery"]) {
    throw new Error("SAFETY REFUSAL: Connected server is in recovery mode (read-only replica).");
  }

  // Check 3: Check for absence of unexpected production databases
  const prodDbs = await sql<{ datname: string }[]>`
    SELECT datname FROM pg_database WHERE datname IN ('cadelyt_production', 'production', 'prod');
  `;
  if (prodDbs.length > 0) {
    throw new Error("SAFETY REFUSAL: Instance contains databases indicating production usage.");
  }
}

export interface VerificationResult {
  success: boolean;
  disposableDbName: string;
  invariants: {
    testA_firstSettlement: boolean;
    testB_idempotentNoExtension: boolean;
    testC_signatureReplayRejected: boolean;
    testD_underpaymentRejected: boolean;
    testE_authenticatedRoleDenied: boolean;
    testF_anonRoleDenied: boolean;
    testG_concurrentSettlementsSingleEntitlement: boolean;
  };
}

/**
 * Executes full verification against a safe, disposable local PostgreSQL database.
 */
export async function runDisposableVerification(
  config: DisposableDbConfig,
): Promise<VerificationResult> {
  // Step 1: Strict Host Validation
  assertSafeLocalHost(config.host);

  // Generate strictly validated random test DB name
  const randomSuffix = `${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const testDbName = `${DISPOSABLE_DB_PREFIX}${randomSuffix}`;
  assertValidDisposableDbName(testDbName);

  // Connect to postgres maintenance DB to verify server and create disposable db
  const adminSql = postgres({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: "postgres",
    max: 1,
    connection: {
      application_name: "cadelyt_disposable_runner_admin",
    },
  });

  let createdSuccessfully = false;
  try {
    await assertServerIsDisposableInstance(adminSql);
    await adminSql.unsafe(`CREATE DATABASE ${pgQuoteIdent(testDbName)};`);
    createdSuccessfully = true;
  } finally {
    await adminSql.end();
  }

  if (!createdSuccessfully) {
    throw new Error(`Failed to create disposable test database '${testDbName}'.`);
  }

  // Connect to the newly created disposable database
  const sql = postgres({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: testDbName,
    max: 10,
    connection: {
      application_name: "cadelyt_disposable_runner_worker",
    },
  });

  try {
    // Initialize Supabase simulation environment (roles, schemas, mocks)
    await sql.unsafe(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
          CREATE ROLE anon NOLOGIN;
        END IF;
        IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'authenticated') THEN
          CREATE ROLE authenticated NOLOGIN;
        END IF;
        IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'service_role') THEN
          CREATE ROLE service_role NOLOGIN;
        END IF;
      END $$;

      CREATE SCHEMA IF NOT EXISTS auth;
      CREATE TABLE IF NOT EXISTS auth.users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        email text
      );
      CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT COALESCE(
          current_setting('request.jwt.claim.sub', true)::uuid,
          '00000000-0000-0000-0000-000000000000'::uuid
        );
      $$;
      GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
      GRANT SELECT ON auth.users TO anon, authenticated, service_role;
    `);

    // Sequentially apply migrations 0000 to 0007
    const migrationsDir = resolve(process.cwd(), "drizzle/migrations");
    for (const migFile of MIGRATIONS) {
      const sqlContent = readFileSync(resolve(migrationsDir, migFile), "utf8");
      await sql.unsafe(sqlContent);
    }

    // Prepare test entities
    const userRows = await sql<
      { id: string }[]
    >`INSERT INTO auth.users (email) VALUES ('tester@cadelyt.local') RETURNING id;`;
    const userId = userRows[0]?.["id"];
    if (!userId) throw new Error("Failed to create test user in disposable DB.");

    const sig1 =
      "5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUc";
    const sig2 =
      "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofMTSgmtUVbvR83WYQRNbgpuDQToNyp53YBLbPnYHWHLvVz6";

    const inv1Rows = await sql<{ id: string }[]>`
      INSERT INTO public.invoices (
        user_id, plan_id, amount_lamports, recipient_address, status, expires_at
      ) VALUES (
        ${userId}, 'pro', 100000000, 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw', 'pending', now() + interval '1 hour'
      ) RETURNING id;
    `;
    const invoice1Id = inv1Rows[0]?.["id"];
    if (!invoice1Id) throw new Error("Failed to create test invoice1 in disposable DB.");

    // Test A: First settlement grants entitlement and sets settlement_status = 'applied'
    const settleRows1 = await sql<{ res: string }[]>`
      SELECT public.billing_apply_invoice_payment(
        ${invoice1Id}::uuid, ${userId}::uuid, ${sig1}, 100000000::bigint, now(), 30
      ) as res;
    `;
    const testA = settleRows1[0]?.["res"] === "applied";

    // Test B: Idempotent re-settlement returns 'already_applied' and leaves current_period_end unchanged
    const subRows1 = await sql<
      { current_period_end: string }[]
    >`SELECT current_period_end FROM public.subscriptions WHERE user_id = ${userId}::uuid;`;
    const periodEndStr1 = subRows1[0]?.["current_period_end"];
    const periodEnd1 = periodEndStr1 ? new Date(periodEndStr1).getTime() : 0;

    const settleRows2 = await sql<{ res: string }[]>`
      SELECT public.billing_apply_invoice_payment(
        ${invoice1Id}::uuid, ${userId}::uuid, ${sig1}, 100000000::bigint, now(), 30
      ) as res;
    `;
    const subRows2 = await sql<
      { current_period_end: string }[]
    >`SELECT current_period_end FROM public.subscriptions WHERE user_id = ${userId}::uuid;`;
    const periodEndStr2 = subRows2[0]?.["current_period_end"];
    const periodEnd2 = periodEndStr2 ? new Date(periodEndStr2).getTime() : 0;

    const testB = settleRows2[0]?.["res"] === "already_applied" && periodEnd1 === periodEnd2;

    // Test C: Replay defense across different invoices (P0003)
    const inv2Rows = await sql<{ id: string }[]>`
      INSERT INTO public.invoices (
        user_id, plan_id, amount_lamports, recipient_address, status, expires_at
      ) VALUES (
        ${userId}, 'pro', 100000000, 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw', 'pending', now() + interval '1 hour'
      ) RETURNING id;
    `;
    const invoice2Id = inv2Rows[0]?.["id"];
    if (!invoice2Id) throw new Error("Failed to create test invoice2 in disposable DB.");

    let testC = false;
    try {
      await sql`
        SELECT public.billing_apply_invoice_payment(
          ${invoice2Id}::uuid, ${userId}::uuid, ${sig1}, 100000000::bigint, now(), 30
        );
      `;
    } catch (err: unknown) {
      if (
        (err as { code?: string }).code === "P0003" ||
        (err as { sqlstate?: string }).sqlstate === "P0003"
      ) {
        testC = true;
      }
    }

    // Test D: Underpayment rejected (P0002)
    let testD = false;
    try {
      await sql`
        SELECT public.billing_apply_invoice_payment(
          ${invoice2Id}::uuid, ${userId}::uuid, ${sig2}, 50000000::bigint, now(), 30
        );
      `;
    } catch (err: unknown) {
      if (
        (err as { code?: string }).code === "P0002" ||
        (err as { sqlstate?: string }).sqlstate === "P0002"
      ) {
        testD = true;
      }
    }

    // Test E: Authenticated role denied execution (42501)
    let testE = false;
    try {
      await withTemporaryRole(sql, "authenticated", async () => {
        await sql`
          SELECT public.billing_apply_invoice_payment(
            ${invoice2Id}::uuid, ${userId}::uuid, ${sig2}, 100000000::bigint, now(), 30
          );
        `;
      });
    } catch (err: unknown) {
      if (
        (err as { code?: string }).code === "42501" ||
        (err as { sqlstate?: string }).sqlstate === "42501"
      ) {
        testE = true;
      }
    }

    // Test F: Anon role denied execution (42501)
    let testF = false;
    try {
      await withTemporaryRole(sql, "anon", async () => {
        await sql`
          SELECT public.billing_apply_invoice_payment(
            ${invoice2Id}::uuid, ${userId}::uuid, ${sig2}, 100000000::bigint, now(), 30
          );
        `;
      });
    } catch (err: unknown) {
      if (
        (err as { code?: string }).code === "42501" ||
        (err as { sqlstate?: string }).sqlstate === "42501"
      ) {
        testF = true;
      }
    }

    // Test G: Concurrent settlement race with independent database sessions
    // Two separate connections race to settle the same invoice with two distinct signatures
    const invConcRows = await sql<{ id: string }[]>`
      INSERT INTO public.invoices (
        user_id, plan_id, amount_lamports, recipient_address, status, expires_at
      ) VALUES (
        ${userId}, 'pro', 100000000, 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw', 'pending', now() + interval '1 hour'
      ) RETURNING id;
    `;
    const concurrentInvId = invConcRows[0]?.["id"];
    if (!concurrentInvId)
      throw new Error("Failed to create concurrent test invoice in disposable DB.");

    const concurrentSigA =
      "2VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUA";
    const concurrentSigB =
      "3VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKDiSZkQUB";

    // Establish two independent sessions
    const session1 = postgres({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: testDbName,
      max: 1,
    });
    const session2 = postgres({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: testDbName,
      max: 1,
    });

    let testG = false;
    try {
      const results = await Promise.allSettled([
        session1<{ res: string }[]>`SELECT public.billing_apply_invoice_payment(
          ${concurrentInvId}::uuid, ${userId}::uuid, ${concurrentSigA}, 100000000::bigint, now(), 30
        ) as res;`,
        session2<{ res: string }[]>`SELECT public.billing_apply_invoice_payment(
          ${concurrentInvId}::uuid, ${userId}::uuid, ${concurrentSigB}, 100000000::bigint, now(), 30
        ) as res;`,
      ]);

      const fulfilled = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<
        { res: string }[]
      >[];
      const rejected = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];

      // Exactly one must succeed with 'applied', the other must either observe 'already_applied' or fail
      const appliedCount = fulfilled.filter((f) => f.value[0]?.["res"] === "applied").length;
      testG = appliedCount === 1 && fulfilled.length + rejected.length === 2;
    } finally {
      await Promise.all([session1.end(), session2.end()]);
    }

    const allPassed = testA && testB && testC && testD && testE && testF && testG;

    return {
      success: allPassed,
      disposableDbName: testDbName,
      invariants: {
        testA_firstSettlement: testA,
        testB_idempotentNoExtension: testB,
        testC_signatureReplayRejected: testC,
        testD_underpaymentRejected: testD,
        testE_authenticatedRoleDenied: testE,
        testF_anonRoleDenied: testF,
        testG_concurrentSettlementsSingleEntitlement: testG,
      },
    };
  } finally {
    await sql.end();

    // Deterministic scoped teardown: ONLY drop the exact test database created
    const cleanAdminSql = postgres({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: "postgres",
      max: 1,
    });
    try {
      assertValidDisposableDbName(testDbName);
      await cleanAdminSql.unsafe(
        `DROP DATABASE IF EXISTS ${pgQuoteIdent(testDbName)} WITH (FORCE);`,
      );
    } finally {
      await cleanAdminSql.end();
    }
  }
}
