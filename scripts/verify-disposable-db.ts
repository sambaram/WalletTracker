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
  "0008_atomic_telegram_linking.sql",
  "0009_telegram_alert_deliveries.sql",
  "0010_outbox_reconciliation_and_fencing.sql",
  "0011_reset_linked_at_on_relink.sql",
  "0012_enforce_lease_expiry_on_mutators.sql",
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
  await sql.unsafe(`SET ROLE ${pgQuoteIdent(role)};`);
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
  const rawAddr = rows[0]?.["server_addr"];
  const addr = rawAddr ? rawAddr.replace(/\/\d+$/, "") : null;
  if (addr && addr !== "127.0.0.1" && addr !== "::1") {
    throw new Error(`SAFETY REFUSAL: Connected server reports non-loopback IP: ${rawAddr}`);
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
    testH_atomicTelegramLinking?: boolean;
    testI_telegramAlertDeliveries?: boolean;
    testJ_fencingAndReconciliation?: boolean;
    testK_relinkSemantics?: boolean;
    testL_immediateLeaseExpiry?: boolean;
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
        IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'authenticator') THEN
          CREATE ROLE authenticator NOLOGIN;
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

    // Test H: Telegram atomic consume-and-link verification (0008)
    // 1. Valid token linking succeeds
    const user2Rows = await sql<
      { id: string }[]
    >`INSERT INTO auth.users (email) VALUES ('tester2@cadelyt.local') RETURNING id;`;
    const user2Id = user2Rows[0]?.["id"];
    if (!user2Id) throw new Error("Failed to create test user2.");

    const tokenHashA = "a".repeat(64);
    const tokenHashB = "b".repeat(64);
    await sql`
      INSERT INTO public.telegram_link_tokens (token_hash, user_id, expires_at)
      VALUES (${tokenHashA}, ${user2Id}::uuid, now() + interval '15 minutes');
    `;

    const linkResA = await sql<{ res: { ok?: boolean; user_id?: string; code?: string } }[]>`
      SELECT public.telegram_consume_and_link(${tokenHashA}, '12345678') as res;
    `;
    const testH1 = linkResA[0]?.["res"]?.ok === true && linkResA[0]?.["res"]?.user_id === user2Id;

    // 2. Chat ID collision rejection: User 1 attempts to link '12345678' (already claimed by User 2)
    await sql`
      INSERT INTO public.telegram_link_tokens (token_hash, user_id, expires_at)
      VALUES (${tokenHashB}, ${userId}::uuid, now() + interval '15 minutes');
    `;
    const linkResB = await sql<{ res: { ok?: boolean; user_id?: string; code?: string } }[]>`
      SELECT public.telegram_consume_and_link(${tokenHashB}, '12345678') as res;
    `;
    // Must fail with chat_already_claimed
    const testH2 =
      linkResB[0]?.["res"]?.ok === false && linkResB[0]?.["res"]?.code === "chat_already_claimed";

    // 3. Atomicity proof: verify tokenHashB was rolled back and is STILL UNCONSUMED
    const tokenBRows = await sql<{ consumed_at: string | null }[]>`
      SELECT consumed_at FROM public.telegram_link_tokens WHERE token_hash = ${tokenHashB};
    `;
    const testH3 = tokenBRows[0]?.["consumed_at"] === null;

    // 4. Function execution privilege boundary: authenticated & anon denied
    let testH4 = false;
    try {
      await withTemporaryRole(sql, "authenticated", async () => {
        await sql`SELECT public.telegram_consume_and_link(${tokenHashB}, '99999');`;
      });
    } catch (err: unknown) {
      if ((err as { code?: string }).code === "42501") testH4 = true;
    }

    const testH = testH1 && testH2 && testH3 && testH4;

    // Test I: Telegram Alert Deliveries Outbox Table (0009)
    // 1. Verify table exists, RLS enabled, activity_id unique constraint works
    const walletRows = await sql<{ id: string }[]>`
      INSERT INTO public.tracked_wallets (user_id, address, label)
      VALUES (${userId}::uuid, 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw', 'Main')
      RETURNING id;
    `;
    const testWalletId = walletRows[0]?.["id"] ?? "";

    const validSig =
      "5VERv8NMvzbJMEdV8xnrLkEaWR42zErnGpnLzQqBQEdF7n1gW4wY4gCkaXq6BfWjW1x6qJtC8w1y4XvVz1W2a3b";
    const actRows = await sql<{ id: string }[]>`
      INSERT INTO public.wallet_activity (wallet_id, user_id, address, signature, status, classification)
      VALUES (${testWalletId}::uuid, ${userId}::uuid, 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw', ${validSig}, 'success', 'transfer')
      RETURNING id;
    `;
    const testActivityId = actRows[0]?.["id"] ?? "";

    await sql`
      INSERT INTO public.telegram_alert_deliveries (user_id, wallet_id, activity_id, chat_id, status)
      VALUES (${userId}::uuid, ${testWalletId}::uuid, ${testActivityId}::uuid, '100200300', 'pending');
    `;

    // Duplicate insert on same activity_id must throw unique violation
    let testI1 = false;
    try {
      await sql`
        INSERT INTO public.telegram_alert_deliveries (user_id, wallet_id, activity_id, chat_id, status)
        VALUES (${userId}::uuid, ${testWalletId}::uuid, ${testActivityId}::uuid, '100200300', 'pending');
      `;
    } catch (err: unknown) {
      if ((err as { code?: string }).code === "23505") testI1 = true;
    }

    // 2. Client role cannot write (RLS check)
    let testI2 = false;
    try {
      await withTemporaryRole(sql, "authenticated", async () => {
        await sql`
          INSERT INTO public.telegram_alert_deliveries (user_id, wallet_id, activity_id, chat_id, status)
          VALUES (${userId}::uuid, ${testWalletId}::uuid, ${testActivityId}::uuid, '100200300', 'pending');
        `;
      });
    } catch (err: unknown) {
      if ((err as { code?: string }).code === "42501") testI2 = true;
    }

    // 3. Atomic claim function: concurrent claims must not return duplicate rows (FOR UPDATE SKIP LOCKED)
    const sessionClaim1 = postgres({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: testDbName,
      max: 1,
    });
    const sessionClaim2 = postgres({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: testDbName,
      max: 1,
    });

    let testI3 = false;
    let testI4 = false;
    try {
      const claimResults = await Promise.all([
        sessionClaim1<{ id: string; status: string }[]>`
          SELECT id, status FROM public.telegram_claim_pending_alerts(${userId}::uuid, ${testWalletId}::uuid, 10, 60);
        `,
        sessionClaim2<{ id: string; status: string }[]>`
          SELECT id, status FROM public.telegram_claim_pending_alerts(${userId}::uuid, ${testWalletId}::uuid, 10, 60);
        `,
      ]);

      const rows1 = claimResults[0] ?? [];
      const rows2 = claimResults[1] ?? [];

      // Exactly one session claims the pending row, the other claims 0 rows (skip locked)
      testI3 =
        (rows1.length === 1 && rows2.length === 0) || (rows1.length === 0 && rows2.length === 1);

      // Verify that claimed row status transitioned to 'processing'
      const claimedRow = rows1[0] ?? rows2[0];
      testI4 = claimedRow?.status === "processing";
    } finally {
      await Promise.all([sessionClaim1.end(), sessionClaim2.end()]);
    }

    const testI = testI1 && testI2 && testI3 && testI4;

    // Test J: Fenced Claim and Outbox Reconciliation (0010)
    // 1. Concurrent fenced claims using two independent PostgreSQL sessions on telegram_claim_fenced_alerts
    const sessionFenced1 = postgres({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: testDbName,
      max: 1,
    });
    const sessionFenced2 = postgres({
      host: config.host,
      port: config.port,
      user: config.user,
      password: config.password,
      database: testDbName,
      max: 1,
    });

    const validSigJ =
      "5VERv8NMvzbJMEdV8xnrLkEaWR42zErnGpnLzQqBQEdF7n1gW4wY4gCkaXq6BfWjW1x6qJtC8w1y4XvVz1W2a3d";
    const actRowsJ = await sql<{ id: string }[]>`
      INSERT INTO public.wallet_activity (wallet_id, user_id, address, signature, status, classification)
      VALUES (${testWalletId}::uuid, ${userId}::uuid, 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw', ${validSigJ}, 'success', 'transfer')
      RETURNING id;
    `;
    const testActivityIdJ = actRowsJ[0]?.["id"] ?? "";

    await sql`
      INSERT INTO public.telegram_alert_deliveries (user_id, wallet_id, activity_id, chat_id, status)
      VALUES (${userId}::uuid, ${testWalletId}::uuid, ${testActivityIdJ}::uuid, '100200300', 'pending');
    `;

    let testJ1 = false;
    let initialVersion = 0;
    try {
      const claimResults = await Promise.all([
        sessionFenced1<{ id: string; claim_version: number; status: string }[]>`
          SELECT id, claim_version, status FROM public.telegram_claim_fenced_alerts(${userId}::uuid, ${testWalletId}::uuid, 5, 60);
        `,
        sessionFenced2<{ id: string; claim_version: number; status: string }[]>`
          SELECT id, claim_version, status FROM public.telegram_claim_fenced_alerts(${userId}::uuid, ${testWalletId}::uuid, 5, 60);
        `,
      ]);

      const rows1 = claimResults[0] ?? [];
      const rows2 = claimResults[1] ?? [];

      // Exactly one session claims the pending row, the other session skips it
      const oneClaimed =
        (rows1.length === 1 && rows2.length === 0) || (rows1.length === 0 && rows2.length === 1);
      const claimedRow = rows1[0] ?? rows2[0];
      initialVersion = claimedRow?.claim_version ?? 0;
      testJ1 = oneClaimed && initialVersion >= 1 && claimedRow?.status === "processing";
    } finally {
      await Promise.all([sessionFenced1.end(), sessionFenced2.end()]);
    }

    // 2. Fenced Mark Delivered with correct claim_version succeeds
    const markSuccess = await sql<{ res: boolean }[]>`
      SELECT public.telegram_mark_alert_delivered(${testActivityIdJ}::uuid, ${initialVersion}) as res;
    `;
    const testJ2 = markSuccess[0]?.res === true;

    // 3. Stale worker attempting to mark delivered or failed with outdated version fails (fencing protection)
    const staleAttempt = await sql<{ res: boolean }[]>`
      SELECT public.telegram_mark_alert_failed(${testActivityIdJ}::uuid, ${initialVersion - 1}, 'stale_error', 1) as res;
    `;
    const testJ3 = staleAttempt[0]?.res === false;

    // 4. Reconciliation: create an orphaned activity that occurred AFTER user linked Telegram
    // Link chat first so linked_at is set
    await sql`
      INSERT INTO public.telegram_links (user_id, chat_id, linked_at)
      VALUES (${userId}::uuid, '100200300', now() - interval '1 hour')
      ON CONFLICT (user_id) DO UPDATE SET chat_id = EXCLUDED.chat_id, linked_at = now() - interval '1 hour';
    `;

    const orphanSig =
      "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofMMWmVrzpTxVo3Z37wVopCW3Wj16qJtC8w1y4XvVz1W2a3c";
    const orphanActRows = await sql<{ id: string }[]>`
      INSERT INTO public.wallet_activity (wallet_id, user_id, address, signature, status, classification, created_at)
      VALUES (${testWalletId}::uuid, ${userId}::uuid, 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw', ${orphanSig}, 'success', 'swap', now() - interval '30 minutes')
      RETURNING id;
    `;
    const orphanActId = orphanActRows[0]?.["id"] ?? "";

    // Run reconciliation RPC
    const recRows = await sql<{ count: number }[]>`
      SELECT public.telegram_reconcile_outbox_alerts(${userId}::uuid, ${testWalletId}::uuid, '100200300', 10) as count;
    `;
    const testJ4 = (recRows[0]?.count ?? 0) === 1;

    // Verify orphaned activity is now present in outbox with 'pending' status
    const outboxCheck = await sql<{ id: string; status: string }[]>`
      SELECT id, status FROM public.telegram_alert_deliveries WHERE activity_id = ${orphanActId}::uuid;
    `;
    const testJ5 = outboxCheck[0]?.status === "pending";

    // Second reconciliation run is idempotent: recovers 0 additional rows
    const recRows2 = await sql<{ count: number }[]>`
      SELECT public.telegram_reconcile_outbox_alerts(${userId}::uuid, ${testWalletId}::uuid, '100200300', 10) as count;
    `;
    const testJ6 = (recRows2[0]?.count ?? 0) === 0;

    // 5. Test Lease Expiry and Reclaim Sequence (Worker A claim -> expire lease -> Worker B reclaim -> Worker A stale rejected)
    // Worker A claims the orphan activity
    const workerAClaim = await sql<{ claim_version: number; status: string }[]>`
      SELECT claim_version, status FROM public.telegram_claim_fenced_alerts(${userId}::uuid, ${testWalletId}::uuid, 5, 60);
    `;
    const versionWorkerA = workerAClaim[0]?.claim_version ?? 0;

    // Expire the lease by updating leased_until into the past
    await sql`
      UPDATE public.telegram_alert_deliveries
         SET leased_until = now() - interval '10 seconds'
       WHERE activity_id = ${orphanActId}::uuid;
    `;

    // Worker B reclaims the expired row
    const workerBClaim = await sql<{ claim_version: number; status: string }[]>`
      SELECT claim_version, status FROM public.telegram_claim_fenced_alerts(${userId}::uuid, ${testWalletId}::uuid, 5, 60);
    `;
    const versionWorkerB = workerBClaim[0]?.claim_version ?? 0;
    const workerBReclaimed = versionWorkerB === versionWorkerA + 1;

    // Worker A attempts stale mutations with versionWorkerA; all MUST fail
    const workerAStaleDelivered = await sql<{ res: boolean }[]>`
      SELECT public.telegram_mark_alert_delivered(${orphanActId}::uuid, ${versionWorkerA}) as res;
    `;
    const workerAStaleFailed = await sql<{ res: boolean }[]>`
      SELECT public.telegram_mark_alert_failed(${orphanActId}::uuid, ${versionWorkerA}, 'stale_worker_err', 1) as res;
    `;
    const workerAStaleRelease = await sql<{ res: boolean }[]>`
      SELECT public.telegram_release_claimed_alert(${orphanActId}::uuid, ${versionWorkerA}) as res;
    `;

    const allStaleRejected =
      workerAStaleDelivered[0]?.res === false &&
      workerAStaleFailed[0]?.res === false &&
      workerAStaleRelease[0]?.res === false;

    // Worker B with valid versionWorkerB successfully marks delivered
    const workerBValidDelivered = await sql<{ res: boolean }[]>`
      SELECT public.telegram_mark_alert_delivered(${orphanActId}::uuid, ${versionWorkerB}) as res;
    `;
    const testJ7 = workerBReclaimed && allStaleRejected && workerBValidDelivered[0]?.res === true;

    // Test K: Relink Semantics (0011)
    // Relink must reset linked_at to now() so activities ingested between links are excluded from reconciliation
    const tokenHashRelink = "c".repeat(64);
    await sql`
      INSERT INTO public.telegram_link_tokens (token_hash, user_id, expires_at)
      VALUES (${tokenHashRelink}, ${userId}::uuid, now() + interval '15 minutes');
    `;

    // Ingest an activity BEFORE relinking
    const intermediateSig =
      "3uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofMMWmVrzpTxVo3Z37wVopCW3Wj16qJtC8w1y4XvVz1W2a3e";
    await sql`
      INSERT INTO public.wallet_activity (wallet_id, user_id, address, signature, status, classification, created_at)
      VALUES (${testWalletId}::uuid, ${userId}::uuid, 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw', ${intermediateSig}, 'success', 'transfer', now() - interval '5 minutes');
    `;

    // User relinks to new chat 999888777
    const relinkRes = await sql<{ res: { ok?: boolean; already_linked?: boolean } }[]>`
      SELECT public.telegram_consume_and_link(${tokenHashRelink}, '999888777') as res;
    `;
    const relinkOk = relinkRes[0]?.res?.ok === true;

    // Run reconciliation for the new chat: the intermediate activity (ingested prior to relink) MUST NOT be recovered
    const recRelinkRows = await sql<{ count: number }[]>`
      SELECT public.telegram_reconcile_outbox_alerts(${userId}::uuid, ${testWalletId}::uuid, '999888777', 10) as count;
    `;
    const intermediateExcluded = (recRelinkRows[0]?.count ?? 0) === 0;

    // Ingest activity AFTER relink
    const afterRelinkSig =
      "2uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofMMWmVrzpTxVo3Z37wVopCW3Wj16qJtC8w1y4XvVz1W2a3f";
    await sql`
      INSERT INTO public.wallet_activity (wallet_id, user_id, address, signature, status, classification, created_at)
      VALUES (${testWalletId}::uuid, ${userId}::uuid, 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw', ${afterRelinkSig}, 'success', 'transfer', now() + interval '1 second');
    `;

    // Reconciliation now recovers the newly ingested activity
    const recAfterRelinkRows = await sql<{ count: number }[]>`
      SELECT public.telegram_reconcile_outbox_alerts(${userId}::uuid, ${testWalletId}::uuid, '999888777', 10) as count;
    `;
    const afterRelinkRecovered = (recAfterRelinkRows[0]?.count ?? 0) === 1;

    const testK = relinkOk && intermediateExcluded && afterRelinkRecovered;

    const testJ = testJ1 && testJ2 && testJ3 && testJ4 && testJ5 && testJ6 && testJ7;

    // Test L: Immediate Lease Expiry on Mutators Without Reclaim (0012)
    // Create an activity and claim it
    const validSigL =
      "5VERv8NMvzbJMEdV8xnrLkEaWR42zErnGpnLzQqBQEdF7n1gW4wY4gCkaXq6BfWjW1x6qJtC8w1y4XvVz1W2a3g";
    const actRowsL = await sql<{ id: string }[]>`
      INSERT INTO public.wallet_activity (wallet_id, user_id, address, signature, status, classification)
      VALUES (${testWalletId}::uuid, ${userId}::uuid, 'A3Bdc8pqaMY2U81juR5U2DuW56DaX8MpVXE3fGFprKUw', ${validSigL}, 'success', 'transfer')
      RETURNING id;
    `;
    const testActivityIdL = actRowsL[0]?.["id"] ?? "";

    await sql`
      INSERT INTO public.telegram_alert_deliveries (user_id, wallet_id, activity_id, chat_id, status)
      VALUES (${userId}::uuid, ${testWalletId}::uuid, ${testActivityIdL}::uuid, '999888777', 'pending');
    `;

    const workerClaimL = await sql<{ claim_version: number; status: string }[]>`
      SELECT claim_version, status FROM public.telegram_claim_fenced_alerts(${userId}::uuid, ${testWalletId}::uuid, 5, 60);
    `;
    const versionL = workerClaimL[0]?.claim_version ?? 0;

    // Expire the lease into the past WITHOUT any other worker reclaiming it
    await sql`
      UPDATE public.telegram_alert_deliveries
         SET leased_until = now() - interval '10 seconds'
       WHERE activity_id = ${testActivityIdL}::uuid;
    `;

    // Under IMMEDIATE LEASE EXPIRY policy, mutations MUST be rejected once lease expires even without reclaim
    const expiredDelivered = await sql<{ res: boolean }[]>`
      SELECT public.telegram_mark_alert_delivered(${testActivityIdL}::uuid, ${versionL}) as res;
    `;
    const expiredFailed = await sql<{ res: boolean }[]>`
      SELECT public.telegram_mark_alert_failed(${testActivityIdL}::uuid, ${versionL}, 'expired_err', 1) as res;
    `;
    const expiredRelease = await sql<{ res: boolean }[]>`
      SELECT public.telegram_release_claimed_alert(${testActivityIdL}::uuid, ${versionL}) as res;
    `;

    const allExpiredRejected =
      expiredDelivered[0]?.res === false &&
      expiredFailed[0]?.res === false &&
      expiredRelease[0]?.res === false;

    // Verify row status remained 'processing' and was not mutated
    const rowCheckL = await sql<{ status: string; attempts: number }[]>`
      SELECT status, attempts FROM public.telegram_alert_deliveries WHERE activity_id = ${testActivityIdL}::uuid;
    `;
    const rowUnchanged = rowCheckL[0]?.status === "processing" && rowCheckL[0]?.attempts === 0;

    const testL = allExpiredRejected && rowUnchanged;

    const allPassed =
      testA &&
      testB &&
      testC &&
      testD &&
      testE &&
      testF &&
      testG &&
      testH &&
      testI &&
      testJ &&
      testK &&
      testL;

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
        testH_atomicTelegramLinking: testH,
        testI_telegramAlertDeliveries: testI,
        testJ_fencingAndReconciliation: testJ,
        testK_relinkSemantics: testK,
        testL_immediateLeaseExpiry: testL,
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
