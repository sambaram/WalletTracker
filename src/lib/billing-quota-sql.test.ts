import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
import { MIGRATION_MANIFEST, auditMigrationsDirectory } from "./migration-manifest";

/**
 * Static regression tests for the wallet-quota / entitlement SQL layer.
 *
 * WHY STATIC: this environment has no reachable PostgreSQL instance, so these
 * assertions pin the *source* invariants that the database will enforce once
 * 0016 is applied. They are NOT a substitute for a database-backed test - see
 * the "remaining unverified" section of the billing audit doc. They do, however,
 * fail if someone reverts the fix, which is the property that matters for a
 * regression suite.
 */
const MIGRATIONS_DIR = resolve(process.cwd(), "drizzle/migrations");

function readMigration(filename: string): string {
  return readFileSync(resolve(MIGRATIONS_DIR, filename), "utf8").replace(/\r\n/g, "\n");
}

/** Extracts the body of `create or replace function <name>(...) ... $$ ... $$;`. */
function extractFunctionBody(sql: string, functionName: string): string {
  const start = sql.indexOf(`function public.${functionName}`);
  expect(start, `function ${functionName} not found`).toBeGreaterThan(-1);
  const bodyStart = sql.indexOf("$$", start);
  expect(bodyStart, `body for ${functionName} not found`).toBeGreaterThan(-1);
  const bodyEnd = sql.indexOf("$$", bodyStart + 2);
  expect(bodyEnd, `body terminator for ${functionName} not found`).toBeGreaterThan(-1);
  return sql.slice(bodyStart + 2, bodyEnd);
}

const QUOTA_MIGRATION = "0016_billing_quota_entitlement_hardening.sql";

describe("wallet quota SQL hardening (0016)", () => {
  const sql = readMigration(QUOTA_MIGRATION);

  describe("service_user_wallet_limit — BILLING-06 (expired Pro must not keep Pro quota)", () => {
    const body = extractFunctionBody(sql, "service_user_wallet_limit");

    it("requires the subscription status to be active or trialing", () => {
      expect(body).toMatch(/s\.status in \('active', 'trialing'\)/);
    });

    it("bounds the entitlement by current_period_end", () => {
      // The whole defect: status alone must never grant Pro.
      expect(body).toMatch(/s\.current_period_end is not null/);
      expect(body).toMatch(/s\.current_period_end > now\(\)/);
    });

    it("treats a NULL period end as unproven (falls through to Free)", () => {
      expect(body).toMatch(/current_period_end is not null/);
      // Free must remain the coalesce fallback, i.e. the default when nothing matches.
      expect(body).toMatch(/select wallet_limit from plans where id = 'free'/);
    });

    it("is not granted to anon or authenticated", () => {
      expect(sql).toMatch(
        /revoke all on function public\.service_user_wallet_limit\(uuid\) from public, anon, authenticated, service_role;/,
      );
      expect(sql).toMatch(
        /grant execute on function public\.service_user_wallet_limit\(uuid\) to service_role;/,
      );
      // It must never be granted to a client-facing role.
      expect(sql).not.toMatch(/grant execute on function public\.service_user_wallet_limit\(uuid\) to (anon|authenticated)/);
    });

    it("stays SECURITY DEFINER with a pinned search_path", () => {
      expect(sql).toMatch(
        /create or replace function public\.service_user_wallet_limit\(_user uuid\)\s*\nreturns integer\s*\nlanguage sql\s*\nstable\s*\nsecurity definer\s*\nset search_path = public/,
      );
    });
  });

  describe("enforce_wallet_limit — BILLING-05 (concurrent inserts must not exceed the limit)", () => {
    const body = extractFunctionBody(sql, "enforce_wallet_limit");

    it("serialises the quota decision with a transaction-scoped advisory lock", () => {
      expect(body).toMatch(/perform pg_advisory_xact_lock\(/);
      // Transaction-scoped is required: a session-level lock would leak across
      // pooled connections.
      expect(body).not.toMatch(/pg_advisory_lock\(/);
      expect(body).not.toMatch(/pg_advisory_unlock/);
    });

    it("namespaces the lock key by user so one user cannot block another", () => {
      expect(body).toMatch(/new\.user_id::text/);
      expect(body).toMatch(/cadelyt\.tracked_wallets\.limit:/);
    });

    it("acquires the lock BEFORE counting rows", () => {
      const lockAt = body.indexOf("pg_advisory_xact_lock");
      const countAt = body.indexOf("count(*) from public.tracked_wallets");
      expect(lockAt).toBeGreaterThan(-1);
      expect(countAt).toBeGreaterThan(-1);
      expect(lockAt).toBeLessThan(countAt);
    });

    it("reads the limit through the privileged lookup, not the client-facing one", () => {
      expect(body).toMatch(/public\.service_user_wallet_limit\(new\.user_id\)/);
      expect(body).not.toMatch(/public\.user_wallet_limit\(/);
    });

    it("still raises WALLET_LIMIT_REACHED with SQLSTATE P0001", () => {
      expect(body).toMatch(/raise exception 'WALLET_LIMIT_REACHED' using errcode = 'P0001'/);
    });
  });

  describe("historical migrations remain immutable", () => {
    it("does not rewrite 0003 (the manifest pins its digest)", () => {
      const original = readMigration("0003_harden_wallet_limit_and_owner_guard.sql");
      // The defect-carrying predicate must still be present verbatim in 0003:
      // if this changes, the historical migration was modified in place.
      expect(original).toMatch(/and s\.status in \('active', 'trialing'\)\)/);
      expect(original).not.toMatch(/s\.current_period_end > now\(\)/);
    });

    it("leaves no un-manifested SQL file in the migrations directory", () => {
      const audit = auditMigrationsDirectory(MIGRATIONS_DIR, MIGRATION_MANIFEST);
      expect(audit.errors).toEqual([]);
      expect(audit.valid).toBe(true);
    });
  });
});
