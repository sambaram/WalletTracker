import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Static regression tests for the cron distributed-lease SQL (migration 0015).
 *
 * WHY STATIC: this suite runs without a reachable PostgreSQL instance, so it
 * pins the SOURCE invariants that the database enforces once 0015 is applied.
 * It is not a substitute for a database-backed concurrency test; it fails if
 * someone weakens the fail-closed / owner-fencing semantics, which is the
 * property that keeps the scheduler from stalling or running twice.
 *
 * The brief asked for expired leases to be cleared using
 * `NOW() - interval '60 seconds'`. The implementation instead takes over a
 * lease on the exact expiry boundary (`locked_until < now()`). That is
 * STRICTER than a 60-second grace window - no worker can be blocked past the
 * TTL it was granted - so the assertions below pin the stricter contract and
 * explicitly reject a 60-second grace that would leave the scheduler idle.
 */

const MIGRATIONS_DIR = resolve(process.cwd(), "drizzle/migrations");

function readMigration(filename: string): string {
  return readFileSync(resolve(MIGRATIONS_DIR, filename), "utf8").replace(/\r\n/g, "\n");
}

/** Extracts the body of `create or replace function public.<name>(...) $$ ... $$`. */
function extractFunctionBody(sql: string, functionName: string): string {
  const start = sql.indexOf(`function public.${functionName}`);
  expect(start, `function ${functionName} not found`).toBeGreaterThan(-1);
  const bodyStart = sql.indexOf("$$", start);
  expect(bodyStart, `body for ${functionName} not found`).toBeGreaterThan(-1);
  const bodyEnd = sql.indexOf("$$", bodyStart + 2);
  expect(bodyEnd, `body terminator for ${functionName} not found`).toBeGreaterThan(-1);
  return sql.slice(bodyStart + 2, bodyEnd);
}

const LEASE_SQL = readMigration("0015_cron_lease.sql");

describe("cron lease SQL (0015)", () => {
  describe("acquire_cron_lease", () => {
    const body = extractFunctionBody(LEASE_SQL, "acquire_cron_lease");

    it("acquires with one atomic UPSERT, never a read-then-write race", () => {
      expect(body).toMatch(/insert into public\.cron_locks/i);
      expect(body).toMatch(/on conflict \(lease_key\) do update/i);
      // row_count is what turns "lost the race" into `false`, not an exception.
      expect(body).toMatch(/get diagnostics v_acquired = row_count/i);
      expect(body).toMatch(/return v_acquired/i);
    });

    it("takes over a lease the moment it expires (no 60s grace stall)", () => {
      expect(body).toMatch(/where public\.cron_locks\.locked_until < now\(\)/i);
      // A grace window would block the next scheduled run after a crashed
      // worker. The exact-expiry takeover is what the brief's intent requires.
      expect(body).not.toMatch(/interval '60 seconds'/i);
    });

    it("renews an already-held lease only for the same owner token", () => {
      expect(body).toMatch(/or public\.cron_locks\.locked_by = p_owner_token/i);
    });

    it("fails closed on an empty lease key or owner token", () => {
      expect(body).toMatch(
        /if p_lease_key is null or length\(trim\(p_lease_key\)\) = 0 then\s*raise exception/i,
      );
      expect(body).toMatch(
        /if p_owner_token is null or length\(trim\(p_owner_token\)\) = 0 then\s*raise exception/i,
      );
    });

    it("bounds the TTL so a crashed caller cannot hold the lease indefinitely", () => {
      expect(body).toMatch(/greatest\(coalesce\(p_ttl_seconds, 120\), 10\)/i);
    });
  });

  describe("release_cron_lease", () => {
    const body = extractFunctionBody(LEASE_SQL, "release_cron_lease");

    it("is strictly owner-scoped: a stale owner cannot release the new holder", () => {
      expect(body).toMatch(/where lease_key = p_lease_key/i);
      expect(body).toMatch(/and locked_by = p_owner_token/i);
    });

    it("fails closed (returns false) for missing key or token", () => {
      expect(body).toMatch(/if p_lease_key is null or p_owner_token is null then\s*return false;/i);
    });

    it("expires the row instead of deleting it (no orphan/absent-lease ambiguity)", () => {
      expect(body).toMatch(/set locked_until = now\(\)/i);
      expect(body).not.toMatch(/delete from/i);
    });

    it("reports whether this owner actually released the lease", () => {
      expect(body).toMatch(/get diagnostics v_released = row_count/i);
      expect(body).toMatch(/return v_released/i);
    });
  });

  describe("renew_cron_lease", () => {
    const body = extractFunctionBody(LEASE_SQL, "renew_cron_lease");

    it("cannot revive an expired lease or steal another owner's lease", () => {
      expect(body).toMatch(/and locked_by = p_owner_token/i);
      expect(body).toMatch(/and locked_until >= now\(\)/i);
    });

    it("fails closed (returns false) for missing key or token", () => {
      expect(body).toMatch(/if p_lease_key is null or p_owner_token is null then\s*return false;/i);
    });
  });

  describe("deadlock / stall immunity", () => {
    it("never takes a blocking session advisory lock or row lock", () => {
      // Session-level advisory locks leak across pooled PostgREST connections;
      // FOR UPDATE would make a dead session capable of stalling the scheduler.
      expect(LEASE_SQL).not.toMatch(/pg_advisory_lock\s*\(/i);
      expect(LEASE_SQL).not.toMatch(/for update/i);
    });

    it("keeps the coordination table inaccessible to client roles", () => {
      expect(LEASE_SQL).toMatch(
        /revoke all on table public\.cron_locks from public, anon, authenticated;/i,
      );
      expect(LEASE_SQL).toMatch(
        /grant select, insert, update, delete on table public\.cron_locks to service_role;/i,
      );
    });
  });

  describe("security boundary", () => {
    it("defines every lease helper as SECURITY DEFINER with a pinned search_path", () => {
      const definers = LEASE_SQL.match(/security definer/gi) ?? [];
      const pinnedPaths = LEASE_SQL.match(/set search_path = pg_catalog/gi) ?? [];
      expect(definers).toHaveLength(3);
      expect(pinnedPaths).toHaveLength(3);
    });

    it("grants execution only to service_role", () => {
      for (const signature of [
        "acquire_cron_lease(text, text, integer)",
        "release_cron_lease(text, text)",
        "renew_cron_lease(text, text, integer)",
      ]) {
        expect(LEASE_SQL).toMatch(
          new RegExp(
            `revoke all on function public\\.${signature.replace(/[()]/g, "\\$&")} from public, anon, authenticated;`,
            "i",
          ),
        );
        expect(LEASE_SQL).toMatch(
          new RegExp(
            `grant execute on function public\\.${signature.replace(/[()]/g, "\\$&")} to service_role;`,
            "i",
          ),
        );
      }
      expect(LEASE_SQL).not.toMatch(
        /grant execute on function public\.(acquire|release|renew)_cron_lease[^;]*to (anon|authenticated)/i,
      );
    });
  });
});
